package gov.taskmgmt.app.data

import java.time.Instant
import gov.taskmgmt.app.network.ApiException
import gov.taskmgmt.app.network.LoginRequest
import gov.taskmgmt.app.network.TaskApi
import gov.taskmgmt.app.network.TaskItem
import gov.taskmgmt.app.network.TaskCursor
import gov.taskmgmt.app.network.normalizeServer

class TaskRepository(private val store: SessionStore) {
    private var session: Session? = null
    private val signingKey = DeviceSigningKey()
    val server: String get() = store.server
    fun hasPersistedSession(): Boolean = store.hasSession()
    fun forgetMemory() { session = null }
    fun deviceProvisioning(): Pair<String, String> = store.deviceId to signingKey.publicKeySpki()

    suspend fun restore(): Boolean {
        session = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { store.load() }
        return session != null
    }

    suspend fun metadata(server: String) = TaskApi(server).metadata()

    suspend fun login(server: String, userName: String, password: String, totp: String) {
        val address = normalizeServer(server)
        val api = TaskApi(address)
        val deviceId = store.deviceId
        val challenge = api.challenge(deviceId)
        val proof = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { signingKey.signChallenge(challenge.challenge) }
        val response = api.login(LoginRequest(userName, password, deviceId, totp, challenge.id, proof))
        val next = Session(address, response.accessToken, response.expiresAt)
        require(next.token.isNotBlank()) { "Server returned an empty session." }
        // Confirm the token before making it the persisted active session.
        api.me(next.token)
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            store.save(next)
            store.server = address
        }
        session = next
    }

    private fun active(): Session = session?.takeIf { Instant.parse(it.expiresAt).isAfter(Instant.now()) }
        ?: throw ApiException(401)

    suspend fun me() = active().let { TaskApi(it.server).me(it.token) }
    suspend fun dashboard() = active().let { TaskApi(it.server).dashboard(it.token) }
    suspend fun tasks(cursor: TaskCursor? = null) = active().let { TaskApi(it.server).tasks(it.token, cursor) }
    suspend fun acknowledge(task: TaskItem) = active().let { TaskApi(it.server).acknowledge(it.token, task) }
    suspend fun logout() {
        val previous = session
        try { if (previous != null) TaskApi(previous.server).logout(previous.token) }
        finally { clear() }
    }
    fun clear() { session = null; store.clear() }
}
