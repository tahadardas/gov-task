package gov.taskmgmt.app.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import gov.taskmgmt.app.data.TaskRepository
import gov.taskmgmt.app.navigation.AppTab
import gov.taskmgmt.app.network.ApiException
import gov.taskmgmt.app.network.Identity
import gov.taskmgmt.app.network.RuntimeMetadata
import gov.taskmgmt.app.network.TaskItem
import gov.taskmgmt.app.network.TaskCursor
import gov.taskmgmt.app.network.DashboardCounts
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

data class AppState(
    val server: String = "", val signedIn: Boolean = false, val busy: Boolean = false,
    val tab: AppTab = AppTab.Home, val identity: Identity? = null,
    val metadata: RuntimeMetadata? = null, val tasks: List<TaskItem> = emptyList(),
    val nextCursor: TaskCursor? = null, val selectedTask: TaskItem? = null, val error: String? = null,
    val deviceId: String = "", val publicKeySpki: String = "",
    val locked: Boolean = false,
    val dashboard: DashboardCounts? = null,
)

class TaskViewModel(private val repository: TaskRepository, private val idleTimeoutMillis: Long = 300_000L) : ViewModel() {
    private val mutable = MutableStateFlow(AppState(server = repository.server,
        signedIn = repository.hasPersistedSession(), locked = repository.hasPersistedSession()))
    val state = mutable.asStateFlow()
    private var operation: Job? = null
    private var timeout: Job? = null
    private var epoch = 0L

    init { prepare() }
    fun prepare() { if (mutable.value.publicKeySpki.isNotBlank()) return
        runOperation(allowLocked = true) {
        val provisioning = withContext(Dispatchers.IO) { repository.deviceProvisioning() }
        mutable.update { it.copy(deviceId = provisioning.first, publicKeySpki = provisioning.second) }
    } }

    fun lock() {
        epoch++
        operation?.cancel()
        timeout?.cancel()
        repository.forgetMemory()
        mutable.update { it.copy(signedIn = it.signedIn || repository.hasPersistedSession(),
            locked = it.signedIn || repository.hasPersistedSession(), busy = false,
            identity = null, tasks = emptyList(), selectedTask = null, nextCursor = null,
            metadata = null, dashboard = null, tab = AppTab.Home, error = null) }
    }

    /** Called only by the Activity after OS biometric/device-credential success. */
    fun unlock() = runOperation(allowLocked = true) {
        if (!mutable.value.locked) return@runOperation
        if (!repository.restore()) {
            mutable.update { it.copy(signedIn = false, locked = false, error = "Session expired. Sign in again.") }
            return@runOperation
        }
        mutable.update { it.copy(locked = false, signedIn = true) }
        touch()
        refreshData()
    }

    fun unlockError() { if (mutable.value.locked) mutable.update { it.copy(error = "Unlock cancelled or unavailable. Use your device PIN/biometrics to retry.") } }

    fun touch() {
        if (!mutable.value.signedIn || mutable.value.locked) return
        timeout?.cancel()
        timeout = viewModelScope.launch { delay(idleTimeoutMillis); lock() }
    }

    fun tab(tab: AppTab) { if (!mutable.value.locked) mutable.update { it.copy(tab = tab, selectedTask = null) } }
    fun select(task: TaskItem?) { if (!mutable.value.locked) mutable.update { it.copy(selectedTask = task) } }
    fun metadata(server: String) = runOperation {
        val result = repository.metadata(server)
        mutable.update { it.copy(metadata = result) }
    }
    fun login(server: String, userName: String, password: String, totp: String) = runOperation {
        repository.login(server, userName, password, totp)
        mutable.update { it.copy(signedIn = true, server = repository.server, metadata = null) }
        touch()
        refreshData()
    }
    fun refresh() = runOperation { refreshData() }
    private suspend fun refreshData() {
        // Never retain stale counts or derive replacements from a partially loaded task page.
        mutable.update { it.copy(dashboard = null) }
        val identity = repository.me()
        val page = repository.tasks()
        mutable.update { it.copy(identity = identity, tasks = page.items, nextCursor = page.nextCursor,
            selectedTask = it.selectedTask?.let { selected -> page.items.find { task -> task.id == selected.id } }) }
        // Every authenticated role receives its own authorized totals; the server applies RLS.
        val dashboard = repository.dashboard()
        mutable.update { it.copy(dashboard = dashboard) }
    }
    fun more() = runOperation {
        val cursor = mutable.value.nextCursor ?: return@runOperation
        val page = repository.tasks(cursor)
        check(page.nextCursor != cursor) { "Server returned a repeated page cursor." }
        mutable.update { it.copy(tasks = (it.tasks + page.items).distinctBy(TaskItem::id), nextCursor = page.nextCursor) }
    }
    fun acknowledge(task: TaskItem) = runOperation {
        repository.acknowledge(task)
        refreshData()
    }
    fun logout() = runOperation {
        try { repository.logout() }
        finally { mutable.update { AppState(server = it.server, busy = true, deviceId = it.deviceId, publicKeySpki = it.publicKeySpki) } }
    }

    private fun runOperation(allowLocked: Boolean = false, block: suspend () -> Unit) {
        if (mutable.value.busy || (mutable.value.locked && !allowLocked)) return
        val started = epoch
        mutable.update { it.copy(busy = true, error = null) }
        operation = viewModelScope.launch {
            try { block() }
            catch (error: CancellationException) { throw error }
            catch (error: Exception) {
                if (started != epoch) return@launch
                if (error is ApiException && error.status == 401) {
                    repository.clear()
                    mutable.update { AppState(server = it.server, busy = true, deviceId = it.deviceId, publicKeySpki = it.publicKeySpki) }
                }
                val message = when (error) {
                    is ApiException -> error.message
                    is javax.net.ssl.SSLException -> "Secure connection failed. Check the server certificate; TLS cannot be bypassed."
                    is java.io.IOException -> "Cannot reach the server. Check your address and connection, then retry."
                    is IllegalArgumentException -> "Invalid server address or server response. Check the HTTPS address and API compatibility."
                    else -> "Operation failed. Retry or contact your administrator."
                }
                mutable.update { it.copy(error = message) }
            } finally { if (started == epoch) mutable.update { it.copy(busy = false) } }
        }
    }

    class Factory(private val repository: TaskRepository) : ViewModelProvider.Factory {
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(TaskViewModel::class.java))
            @Suppress("UNCHECKED_CAST")
            return TaskViewModel(repository) as T
        }
    }
}
