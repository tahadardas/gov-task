package gov.taskmgmt.app.data

import java.time.Instant
import android.os.Build
import gov.taskmgmt.app.network.ApiException
import gov.taskmgmt.app.network.LoginRequest
import gov.taskmgmt.app.network.TaskApi
import gov.taskmgmt.app.network.TaskItem
import gov.taskmgmt.app.network.TaskCursor
import gov.taskmgmt.app.network.normalizeServer
import gov.taskmgmt.app.network.RefreshRequest
import kotlinx.coroutines.*
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

class TaskRepository(private val store: SessionStore) {
    private var session: Session? = null
    private val rotation = Mutex()
    private val signingKey = DeviceSigningKey()
    private val cryptoDelegate = lazy { OperationalCrypto(EncryptedVault(store.appContext), PrivateFiles(store.appContext), ContentRecovery(store.appContext)) { active().token } }
    private val crypto get() = cryptoDelegate.value
    val server: String get() = store.server
    fun hasPersistedSession(): Boolean = store.hasSession()
    fun forgetMemory() { session = null; if (cryptoDelegate.isInitialized()) crypto.lock(); ReportExport.clear(store.appContext) }
    fun deviceProvisioning(): Pair<String, String> = store.deviceId to signingKey.publicKeySpki()

    suspend fun restore(): Boolean {
        session = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { store.load() }
        session?.identity?.let { crypto.bind(session!!.server, it, signingKey.publicKeySpki()) }
        return session != null
    }
    fun cachedIdentity() = session?.identity

    suspend fun metadata(server: String) = TaskApi(server).metadata()

    suspend fun login(server: String, userName: String, password: String, totp: String, backupCode: String? = null) {
        val address = normalizeServer(server)
        val api = TaskApi(address)
        val deviceId = store.deviceId
        val challenge = api.challenge(deviceId)
        val proof = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { signingKey.signChallenge(challenge.challenge) }
        val response = api.login(LoginRequest(userName, password, deviceId, if (backupCode == null) totp else "", challenge.id, proof, backupCode = backupCode))
        val actor = api.me(response.accessToken)
        require(actor.deviceId == store.deviceId) { "Authenticated device differs from this installation." }
        val next = Session(address, response.accessToken, response.expiresAt, actor, response.refreshToken, response.refreshExpiresAt)
        require(next.renewable()) { "Server returned an invalid refresh lifetime." }
        require(next.token.isNotBlank()) { "Server returned an empty session." }
        // Confirm the token before making it the persisted active session.
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            store.save(next)
            store.server = address
        }
        session = next
    }

    private suspend fun active(): Session = rotation.withLock {
        val previous = session ?: throw ApiException(401)
        if (Instant.parse(previous.expiresAt).isAfter(Instant.now().plusSeconds(30))) return@withLock previous
        if (!previous.renewable() || previous.refreshInFlight) { clear(); throw ApiException(401) }
        val api = TaskApi(previous.server)
        // Challenge reads/signing can be retried safely; no refresh token has been transmitted yet.
        val challenge = api.challenge(store.deviceId)
        val signature = withContext(Dispatchers.Default) { signingKey.signChallenge(challenge.challenge) }
        try {
            withContext(Dispatchers.IO) { store.save(previous.copy(refreshInFlight = true)) }
            val response = api.refresh(RefreshRequest(previous.refreshToken!!, store.deviceId, challenge.id, signature))
            val next = Session(previous.server, response.accessToken, response.expiresAt, previous.identity, response.refreshToken, response.refreshExpiresAt)
            require(next.token.isNotBlank() && next.renewable() && Instant.parse(next.expiresAt).isAfter(Instant.now()))
            withContext(Dispatchers.IO) { store.save(next) }
            session = next
            next
        } catch (error: Exception) {
            // Do not retry, even on timeout/cancellation. An accepted rotation's reply may have been lost.
            withContext(NonCancellable + Dispatchers.IO) { clear(); runCatching { api.logout(previous.token) } }
            if (error is CancellationException) throw error
            throw ApiException(401, "refresh_outcome_uncertain")
        }
    }

    suspend fun me() = active().let {
        val actor = TaskApi(it.server).me(it.token)
        require(actor.deviceId == store.deviceId)
        crypto.bind(it.server, actor, withContext(Dispatchers.Default) { signingKey.publicKeySpki() })
        if (session?.token == it.token) {
            val updated = it.copy(identity = actor)
            session = updated
            withContext(Dispatchers.IO) { store.save(updated) }
        }
        actor
    }
    private fun deviceMetadata(): kotlinx.serialization.json.JsonObject {
        val context = store.appContext
        val type = if (context.resources.configuration.smallestScreenWidthDp >= 600) "tablet" else "phone"
        val version = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull()
        return kotlinx.serialization.json.buildJsonObject {
            put("platform", kotlinx.serialization.json.JsonPrimitive("android")); put("deviceType", kotlinx.serialization.json.JsonPrimitive(type)); put("manufacturer", kotlinx.serialization.json.JsonPrimitive(Build.MANUFACTURER.take(100))); put("model", kotlinx.serialization.json.JsonPrimitive(Build.MODEL.take(150))); put("osName", kotlinx.serialization.json.JsonPrimitive("Android")); put("osVersion", kotlinx.serialization.json.JsonPrimitive(Build.VERSION.RELEASE.take(64)));
            if (!version.isNullOrBlank()) put("appVersion", kotlinx.serialization.json.JsonPrimitive(version.take(64)))
        }
    }
    suspend fun publishDeviceMetadata() = active().let { TaskApi(it.server).postObject("/auth/devices/metadata", it.token, deviceMetadata()) }
    suspend fun enrollment() = active().let { crypto.enrollment(it.token) }
    suspend fun createContentArchive(key: ByteArray, confirmed: Boolean): String { me(); return crypto.createContentArchive(key, confirmed) }
    suspend fun stageContentArchive(uri: android.net.Uri) = withContext(Dispatchers.IO) { ContentRecovery(store.appContext).stageCiphertext(uri) }
    suspend fun importContentArchive(id: String, key: ByteArray, confirmed: Boolean) { me(); crypto.importContentArchive(id, key, confirmed) }
    suspend fun contentHistory(id: String) = active().let { crypto.contentHistory(id) }
    suspend fun openHistoricalFile(id: String, message: String) = active().let { crypto.openHistoricalFile(id, message) }
    suspend fun pinAuthority(fingerprint: String) = crypto.pin(fingerprint)
    suspend fun renewCredential(task: String, channel: String) = active().let { crypto.renewCredential(it.token, task, channel) }
    suspend fun prepareEmployeeRenewal() = active().let { crypto.prepareEmployeeRenewal(it.token); crypto.enrollment(it.token) }
    suspend fun rejoinWelcome(task: String, channel: String) = active().let { crypto.rejoinWelcome(it.token, task, channel) }
    suspend fun readdEmployeeDevice(task: String, channel: String, device: String) = active().let { crypto.enrollment(it.token); crypto.readdEmployeeDevice(it.token, task, channel, device) }
    suspend fun channel(task: String, channel: String) = active().let { crypto.enrollment(it.token); crypto.synchronize(it.token, task, channel) }
    suspend fun cachedChannel(task: String, channel: String) = crypto.cachedMessages(task, channel)
    suspend fun pendingPacket(task: String, channel: String) = crypto.pendingPacket(task, channel)
    suspend fun quarantinePacket(task: String, channel: String, sequence: Long) = crypto.quarantinePacket(task, channel, sequence)
    suspend fun clearReadHistory(task: String, channel: String) = crypto.clearReadHistory(task, channel)
    suspend fun queueMessage(task: String, channel: String, type: String, text: String, replyTo: String? = null, mentions: List<String> = emptyList()) = crypto.enqueue(task, channel, type, text, replyTo, mentions = mentions)
    suspend fun queueEvent(task: String, type: String, target: String, text: String = "", pinned: Boolean? = null) = crypto.enqueue(task, "CHAT", type, text, target = target, pinned = pinned)
    /** Local-only: titles this device has already decrypted in WORK. */
    suspend fun cachedTitles(tasks: List<TaskItem>): Map<String, String> = tasks.mapNotNull { task ->
        runCatching { crypto.cachedMessages(task.id, "WORK").lastOrNull { it.type == "task.details" }?.text?.substringBefore('\n')?.takeIf { it.isNotBlank() } }.getOrNull()?.let { task.id to it } }.toMap()
    suspend fun directory(): Map<String, String> = active().let { session ->
        TaskApi(session.server).getObject("/auth/directory", session.token)["items"]!!.jsonArray.associate { it.jsonObject["id"]!!.jsonPrimitive.content to it.jsonObject["displayName"]!!.jsonPrimitive.content } }
    suspend fun queue(path: String) = active().let { TaskApi(it.server).getObject("/queues/$path", it.token) }
    suspend fun createTask(title: String, details: String, priority: Int, dueAt: String) = active().let { crypto.createTask(it.token, title, details, priority, dueAt) }
    suspend fun resumeTask(id: String) = active().let { crypto.resumeTask(it.token, id) }
    suspend fun employees() = active().let { TaskApi(it.server).getObject("/auth/users", it.token) }
    suspend fun assignDevice(task: TaskItem, userId: String, deviceId: String, channel: String) = active().let {
        crypto.enrollment(it.token); crypto.assignDevice(it.token, task, userId, deviceId, channel)
        if (channel == "WORK") {
            crypto.cachedMessages(task.id, "WORK").lastOrNull { message -> message.type == "task.details" }?.let { message ->
                crypto.enqueue(task.id, "WORK", "task.details", message.text)
                crypto.synchronize(it.token, task.id, "WORK")
            }
        }
    }
    suspend fun expenses(task: String) = active().let { crypto.expenses(it.token, task) }
    suspend fun financeWritePermission(task: String) = active().let { crypto.financeWritePermission(it.token, task) }
    suspend fun financeAccess(task: String, person: String, device: String, access: String) = active().let { crypto.enrollment(it.token); crypto.financeAccess(it.token, task, person, device, access) }
    suspend fun rekeyRevoked(task: String, channel: String) = active().let { crypto.enrollment(it.token); crypto.rekeyRevoked(it.token, task, channel) }
    suspend fun queueExpense(task: String, amount: String, currency: String, description: String) = crypto.queueExpense(task, amount, currency, description)
    suspend fun queueExpenseDecision(task: String, row: ExpenseView, state: String, reason: String) = crypto.queueExpenseDecision(task, row, state, reason)
    suspend fun queueObstacle(task: String, text: String, severity: Int, followUp: String?, row: ObstacleView? = null) = crypto.queueObstacle(task, text, severity, followUp, row)
    suspend fun obstacles(task: String) = active().let { crypto.obstacles(it.token, task) }
    suspend fun queueFile(task: String, channel: String, uri: android.net.Uri, description: String, expenseId: String? = null) = crypto.queueFile(task, channel, uri, description, expenseId)
    suspend fun queueVoice(task: String, wav: ByteArray) = crypto.queueBytes(task, "CHAT", "voice-${java.util.UUID.randomUUID()}.wav", wav, "رسالة صوتية")
    suspend fun openFile(task: String, channel: String, messageId: String) = active().let { crypto.openFile(it.token, task, channel, messageId) }
    suspend fun task(id: String) = active().let {
        java.util.UUID.fromString(id)
        kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromJsonElement(gov.taskmgmt.app.network.TaskItem.serializer(), TaskApi(it.server).getObject("/tasks/$id", it.token))
    }
    suspend fun report(period: String, at: String): gov.taskmgmt.app.network.ReportMetadata = active().let {
        require(period in setOf("daily", "weekly", "monthly")); Instant.parse(at)
        kotlinx.serialization.json.Json.decodeFromJsonElement(gov.taskmgmt.app.network.ReportMetadata.serializer(), TaskApi(it.server).getObject("/reports?period=$period&at=" + java.net.URLEncoder.encode(at, "UTF-8"), it.token))
    }
    suspend fun exportReport(report: gov.taskmgmt.app.network.ReportMetadata, at: String, format: String): Pair<ReportArtifact, java.io.File?> = active().let {
        TaskApi(it.server).postObject("/reports/exports", it.token, kotlinx.serialization.json.buildJsonObject {
            put("period", kotlinx.serialization.json.JsonPrimitive(report.period)); put("at", kotlinx.serialization.json.JsonPrimitive(at)); put("format", kotlinx.serialization.json.JsonPrimitive(format))
        })
        withContext(Dispatchers.Default) {
            val actor = it.identity ?: error("Refresh the verified account first.")
            val scope = EncryptedVault(store.appContext).use { vault -> vault.scope(it.server, actor.userId, actor.deviceId) }
            val artifact = ReportExport.create(store.appContext, report, format, scope)
            var preview: java.io.File? = null
            try {
                currentCoroutineContext().ensureActive(); check(session != null)
                crypto.rememberReport(artifact)
                if (format == "pdf") preview = ReportExport.preview(store.appContext, artifact, scope)
                currentCoroutineContext().ensureActive(); check(session != null)
                artifact to preview
            } catch (error: Exception) { preview?.delete(); artifact.file.delete(); throw error }
        }
    }
    suspend fun privateReports(): List<ReportArtifact> = crypto.reports().map { (name, format, scope) -> ReportExport.restore(store.appContext, name, format, scope) }.filter { it.file.exists() }
    suspend fun previewReport(artifact: ReportArtifact): java.io.File = active().let {
        val actor = it.identity ?: error("Verify the account first.")
        val scope = EncryptedVault(store.appContext).use { vault -> vault.scope(it.server, actor.userId, actor.deviceId) }
        withContext(Dispatchers.Default) {
            val file = ReportExport.preview(store.appContext, artifact, scope)
            try { currentCoroutineContext().ensureActive(); check(session != null); file } catch (error: Exception) { file.delete(); throw error }
        }
    }
    suspend fun audit(after: Long = 0): gov.taskmgmt.app.network.AuditPage = active().let {
        kotlinx.serialization.json.Json.decodeFromJsonElement(gov.taskmgmt.app.network.AuditPage.serializer(), TaskApi(it.server).getObject("/audit?after=$after&limit=100", it.token))
    }
    private suspend fun stepUp(current: Session, password: String, totp: String): kotlinx.serialization.json.JsonObject {
        val challenge = TaskApi(current.server).challenge(store.deviceId)
        val signature = withContext(Dispatchers.Default) { signingKey.signChallenge(challenge.challenge) }
        return kotlinx.serialization.json.buildJsonObject {
            put("currentPassword", kotlinx.serialization.json.JsonPrimitive(password)); put("totp", kotlinx.serialization.json.JsonPrimitive(totp))
            put("challengeId", kotlinx.serialization.json.JsonPrimitive(challenge.id)); put("deviceSignature", kotlinx.serialization.json.JsonPrimitive(signature))
        }
    }
    suspend fun mfaBegin(password: String, totp: String) = active().let { TaskApi(it.server).postObject("/auth/mfa/begin", it.token, stepUp(it, password, totp)) }
    suspend fun mfaConfirm(id: String, totp: String) = active().let {
        TaskApi(it.server).postObject("/auth/mfa/confirm", it.token, kotlinx.serialization.json.buildJsonObject { put("id", kotlinx.serialization.json.JsonPrimitive(id)); put("totp", kotlinx.serialization.json.JsonPrimitive(totp)) })
        crypto.securityValue("backupCodes", kotlinx.serialization.json.JsonArray(emptyList())); clear() // Full login/next code required; do not reuse revoked refresh family.
    }
    suspend fun issueBackupCodes(password: String, totp: String): List<String> = active().let {
        val result = TaskApi(it.server).postObject("/auth/mfa/backup-codes", it.token, stepUp(it, password, totp))
        val codes = result.getValue("codes") as kotlinx.serialization.json.JsonArray
        require(codes.size == 10); crypto.securityValue("backupCodes", codes)
        codes.map { code -> (code as kotlinx.serialization.json.JsonPrimitive).content }
    }
    suspend fun backupCodes() = crypto.backupCodes()
    suspend fun changePassword(old: String, next: String, totp: String) = active().let {
        TaskApi(it.server).postObject("/auth/password", it.token, kotlinx.serialization.json.buildJsonObject { put("currentPassword", kotlinx.serialization.json.JsonPrimitive(old)); put("newPassword", kotlinx.serialization.json.JsonPrimitive(next)); put("totp", kotlinx.serialization.json.JsonPrimitive(totp)) })
        crypto.securityValue("backupCodes", kotlinx.serialization.json.JsonArray(emptyList())); clear()
    }
    suspend fun recoveryTicket(user: String, device: String, spki: String, fingerprint: String, totp: String, signed: String?): kotlinx.serialization.json.JsonObject = active().let {
        require(it.identity?.role == "principal" && SecurityFields.fingerprint(spki) == fingerprint.trim()) { "Principal/trusted physical SPKI fingerprint confirmation required." }
        val proof = stepUp(it, "", totp)
        val result = TaskApi(it.server).postObject("/auth/recovery/tickets", it.token, kotlinx.serialization.json.buildJsonObject {
            put("userId", kotlinx.serialization.json.JsonPrimitive(user)); put("deviceId", kotlinx.serialization.json.JsonPrimitive(device)); put("devicePublicKey", kotlinx.serialization.json.JsonPrimitive(spki))
            put("confirmedFingerprint", kotlinx.serialization.json.JsonPrimitive(fingerprint.trim())); put("totp", kotlinx.serialization.json.JsonPrimitive(totp))
            put("challengeId", proof.getValue("challengeId")); put("deviceSignature", proof.getValue("deviceSignature")); if (!signed.isNullOrBlank()) put("signedRevocations", kotlinx.serialization.json.JsonPrimitive(signed))
        })
        crypto.securityValue("recoveryTicket", result); result
    }
    suspend fun recoveryClaim(server: String, ticket: String, password: String, seed: String, totp: String) {
        val api = TaskApi(normalizeServer(server)); val challenge = api.challenge(store.deviceId)
        val signature = withContext(Dispatchers.Default) { signingKey.signChallenge(challenge.challenge) }
        api.publicPost("/auth/recovery/claim", kotlinx.serialization.json.buildJsonObject {
            put("client", kotlinx.serialization.json.JsonPrimitive("android")); put("recoveryToken", kotlinx.serialization.json.JsonPrimitive(ticket)); put("deviceId", kotlinx.serialization.json.JsonPrimitive(store.deviceId))
            put("challengeId", kotlinx.serialization.json.JsonPrimitive(challenge.id)); put("deviceSignature", kotlinx.serialization.json.JsonPrimitive(signature)); put("newPassword", kotlinx.serialization.json.JsonPrimitive(password))
            put("newTotpSecret", kotlinx.serialization.json.JsonPrimitive(seed)); put("newTotp", kotlinx.serialization.json.JsonPrimitive(totp))
        })
        clear(); store.server = normalizeServer(server)
    }
    suspend fun createStaff(body: kotlinx.serialization.json.JsonObject) = active().let { TaskApi(it.server).postObject("/auth/users", it.token, body) }
    suspend fun devices() = active().let { TaskApi(it.server).getObject("/auth/devices", it.token) }
    suspend fun approveDevice(body: kotlinx.serialization.json.JsonObject) = active().let { TaskApi(it.server).postObject("/auth/devices/approve", it.token, body) }
    suspend fun profile(id: String, name: String, revision: Long) = active().let { TaskApi(it.server).putObject("/auth/users/$id/profile", it.token, kotlinx.serialization.json.buildJsonObject { put("displayName", kotlinx.serialization.json.JsonPrimitive(name)); put("expectedRevision", kotlinx.serialization.json.JsonPrimitive(revision)) }) }
    suspend fun permissions(id: String, grants: List<String>) = active().let { TaskApi(it.server).putObject("/auth/users/$id/permissions", it.token, kotlinx.serialization.json.buildJsonObject { put("permissions", kotlinx.serialization.json.JsonArray(grants.map { code -> kotlinx.serialization.json.JsonPrimitive(code) })) }) }
    suspend fun role(id: String, role: String, revision: Long, totp: String, signed: String?) = active().let {
        val proof = stepUp(it, "", totp)
        TaskApi(it.server).putObject("/auth/users/$id/role", it.token, kotlinx.serialization.json.buildJsonObject { put("role", kotlinx.serialization.json.JsonPrimitive(role)); put("expectedRevision", kotlinx.serialization.json.JsonPrimitive(revision)); put("totp", kotlinx.serialization.json.JsonPrimitive(totp))
            put("challengeId", proof.getValue("challengeId")); put("deviceSignature", proof.getValue("deviceSignature")); if (!signed.isNullOrBlank()) put("signedRevocations", kotlinx.serialization.json.JsonPrimitive(signed)) })
    }
    suspend fun transferOwner(task: TaskItem, owner: String) = active().let { TaskApi(it.server).postObject("/tasks/${task.id}/owner", it.token, kotlinx.serialization.json.buildJsonObject { put("newOwnerId", kotlinx.serialization.json.JsonPrimitive(owner)); put("expectedRevision", kotlinx.serialization.json.JsonPrimitive(task.revision)) }) }
    suspend fun transition(task: TaskItem, phase: Int, reason: String) = active().let {
        crypto.queueTransition(task, phase, reason); crypto.enrollment(it.token); crypto.synchronize(it.token, task.id, "WORK")
    }
    suspend fun dashboard() = active().let { TaskApi(it.server).dashboard(it.token) }
    suspend fun tasks(cursor: TaskCursor? = null) = active().let {
        val page = TaskApi(it.server).tasks(it.token, cursor)
        crypto.cacheTasks(page.items, cursor != null)
        page
    }
    suspend fun cachedTasks() = crypto.cachedTasks()
    suspend fun acknowledge(task: TaskItem) = active().let { TaskApi(it.server).acknowledge(it.token, task) }
    suspend fun logout() {
        try { if (session != null) active().let { TaskApi(it.server).logout(it.token) } }
        finally { clear() }
    }
    fun clear() { forgetMemory(); store.clear() }
}
