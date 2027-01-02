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
import gov.taskmgmt.app.data.EnrollmentStatus
import gov.taskmgmt.app.data.ChannelMessage
import gov.taskmgmt.app.data.ExpenseView
import gov.taskmgmt.app.data.ObstacleView
import kotlinx.serialization.json.*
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
    val enrollment: EnrollmentStatus? = null, val channel: String = "WORK", val messages: List<ChannelMessage> = emptyList(),
    val expenses: List<ExpenseView> = emptyList(), val employees: List<Pair<String, String>> = emptyList(),
    val preview: Pair<java.io.File, String>? = null, val invoiceExpenseId: String? = null,
    val obstacles: List<ObstacleView> = emptyList(),
    val financeCanWrite: Boolean = false,
    val report: gov.taskmgmt.app.network.ReportMetadata? = null, val reportFile: gov.taskmgmt.app.data.ReportArtifact? = null, val reportAt: String? = null, val audit: gov.taskmgmt.app.network.AuditPage? = null,
    val privateReports: List<gov.taskmgmt.app.data.ReportArtifact> = emptyList(),
    val pendingPacket: Long? = null,
    val mfaPending: JsonObject? = null, val backupCodes: List<String> = emptyList(), val recoveryTicket: JsonObject? = null,
    val staff: JsonObject? = null, val devices: JsonObject? = null, val notice: String? = null,
    val contentHistory: JsonObject? = null,
    val contentArchiveId: String? = null,
    /** Locally decrypted task titles and directory names; never persisted in plaintext. */
    val titles: Map<String, String> = emptyMap(), val names: Map<String, String> = emptyMap(),
    val upcomingReminders: List<ReminderRow> = emptyList(), val openObstacles: Int? = null, val pendingExpenses: Int? = null,
    val chats: List<ChatRow> = emptyList(),
)
data class ReminderRow(val id: String, val taskId: String, val reference: String, val kind: String, val nextAt: String)
data class ChatRow(val taskId: String, val reference: String, val lastSequence: Long, val lastAt: String?, val phase: String)

class TaskViewModel(private val repository: TaskRepository, private val idleTimeoutMillis: Long = 300_000L) : ViewModel() {
    private val mutable = MutableStateFlow(AppState(server = repository.server,
        signedIn = repository.hasPersistedSession(), locked = repository.hasPersistedSession()))
    val state = mutable.asStateFlow()
    private var operation: Job? = null
    private var timeout: Job? = null
    private var enrollmentJob: Job? = null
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
        enrollmentJob?.cancel()
        repository.forgetMemory()
        mutable.update { it.copy(contentHistory = null) }
        mutable.update { it.copy(signedIn = it.signedIn || repository.hasPersistedSession(),
            locked = it.signedIn || repository.hasPersistedSession(), busy = false,
            identity = null, tasks = emptyList(), selectedTask = null, nextCursor = null,
            metadata = null, dashboard = null, enrollment = null, messages = emptyList(), expenses = emptyList(), obstacles = emptyList(), employees = emptyList(), report = null, reportFile = null, reportAt = null, privateReports = emptyList(), pendingPacket = null, mfaPending = null, backupCodes = emptyList(), recoveryTicket = null, staff = null, devices = null, notice = null, audit = null, financeCanWrite = false, preview = null, invoiceExpenseId = null, tab = AppTab.Home, error = null) }
    }

    /** Called only by the Activity after OS biometric/device-credential success. */
    fun unlock() = runOperation(allowLocked = true) {
        if (!mutable.value.locked) return@runOperation
        if (!repository.restore()) {
            mutable.update { it.copy(signedIn = false, locked = false, error = "انتهت الجلسة. سجّل الدخول من جديد.") }
            return@runOperation
        }
        mutable.update { it.copy(locked = false, signedIn = true) }
        repository.cachedIdentity()?.let { actor ->
            val tasks = repository.cachedTasks()
            mutable.update { it.copy(identity = actor, tasks = tasks) }
        }
        touch()
        refreshData()
    }

    fun unlockError() { if (mutable.value.locked) mutable.update { it.copy(error = "Unlock cancelled or unavailable. Use your device PIN/biometrics to retry.") } }

    fun touch() {
        if (!mutable.value.signedIn || mutable.value.locked) return
        timeout?.cancel()
        timeout = viewModelScope.launch { delay(idleTimeoutMillis); lock() }
    }

    fun tab(tab: AppTab) {
        if (mutable.value.locked) return
        mutable.update { it.copy(tab = tab, selectedTask = null) }
        // Home and Tasks show server state that other devices change; reload it when the user opens them.
        if (tab == AppTab.Home || tab == AppTab.Tasks) refresh()
    }
    fun select(task: TaskItem?) { if (!mutable.value.locked) mutable.update { it.copy(selectedTask = task, messages = emptyList(), expenses = emptyList(), obstacles = emptyList(), pendingPacket = null, financeCanWrite = false, preview = null, invoiceExpenseId = null, channel = "WORK") } }
    fun invoice(expenseId: String?) { if (!mutable.value.locked) mutable.update { it.copy(invoiceExpenseId = expenseId) } }
    /** Sends a recorded voice note through the same sealed attachment path as files. The WAV bytes are wiped afterwards. */
    fun sendVoice(wav: ByteArray) = runOperation {
        try {
            val task = mutable.value.selectedTask ?: return@runOperation
            require(mutable.value.channel == "CHAT") { "Voice notes are sent in the chat channel only." }
            repository.queueVoice(task.id, wav.copyOf())
            mutable.update { it.copy(messages = repository.channel(task.id, "CHAT")) }
        } finally { wav.fill(0) }
    }
    fun importFile(taskId: String, channel: String, expenseId: String?, uri: android.net.Uri) = runOperation {
        val task = repository.task(taskId) // Re-authorize after returning from the document picker/app lock.
        mutable.update { it.copy(selectedTask = task, channel = channel, messages = emptyList()) }
        repository.queueFile(taskId, channel, uri, "", expenseId)
        val messages = repository.channel(taskId, channel)
        mutable.update { it.copy(messages = messages, invoiceExpenseId = null) }
    }
    fun openFile(messageId: String) = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        val preview = repository.openFile(task.id, mutable.value.channel, messageId)
        mutable.update { it.copy(preview = preview) }
    }
    fun closePreview() { mutable.value.preview?.first?.delete(); mutable.update { it.copy(preview = null) } }
    fun createContentArchive(keyText: String, confirmed: Boolean) = runOperation {
        val key = android.util.Base64.decode(keyText.trim(), android.util.Base64.NO_WRAP)
        try { require(key.size == 32); val id = repository.createContentArchive(key, confirmed); mutable.update { it.copy(contentArchiveId = id, notice = "Encrypted private recovery archive: $id. Recovery key is NOT stored; keep it separately offline.") } } finally { key.fill(0) }
    }
    fun stageContentArchive(uri: android.net.Uri) = runOperation(allowLocked = true) { val id = repository.stageContentArchive(uri); mutable.update { it.copy(contentArchiveId = id, notice = "Ciphertext staged privately. Unlock and verify same-owner/root/recovery key before import.") } }
    fun importContentArchive(id: String, keyText: String, confirmed: Boolean) = runOperation {
        val key = android.util.Base64.decode(keyText.trim(), android.util.Base64.NO_WRAP)
        try { require(key.size == 32); repository.importContentArchive(id.trim(), key, confirmed); val history = repository.contentHistory(id.trim()); mutable.update { it.copy(contentHistory = history, notice = "Historical content recovered; no old writer credentials restored.") } } finally { key.fill(0) }
    }
    fun contentHistory(id: String) = runOperation { val history = repository.contentHistory(id.trim()); mutable.update { it.copy(contentHistory = history) } }
    fun openHistoricalFile(id: String, message: String) = runOperation { val preview = repository.openHistoricalFile(id, message); mutable.update { it.copy(preview = preview) } }
    fun createTask(title: String, details: String, priority: Int, dueAt: String) = runOperation {
        val task = repository.createTask(title, details, priority, dueAt)
        refreshData(); mutable.update { it.copy(selectedTask = task) }
    }
    fun resumeTask(id: String) = runOperation { val task = repository.resumeTask(id); refreshData(); mutable.update { it.copy(selectedTask = task) } }
    fun employees() = runOperation {
        val users = repository.employees()["items"]!!.jsonArray.filter { it.jsonObject["enabled"]!!.jsonPrimitive.boolean }
            .map { it.jsonObject["id"]!!.jsonPrimitive.content to it.jsonObject["displayName"]!!.jsonPrimitive.content }
        mutable.update { it.copy(employees = users) }
    }
    fun assignDevice(userId: String, deviceId: String) = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        repository.assignDevice(task, userId, deviceId, "WORK")
        repository.assignDevice(task, userId, deviceId, "CHAT")
        refreshData()
    }
    fun financeAccess(userId: String, deviceId: String, access: String) = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        repository.financeAccess(task.id, userId, deviceId, access)
        refreshData()
    }
    fun report(period: String, at: String) = runOperation { mutable.update { it.copy(report = null, reportFile = null, reportAt = null) }; val report = repository.report(period, at); mutable.update { it.copy(report = report, reportAt = at) } }
    fun exportReport(format: String) = runOperation {
        val report = mutable.value.report ?: return@runOperation
        val result = repository.exportReport(report, mutable.value.reportAt!!, format); mutable.update { it.copy(reportFile = result.first, preview = result.second?.let { file -> file to "application/pdf" }) }
    }
    fun audit() = runOperation { mutable.update { it.copy(audit = null) }; val audit = repository.audit(); mutable.update { it.copy(audit = audit) } }
    fun privateReports() = runOperation { val reports = repository.privateReports(); mutable.update { it.copy(privateReports = reports) } }
    fun previewReport(artifact: gov.taskmgmt.app.data.ReportArtifact) = runOperation {
        require(artifact.format == "pdf")
        val file = repository.previewReport(artifact); mutable.update { it.copy(preview = file to "application/pdf", reportFile = artifact) }
    }
    fun enrollment() = runOperation { val status = repository.enrollment(); mutable.update { it.copy(enrollment = status) } }
    fun pinAuthority(fingerprint: String) = runOperation { repository.pinAuthority(fingerprint); val status = repository.enrollment(); mutable.update { it.copy(enrollment = status) } }
    fun renewCredential() = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        repository.renewCredential(task.id, mutable.value.channel)
        mutable.update { it.copy(error = "Renewal committed for this channel only. Other channels may require their own explicit renewal.") }
    }
    fun prepareEmployeeRenewal() = runOperation { val status = repository.prepareEmployeeRenewal(); mutable.update { it.copy(enrollment = status, notice = "New same-key identity/packages persisted. Existing group leaves require manager remove/re-add and explicit fresh Welcome; no identity clone.") } }
    fun rejoinWelcome() = runOperation { val task = mutable.value.selectedTask ?: return@runOperation; repository.rejoinWelcome(task.id, mutable.value.channel); mutable.update { it.copy(messages = emptyList(), notice = "Fresh manager Welcome joined; prior group state retained privately.") } }
    fun readdEmployeeDevice(device: String) = runOperation { val task = mutable.value.selectedTask ?: return@runOperation; repository.readdEmployeeDevice(task.id, mutable.value.channel, device); mutable.update { it.copy(notice = "Same-device remove/re-add commit accepted. Recipient must explicitly join the fresh Welcome.") } }
    fun channel(channel: String) {
        require(channel in setOf("WORK", "CHAT", "FINANCE"))
        if (mutable.value.locked) return
        mutable.update { it.copy(channel = channel, messages = emptyList(), expenses = emptyList(), obstacles = emptyList(), pendingPacket = null, financeCanWrite = false, preview = null, invoiceExpenseId = null) }
        loadChannel()
    }
    fun loadChannel() = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        val channel = mutable.value.channel
        // Display only our sealed local cache while reconnecting; never fabricate server contents.
        val cached = repository.cachedChannel(task.id, channel)
        mutable.update { it.copy(messages = cached) }
        val messages = try { repository.channel(task.id, channel) } catch (error: Exception) {
            val pending = runCatching { repository.pendingPacket(task.id, channel) }.getOrNull()
            mutable.update { it.copy(pendingPacket = pending) }; throw error
        }
        val expenses = if (channel == "FINANCE") repository.expenses(task.id) else emptyList()
        val obstacles = if (channel == "WORK") repository.obstacles(task.id) else emptyList()
        val canWrite = channel == "FINANCE" && repository.financeWritePermission(task.id)
        val title = if (channel == "WORK") messages.lastOrNull { it.type == "task.details" }?.text?.substringBefore('\n')?.takeIf { it.isNotBlank() } else null
        mutable.update { it.copy(messages = messages, expenses = expenses, obstacles = obstacles, pendingPacket = null, financeCanWrite = canWrite, titles = if (title != null) it.titles + (task.id to title) else it.titles) }
    }
    fun quarantinePacket(sequence: Long) = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        repository.quarantinePacket(task.id, mutable.value.channel, sequence)
        mutable.update { it.copy(pendingPacket = null) }
    }
    fun clearReadHistory() = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        repository.clearReadHistory(task.id, mutable.value.channel)
        mutable.update { it.copy(messages = emptyList(), expenses = emptyList(), obstacles = emptyList()) }
    }
    fun sendMessage(text: String, replyTo: String? = null, mentions: List<String> = emptyList()) = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        val channel = mutable.value.channel
        require(channel == "CHAT") { "Use the operation-specific work/finance action." }
        repository.queueMessage(task.id, channel, "chat.message", text, replyTo, mentions)
        mutable.update { it.copy(messages = repository.cachedChannel(task.id, channel)) }
        val messages = repository.channel(task.id, channel)
        mutable.update { it.copy(messages = messages) }
    }
    fun transition(task: TaskItem, phase: Int, reason: String = "") = runOperation { repository.transition(task, phase, reason); refreshData() }
    fun expense(amount: String, currency: String, description: String) = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        repository.queueExpense(task.id, amount, currency, description)
        val messages = repository.channel(task.id, "FINANCE"); val expenses = repository.expenses(task.id)
        mutable.update { it.copy(messages = messages, expenses = expenses) }
    }
    fun expenseDecision(row: ExpenseView, state: String, reason: String) = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        repository.queueExpenseDecision(task.id, row, state, reason)
        val messages = repository.channel(task.id, "FINANCE"); val expenses = repository.expenses(task.id)
        mutable.update { it.copy(messages = messages, expenses = expenses) }
    }
    fun obstacle(text: String, severity: Int, followUp: String?, row: ObstacleView? = null) = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        repository.queueObstacle(task.id, text, severity, followUp, row)
        val cached = repository.cachedChannel(task.id, "WORK"); mutable.update { it.copy(messages = cached) }
        val messages = repository.channel(task.id, "WORK"); val obstacles = repository.obstacles(task.id)
        mutable.update { it.copy(messages = messages, obstacles = obstacles) }
        refreshData()
    }
    fun metadata(server: String) = runOperation {
        val result = repository.metadata(server)
        mutable.update { it.copy(metadata = result) }
    }
    fun login(server: String, userName: String, password: String, totp: String, backup: String? = null) = runOperation {
        repository.login(server, userName, password, totp, backup)
        mutable.update { it.copy(signedIn = true, server = repository.server, metadata = null) }
        touch()
        refreshData()
    }
    fun refresh() = runOperation { refreshData() }
    private suspend fun refreshData() {
        // Never retain stale counts or derive replacements from a partially loaded task page.
        mutable.update { it.copy(dashboard = null) }
        val identity = repository.me()
        try { repository.publishDeviceMetadata() } catch (error: CancellationException) { throw error } catch (_: Exception) { /* inventory is best-effort; do not block the signed-in session */ }
        val page = repository.tasks()
        mutable.update { it.copy(identity = identity, tasks = page.items, nextCursor = page.nextCursor,
            selectedTask = it.selectedTask?.let { selected -> page.items.find { task -> task.id == selected.id } }) }
        // Every authenticated role receives its own authorized totals; the server applies RLS.
        val dashboard = repository.dashboard()
        val titles = repository.cachedTitles(page.items)
        mutable.update { it.copy(dashboard = dashboard, titles = it.titles + titles) }
        loadTitles(page.items)
        if (mutable.value.names.isEmpty()) runCatching { repository.directory() }.getOrNull()?.let { names -> mutable.update { it.copy(names = names) } }
        runCatching { loadQueues() }
        startEnrollmentAutomation()
    }

    /** Polls only the authenticated device's own enrollment status; no keys or codes are copied by staff. */
    private fun startEnrollmentAutomation() {
        if (enrollmentJob?.isActive == true) return
        enrollmentJob = viewModelScope.launch {
            repeat(60) {
                if (!mutable.value.signedIn || mutable.value.locked) return@launch
                val status = runCatching { repository.enrollment() }.getOrNull()
                if (status != null) {
                    mutable.update { it.copy(enrollment = status) }
                    if (status.ready) return@launch
                }
                delay(10_000)
            }
        }
    }
    /**
     * Fills titles for the first visible tasks from their encrypted WORK channel, one at a time, in the background.
     * Failures keep the task title unavailable for this refresh; they are not shown as errors.
     */
    private fun loadTitles(tasks: List<TaskItem>) {
        viewModelScope.launch {
            for (task in tasks.take(8)) {
                if (mutable.value.locked || !mutable.value.signedIn || mutable.value.titles.containsKey(task.id)) continue
                try {
                    val title = repository.channel(task.id, "WORK").lastOrNull { it.type == "task.details" }?.text?.substringBefore('\n')?.takeIf { it.isNotBlank() }
                    if (title != null) mutable.update { it.copy(titles = it.titles + (task.id to title)) }
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    // The title stays unavailable until a later refresh; this is not shown as an error.
                }
            }
        }
    }

    private suspend fun loadQueues() {
        fun str(o: JsonObject, k: String) = o[k]?.let { if (it is kotlinx.serialization.json.JsonNull) null else it.jsonPrimitive.content }
        val reminders = repository.queue("reminders?limit=6")["items"]!!.jsonArray.map { it.jsonObject }.map { ReminderRow(str(it, "id")!!, str(it, "taskId")!!, str(it, "publicReference")!!, str(it, "kind")!!, str(it, "nextAt")!!) }
        val obstacles = repository.queue("obstacles?limit=100")["items"]!!.jsonArray.size
        val expenses = repository.queue("expenses?state=submitted&limit=100")["items"]!!.jsonArray.size
        val chats = repository.queue("channels?limit=100")["items"]!!.jsonArray.map { it.jsonObject }.filter { str(it, "channel") == "CHAT" }
            .map { ChatRow(str(it, "taskId")!!, str(it, "publicReference")!!, str(it, "lastSequence")!!.toLong(), str(it, "lastAt"), str(it, "phase")!!) }
        mutable.update { it.copy(upcomingReminders = reminders, openObstacles = obstacles, pendingExpenses = expenses, chats = chats) }
    }
    fun openChat(taskId: String) {
        if (mutable.value.locked) return
        val task = mutable.value.tasks.find { it.id == taskId } ?: return
        mutable.update { it.copy(selectedTask = task, messages = emptyList(), channel = "CHAT", preview = null) }
        loadChannel()
    }
    /** Appended conversation events (shared schema with Web); history is never rewritten. */
    fun chatEvent(type: String, target: String, text: String = "", pinned: Boolean? = null) = runOperation {
        val task = mutable.value.selectedTask ?: return@runOperation
        require(mutable.value.channel == "CHAT")
        repository.queueEvent(task.id, type, target, text, pinned)
        mutable.update { it.copy(messages = repository.cachedChannel(task.id, "CHAT")) }
        mutable.update { it.copy(messages = repository.channel(task.id, "CHAT")) }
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
        enrollmentJob?.cancel()
        try { repository.logout() }
        finally { mutable.update { AppState(server = it.server, busy = true, deviceId = it.deviceId, publicKeySpki = it.publicKeySpki) } }
    }
    private fun fullLoginNotice(message: String) { mutable.update { AppState(server = it.server, deviceId = it.deviceId, publicKeySpki = it.publicKeySpki, busy = true, notice = message) } }
    fun mfaBegin(password: String, totp: String) = runOperation { val pending = repository.mfaBegin(password, totp); mutable.update { it.copy(mfaPending = pending) } }
    fun mfaConfirm(code: String) = runOperation { val id = mutable.value.mfaPending?.get("id")?.jsonPrimitive?.content ?: return@runOperation; repository.mfaConfirm(id, code); fullLoginNotice("MFA rotated. Use the next new code for full login; no refresh-token reuse.") }
    fun backupCodes(password: String, code: String) = runOperation { val codes = repository.issueBackupCodes(password, code); mutable.update { it.copy(backupCodes = codes) } }
    fun loadBackupCodes() = runOperation { val codes = repository.backupCodes(); mutable.update { it.copy(backupCodes = codes) } }
    fun changePassword(old: String, next: String, code: String) = runOperation { repository.changePassword(old, next, code); fullLoginNotice("Password changed. Sign in again; old sessions and refresh families were revoked.") }
    fun recoveryTicket(user: String, device: String, key: String, fingerprint: String, code: String, signed: String?) = runOperation { val ticket = repository.recoveryTicket(user, device, key, fingerprint, code, signed); mutable.update { it.copy(recoveryTicket = ticket) } }
    fun recoveryClaim(server: String, token: String, password: String, seed: String, code: String) = runOperation { repository.recoveryClaim(server, token, password, seed, code); fullLoginNotice("Recovery claim accepted for login only. Use the new password and next MFA code; MLS approval is still required.") }
    fun staff() = runOperation { val staff = repository.employees(); mutable.update { it.copy(staff = staff) } }
    fun devices() = runOperation { val devices = repository.devices(); mutable.update { it.copy(devices = devices) } }
    fun createStaff(body: JsonObject) = runOperation { repository.createStaff(body); mutable.update { it.copy(notice = "User/device provisioned by the actual API; no MLS membership was granted.") } }
    fun approveDevice(body: JsonObject) = runOperation { repository.approveDevice(body); mutable.update { it.copy(notice = "Login device approved; this is not MLS enrollment.") } }
    fun profile(id: String, name: String, revision: Long) = runOperation { repository.profile(id, name, revision); mutable.update { it.copy(notice = "Existing display-name profile updated.") } }
    fun permissions(id: String, grants: List<String>) = runOperation { repository.permissions(id, grants); mutable.update { it.copy(notice = "Explicit metadata permissions updated; no crypto membership granted.") } }
    fun role(id: String, role: String, revision: Long, code: String, signed: String?) = runOperation { repository.role(id, role, revision, code, signed); mutable.update { it.copy(notice = "Role update accepted by the API; new certificate/device and per-group renewal may still be required.") } }
    fun transferOwner(owner: String) = runOperation { val task = mutable.value.selectedTask ?: return@runOperation; repository.transferOwner(task, owner); refreshData() }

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
                val message = gov.taskmgmt.app.core.errors.userMessage(error)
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
