package gov.taskmgmt.app.data

import android.util.Base64
import gov.taskmgmt.app.core.crypto.*
import gov.taskmgmt.app.network.*
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.util.UUID

data class EnrollmentStatus(
    val fingerprint: String = "",
    val status: String = "Not requested",
    val ready: Boolean = false,
    val pendingTasks: List<String> = emptyList(),
    val verificationCode: String? = null,
)
data class ChannelMessage(val id: String, val type: String, val text: String, val sender: String, val status: String, val replyTo: String? = null, val hasAttachment: Boolean = false,
    val edited: Boolean = false, val deleted: Boolean = false, val pinned: Boolean = false, val readBy: Int = 0,
    /** Authenticated MLS sender user (null for this device's own queued messages) and server-observed display time. */
    val senderUser: String? = null, val at: String? = null, val mentions: List<String> = emptyList())

/** Shared conversation event types (see Web chat/model.ts). They are appended events, never history rewrites. */
val ConversationEvents = setOf("message.receipt", "chat.edit", "chat.delete", "chat.pin", "chat.read")
data class ObstacleView(val id: String, val severity: Int, val revision: Long, val resolved: Boolean, val description: String?, val resolution: String?, val canResolve: Boolean = false)

/** Rust owns all MLS cryptography. SQLite commits the entire sealed snapshot before any transmit.
 * The principal still establishes the immutable root explicitly; already-approved
 * employee/manager devices pin that published root automatically and never receive
 * or generate a private authority key. */
class OperationalCrypto(private val vault: EncryptedVault, private val files: PrivateFiles? = null, private val recovery: ContentRecovery? = null, private val tokenProvider: (suspend () -> String)? = null) {
    companion object {
        const val sharedObstaclePayloads = true // API019 + shared Web obstacle.details/resolution confirmed.
    }
    private val mutex = Mutex()
    @Volatile private var generation = 0L
    private var binding: Binding? = null
    private data class Binding(val server: String, val actor: Identity, val authSpki: String, val scope: String)
    fun bind(server: String, actor: Identity, authSpki: String) {
        if (binding?.actor?.userId != actor.userId || binding?.server != server) generation++
        binding = Binding(server, actor, authSpki, vault.scope(server, actor.userId, actor.deviceId))
    }
    fun lock() { generation++; binding = null; files?.clearPreviews() }

    private suspend fun <T> work(block: suspend (Binding, MutableMap<String, JsonElement>, () -> Unit) -> T): T = withContext(Dispatchers.Default) {
        mutex.withLock {
            val b = binding ?: error("Unlock the app first.")
            val lease = generation
            val state = (vault.load(b.scope) ?: JsonObject(emptyMap())).toMutableMap()
            val check = { check(lease == generation && binding == b) { "App locked." } }
            currentCoroutineContext().ensureActive(); check()
            block(b, state, check)
        }
    }
    private suspend fun save(b: Binding, state: MutableMap<String, JsonElement>, check: () -> Unit) {
        currentCoroutineContext().ensureActive(); check()
        withContext(Dispatchers.IO) { vault.save(b.scope, JsonObject(state)) }
        check()
    }
    private fun bytes(value: String) = Base64.decode(value, Base64.NO_WRAP)
    private fun field(s: Map<String, JsonElement>, name: String) = s[name]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content
    private fun array(s: Map<String, JsonElement>, name: String) = s[name]?.jsonArray ?: JsonArray(emptyList())
    private fun obj(s: Map<String, JsonElement>, name: String) = s[name]?.jsonObject ?: JsonObject(emptyMap())
    private fun groups(s: Map<String, JsonElement>) = obj(s, "groups").toMutableMap()
    private fun native(s: Map<String, JsonElement>, op: String, vararg args: Pair<String, Any?>): JsonObject {
        val key = bytes(field(s, "stateKey") ?: error("Request encryption enrollment first."))
        try { return CryptoCore.call(op, "key" to key, "identity" to bytes(field(s, "identity") ?: error("Missing identity.")), *args) }
        finally { key.fill(0) }
    }
    private fun requireReady(s: Map<String, JsonElement>) { require(field(s, "certified") == "true" &&
        (field(s, "certExpires")?.toLong() ?: 0) > Instant.now().epochSecond) { "A current encryption certificate and fingerprint pin are required." } }
    private fun fingerprint(key: String) = MessageDigest.getInstance("SHA-256").digest(bytes(key)).joinToString("") { "%02x".format(it) }
    private fun status(b: Binding, s: Map<String, JsonElement>): EnrollmentStatus = EnrollmentStatus(field(s, "candidate")?.let(::fingerprint) ?: "",
        when { field(s, "certified") == "true" && array(s, "packages").any { field(it.jsonObject, "attempted") == "true" && field(it.jsonObject, "published") != "true" } -> "Verified certificate / pinned authority; package publication outcome uncertain (existing groups only)"
            field(s, "certified") == "true" -> "Verified certificate / pinned authority"
            field(s, "candidate") == null -> "Organization root not established by the primary Web device"
            field(s, "pinned") == null && b.actor.role == "principal" -> "Compare fingerprint through a trusted channel, then explicitly pin"
            field(s, "pinned") == null -> "Published organization root will be pinned automatically"
            else -> "Pending principal approval of this device's MLS identity" }, field(s, "certified") == "true",
        obj(s, "creates").filterValues { field(it.jsonObject, "status") != "complete" }.keys.toList(),
        verificationCode = field(s, "mlsPublicKey")?.let { localKey ->
            CryptoCore.call("cert.code", "mls_key" to localKey, "auth_key" to b.authSpki).string("code")
        })

    suspend fun enrollment(token: String): EnrollmentStatus = work { b, s, check ->
        if (field(s, "identity") == null) {
            val key = ByteArray(32).also(SecureRandom()::nextBytes)
            try {
                val created = CryptoCore.call("identity.create", "key" to key)
                s["stateKey"] = JsonPrimitive(key.b64()); s["identity"] = created.getValue("identity"); s["mlsPublicKey"] = created.getValue("mls_key")
                save(b, s, check)
            } finally { key.fill(0) }
        }
        val api = TaskApi(b.server, tokenProvider)
        check(); api.postObject("/auth/crypto/identity", token, buildJsonObject { put("mlsPublicKey", s.getValue("mlsPublicKey")) })
        check(); val remote = api.getObject("/auth/crypto/identity", token)
        val candidate = field(remote, "publicKey")
        if (candidate != null) {
            require(bytes(candidate).size == 32)
            val pin = field(s, "pinned")
            require(pin == null || MessageDigest.isEqual(bytes(pin), bytes(candidate))) { "Organization authority changed. Enrollment is blocked." }
            s["candidate"] = JsonPrimitive(candidate)
            if (pin == null && b.actor.role != "principal") s["pinned"] = JsonPrimitive(candidate)
        }
        val credential = field(remote, "credential")
        s["certified"] = JsonPrimitive(false)
        if (field(s, "pinned") != null && credential != null) {
            require(field(remote, "mlsPublicKey") == field(s, "mlsPublicKey")) { "Server MLS key differs from this installation." }
            val cert = CryptoCore.call("cert.verify", "authority" to bytes(field(s, "pinned")!!), "credential" to bytes(credential))["cert"]!!.jsonObject
            require(field(cert, "device_id") == b.actor.deviceId && field(cert, "user_id") == b.actor.userId &&
                MessageDigest.isEqual(bytes(field(cert, "auth_key")!!), bytes(b.authSpki)) &&
                field(cert, "mls_key") == field(s, "mlsPublicKey") &&
                cert["admin"]!!.jsonPrimitive.boolean == (b.actor.role in setOf("principal", "manager")) &&
                !cert["managed"]!!.jsonPrimitive.boolean) { "Certificate identity/auth key/role or personal-device status mismatch." }
            val now = Instant.now().epochSecond
            val issued = cert["issued_at"]!!.jsonPrimitive.long; val expiry = cert["expires_at"]!!.jsonPrimitive.long
            require(issued <= now + 600 && expiry > now && expiry > issued && expiry - issued <= 90 * 86400L) { "Certificate expired or invalid validity period." }
            if (field(s, "credential") != credential) {
                require(field(s, "credential") == null) { "Certificate renewal requires a coordinated native/group update; retained groups are not reset or silently re-enrolled." }
                s["identity"] = native(s, "identity.enroll", "authority" to bytes(field(s, "pinned")!!), "credential" to bytes(credential)).getValue("identity")
                s["credential"] = JsonPrimitive(credential)
            }
            val sequence = remote["revocationSequence"]!!.jsonPrimitive.long
            val previous = field(s, "revocationSequence")?.toLong() ?: 0
            require(sequence >= previous) { "Revocation rollback." }
            val signed = field(remote, "signedRevocations")
            if (signed != null) {
                if (sequence == previous && field(s, "signedRevocations") != null) require(signed == field(s, "signedRevocations")) { "Revocation sequence reused." }
                val revoked = native(s, "identity.revocations", "signed" to bytes(signed))
                require(revoked["seq"]!!.jsonPrimitive.long == sequence) { "Signed revocation sequence mismatch." }
                val list = Json.parseToJsonElement(bytes(signed).toString(Charsets.UTF_8)).jsonObject
                val payload = Json.parseToJsonElement(bytes(field(list, "p")!!).toString(Charsets.UTF_8)).jsonObject
                val ids = payload["revoked"]!!.jsonArray.map { it.jsonPrimitive.content }
                require(!ids.contains(b.actor.deviceId) && array(s, "revoked").all { it.jsonPrimitive.content in ids }) { "Device revoked or revocation list rolled back." }
                s["identity"] = revoked.getValue("identity"); s["signedRevocations"] = JsonPrimitive(signed); s["revoked"] = payload.getValue("revoked")
            } else require(sequence == 0L) { "Signed revocation list unavailable." }
            s["revocationSequence"] = JsonPrimitive(sequence)
            s["certified"] = JsonPrimitive(true)
            s["certExpires"] = JsonPrimitive(expiry)
            if (s["packages"] == null) {
                val packages = native(s, "identity.key_packages", "count" to 5)
                s["identity"] = packages.getValue("identity")
                s["packages"] = JsonArray(packages["key_packages"]!!.jsonArray.map { pkg -> buildJsonObject {
                    put("id", UUID.randomUUID().toString()); put("package", pkg)
                    put("expiresAt", Instant.ofEpochSecond(minOf(expiry, now + 6 * 86400L)).toString()); put("published", false)
                } })
            }
        }
        save(b, s, check) // Includes updated identity and all package private state before publishing.
        if (field(s, "certified") == "true") {
            check(); val available = api.getObject("/crypto/key-packages/available", token)["available"]!!.jsonPrimitive.long
            if (available < 3) {
                val fresh = native(s, "identity.key_packages", "count" to 5)
                s["identity"] = fresh.getValue("identity")
                s["packages"] = JsonArray(array(s, "packages") + fresh["key_packages"]!!.jsonArray.map { pkg -> buildJsonObject {
                    put("id", UUID.randomUUID().toString()); put("package", pkg)
                    put("expiresAt", Instant.ofEpochSecond(minOf(field(s, "certExpires")!!.toLong(), Instant.now().epochSecond + 6 * 86400L)).toString()); put("published", false)
                } })
                save(b, s, check)
            }
            val packages = array(s, "packages").toMutableList()
            for (i in packages.indices) {
                val p = packages[i].jsonObject
                if (p["published"]!!.jsonPrimitive.boolean || field(p, "attempted") == "true") continue
                val marked = JsonObject(p + ("attempted" to JsonPrimitive(true)))
                packages[i] = marked; s["packages"] = JsonArray(packages); save(b, s, check)
                check(); api.postObject("/crypto/key-packages", token, JsonObject(p.filterKeys { it !in setOf("published", "attempted") }))
                packages[i] = JsonObject(marked + ("published" to JsonPrimitive(true))); s["packages"] = JsonArray(packages)
                save(b, s, check)
            }
        }
        status(b, s)
    }
    suspend fun pin(fingerprint: String): EnrollmentStatus = work { b, s, check ->
        val candidate = field(s, "candidate") ?: error("Load the organization authority first.")
        require(fingerprint.trim().lowercase() == fingerprint(candidate)) { "Fingerprint confirmation mismatch." }
        require(field(s, "pinned") == null || field(s, "pinned") == candidate) { "Authority pins cannot be replaced." }
        s["pinned"] = JsonPrimitive(candidate); save(b, s, check); status(b, s)
    }
    suspend fun cachedEnrollment(): EnrollmentStatus = work { b, s, _ -> status(b, s) }
    suspend fun createContentArchive(recoveryKey: ByteArray, offlineCustodyConfirmed: Boolean): String = work { b, s, check ->
        requireReady(s); require(offlineCustodyConfirmed) { "Keep the random recovery key separately in owner-protected offline custody first." }
        val archive = recovery ?: error("Private archive store unavailable.")
        val selected = JsonObject(s.filterKeys { it in setOf("stateKey", "identity", "mlsPublicKey", "credential", "pinned", "certified", "groups", "archivedGroups", "outbox", "tasks") || it.startsWith("expenseMetadata:") })
        val records = array(s, "outbox") + groups(s).values.flatMap { array(it.jsonObject, "inbox") }
        val attachments = records.filter { field(it.jsonObject, "status") in setOf("received", "receivedLocal", "savedServer", "delivered") }.mapNotNull { r -> r.jsonObject["payload"]?.jsonObject }.filter { it["attachment"] != null }
            .distinctBy { "${field(it, "taskId")}:${field(it, "channel")}:${field(it["attachment"]!!.jsonObject, "id")}" }
        require(attachments.size <= 100)
        var fileBytes = 0L
        val copied = attachments.mapNotNull { payload ->
            val metadata = payload.getValue("attachment").jsonObject; val id = metadata.string("id")
            val source = files!!.sealed(b.scope, id)
            if (!source.exists()) null else {
                fileBytes += source.length(); require(fileBytes <= ContentRecovery.MAX_PLAIN / 2) { "Private attachments exceed archive budget." }
                val data = withContext(Dispatchers.IO) { source.readBytes() }
                try { buildJsonObject { put("taskId", payload.getValue("taskId")); put("channel", payload.getValue("channel")); put("id", id); put("ciphertext", data.b64()) } } finally { data.fill(0) }
            }
        }
        check(); val (id, ciphertext) = archive.seal(b.actor.userId, field(s, "pinned")!!, b.actor.deviceId, selected, JsonArray(copied), recoveryKey)
        try { check(); withContext(Dispatchers.IO) { archive.write(id, ciphertext) }; check(); id } finally { ciphertext.fill(0) }
    }
    suspend fun importContentArchive(archiveId: String, recoveryKey: ByteArray, ownerConfirmed: Boolean) = work { b, s, check ->
        requireReady(s); require(ownerConfirmed) { "Explicit same-owner/offline recovery authorization is required." }
        val archive = recovery ?: error("Private archive store unavailable.")
        val ciphertext = withContext(Dispatchers.IO) { archive.read(archiveId) }
        val history = try { archive.open(ciphertext, b.actor.userId, field(s, "pinned")!!, b.actor.deviceId, recoveryKey) } finally { ciphertext.fill(0) }
        require(history.string("archiveId") == archiveId)
        val root = ContentRecovery.organization(field(s, "pinned")!!)
        val newKey = bytes(field(s, "stateKey")!!)
        try {
            require(array(s, "recoveredHistory").size < 10 && array(s, "recoveredHistory").none { it.jsonObject.string("archiveId") == archiveId })
            val descriptors = history.getValue("files").jsonArray.map { entry -> JsonObject(entry.jsonObject - "ciphertext") }
            val content = JsonObject(history + ("files" to JsonArray(descriptors)))
            val plain = content.toString().toByteArray()
            val sealed = try { CryptoCore.binary("local.seal", plain, ContentRecovery.historyAad(root, b.actor.userId, b.actor.deviceId, archiveId), newKey).data } finally { plain.fill(0) }
            try {
                // Never copy OLD stateKey, identity, groups, packages, credentials, cursors or outbox into active state.
                s["recoveredHistory"] = JsonArray(array(s, "recoveredHistory") + buildJsonObject { put("archiveId", archiveId); put("sealed", sealed.b64()) })
                history.getValue("files").jsonArray.forEach { entry -> val f = entry.jsonObject; val data = f.bytes("ciphertext")
                    try { check(); withContext(Dispatchers.IO) { files!!.writeSealed(b.scope, "recovery:$archiveId:${f.string("id")}", data) } } finally { data.fill(0) }
                }
                save(b, s, check) // Fresh device/Keystore AAD + fresh state key; history is read-only.
            } finally { sealed.fill(0) }
        } finally { newKey.fill(0) }
    }
    private fun readRecovered(b: Binding, s: Map<String, JsonElement>, archiveId: String): JsonObject {
        val record = array(s, "recoveredHistory").first { it.jsonObject.string("archiveId") == archiveId }.jsonObject
        val newKey = bytes(field(s, "stateKey")!!); val cipher = record.bytes("sealed")
        val plain = try { CryptoCore.binary("local.open", cipher, ContentRecovery.historyAad(ContentRecovery.organization(field(s, "pinned")!!), b.actor.userId, b.actor.deviceId, archiveId), newKey).data } finally { newKey.fill(0); cipher.fill(0) }
        try { return Json.parseToJsonElement(plain.toString(Charsets.UTF_8)).jsonObject } finally { plain.fill(0) }
    }
    suspend fun contentHistory(archiveId: String): JsonObject = work { b, s, _ -> requireReady(s); readRecovered(b, s, archiveId) }
    suspend fun openHistoricalFile(archiveId: String, messageId: String): Pair<java.io.File, String> = work { b, s, check ->
        requireReady(s); val history = readRecovered(b, s, archiveId)
        val record = history.getValue("messages").jsonArray.first { it.jsonObject.string("messageId") == messageId }.jsonObject
        val metadata = record.getValue("payload").jsonObject.getValue("attachment").jsonObject
        val id = metadata.string("id"); val key = metadata.bytes("key"); val storage = files!!
        val cipher = withContext(Dispatchers.IO) { storage.sealed(b.scope, "recovery:$archiveId:$id").readBytes() }
        val plain = try { NativeAttachments.open(key, cipher, MessageContext.fileAad(record.string("taskId"), record.string("channel"), id)) } finally { key.fill(0); cipher.fill(0) }
        try { require(plain.size.toLong() == metadata["size"]!!.jsonPrimitive.long); metadata["sha256"]?.let { require(MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(plain), metadata.bytes("sha256"))) }
            check(); val preview = withContext(Dispatchers.IO) { storage.preview(b.scope, "recovery:$archiveId:$id", plain, metadata.string("mime")) }; try { check(); preview to metadata.string("mime") } catch (error: Exception) { preview.delete(); throw error }
        } finally { plain.fill(0) }
    }
    suspend fun prepareEmployeeRenewal(token: String) = work { b, s, check ->
        require(b.actor.role in setOf("employee", "technical")) { "Owner/manager renewal uses the pure membership-update action." }
        val api = TaskApi(b.server, tokenProvider); check(); val remote = api.getObject("/auth/crypto/identity", token)
        val pin = field(s, "pinned") ?: error("Confirm the organization authority independently first.")
        require(field(remote, "publicKey") == pin && field(remote, "mlsPublicKey") == field(s, "mlsPublicKey"))
        val credential = field(remote, "credential") ?: error("Principal must approve the new same-key certificate first.")
        val cert = CryptoCore.call("cert.verify", "authority" to bytes(pin), "credential" to bytes(credential))["cert"]!!.jsonObject
        RenewalRules.self(b.actor, cert, field(s, "mlsPublicKey")!!, b.authSpki)
        val enrolled = native(s, "identity.enroll", "authority" to bytes(pin), "credential" to bytes(credential))
        s["identity"] = enrolled.getValue("identity"); s["credential"] = JsonPrimitive(credential); s["certExpires"] = cert.getValue("expires_at"); s["certified"] = JsonPrimitive(true)
        val packages = native(s, "identity.key_packages", "count" to 5)
        s["identity"] = packages.getValue("identity")
        s["packages"] = JsonArray(packages["key_packages"]!!.jsonArray.map { pkg -> buildJsonObject {
            put("id", UUID.randomUUID().toString()); put("package", pkg); put("expiresAt", Instant.ofEpochSecond(minOf(cert["expires_at"]!!.jsonPrimitive.long, Instant.now().plusSeconds(6 * 86400L).epochSecond)).toString()); put("published", false)
        } })
        s["employeeRenewalPrepared"] = JsonPrimitive(true)
        save(b, s, check) // Identity and all new private packages durable before public publication.
        status(b, s)
    }
    suspend fun rejoinWelcome(token: String, task: String, channel: String) = work { b, s, check ->
        requireReady(s); val gid = MessageContext.group(task, channel); val all = groups(s)
        val prior = all[gid]?.jsonObject ?: error("No retained group; use initial synchronization instead.")
        check(); val welcome = TaskApi(b.server, tokenProvider).getObject("/tasks/$task/channels/$channel/welcome", token)
        require(welcome["epoch"]!!.jsonPrimitive.long > prior["epoch"]!!.jsonPrimitive.long) { "A newer manager remove/re-add Welcome is required." }
        val joined = native(s, "group.join", "group_id" to gid, "welcome" to bytes(field(welcome, "welcome")!!))
        require(joined["epoch"] == welcome["epoch"])
        s["archivedGroups"] = JsonObject(obj(s, "archivedGroups") + ("$gid:${field(prior, "epoch")}" to prior))
        s["identity"] = joined.getValue("identity")
        all[gid] = buildJsonObject { put("blob", joined.getValue("group")); put("epoch", joined.getValue("epoch")); put("joinedEpoch", joined.getValue("epoch")); put("cursor", 0); put("inbox", JsonArray(emptyList())) }
        s["groups"] = JsonObject(all); save(b, s, check)
    }
    suspend fun renewCredential(token: String, task: String, channel: String) = work { b, s, check ->
        require(b.actor.role in setOf("principal", "manager") && b.actor.can("crypto.manage")) { "Employee renewal requires authorized manager remove/re-add and fresh Welcome; no direct employee membership update." }
        val gid = MessageContext.group(task, channel); val api = TaskApi(b.server, tokenProvider)
        check(); require(field(api.getObject("/tasks/$task", token), "ownerId") == b.actor.userId) { "Only the task owner can submit this renewal commit." }
        val all = groups(s); val g = all[gid]?.jsonObject?.toMutableMap() ?: error("Actual retained group membership is required.")
        require(g["pending"] == null && array(s, "outbox").none { field(it.jsonObject, "taskId") == task && field(it.jsonObject, "channel") == channel && field(it.jsonObject, "status") == "uncertain" }) { "Reconcile pending membership/outbox before renewal." }
        check(); val channels = api.getObject("/tasks/$task/channels", token)["items"]!!.jsonArray
        val current = channels.firstOrNull { field(it.jsonObject, "kind") == channel }?.jsonObject ?: error("Metadata permission is not crypto membership.")
        require(current["epoch"]!!.jsonPrimitive.long == g["epoch"]!!.jsonPrimitive.long) { "Synchronize sequential commits before renewing." }
        val members = native(s, "group.members", "group_id" to gid, "group" to bytes(field(g, "blob")!!))["members"]!!.jsonArray.map { field(it.jsonObject, "device_id")!! }
        require(b.actor.deviceId in members)
        check(); val remote = api.getObject("/auth/crypto/identity", token)
        val pin = field(s, "pinned") ?: error("Independently confirm the authority fingerprint first.")
        require(field(remote, "publicKey") == pin && field(remote, "mlsPublicKey") == field(s, "mlsPublicKey")) { "Renewal root/signing key changed." }
        val credential = field(remote, "credential") ?: error("Principal must approve a valid renewed certificate first.")
        val sequence = remote["revocationSequence"]!!.jsonPrimitive.long
        require(sequence >= (field(s, "revocationSequence")?.toLong() ?: 0)) { "Renewal revocation rollback." }
        field(remote, "signedRevocations")?.let { signed ->
            val revocations = native(s, "identity.revocations", "signed" to bytes(signed))
            require(revocations["seq"]!!.jsonPrimitive.long == sequence)
            s["identity"] = revocations.getValue("identity"); s["signedRevocations"] = JsonPrimitive(signed)
            val envelope = Json.parseToJsonElement(bytes(signed).toString(Charsets.UTF_8)).jsonObject
            val list = Json.parseToJsonElement(bytes(field(envelope, "p")!!).toString(Charsets.UTF_8)).jsonObject.getValue("revoked").jsonArray
            require(list.none { it.jsonPrimitive.content == b.actor.deviceId } && array(s, "revoked").all { old -> list.any { it == old } })
            s["revoked"] = list
        } ?: require(sequence == 0L)
        s["revocationSequence"] = JsonPrimitive(sequence)
        val cert = CryptoCore.call("cert.verify", "authority" to bytes(pin), "credential" to bytes(credential))["cert"]!!.jsonObject
        RenewalRules.self(b.actor, cert, field(s, "mlsPublicKey")!!, b.authSpki)
        require(cert["expires_at"]!!.jsonPrimitive.long > Instant.now().epochSecond)
        val base = g["epoch"]!!.jsonPrimitive.long
        val writers = g["writers"] ?: run {
            require(base > 0)
            check(); val previous = api.getObject("/tasks/$task/channels/$channel/commits?afterEpoch=${base - 1}&limit=100", token)["items"]!!.jsonArray
                .firstOrNull { it.jsonObject["epoch"]!!.jsonPrimitive.long == base }?.jsonObject ?: error("Verified existing writer roster is required.")
            require(previous["devices"]!!.jsonArray.map { it.jsonPrimitive.content }.toSet() == members.toSet())
            previous.getValue("writers")
        }
        val renewed = native(s, "group.renew_credential", "group_id" to gid, "group" to bytes(field(g, "blob")!!), "credential" to bytes(credential))
        require(renewed["base_epoch"]!!.jsonPrimitive.long == base && renewed["welcome"] is JsonNull)
        val request = buildJsonObject { put("id", UUID.randomUUID().toString()); put("baseEpoch", base); put("devices", JsonArray(members.map(::JsonPrimitive)))
            put("writers", writers); put("commit", renewed.getValue("commit")); put("welcome", JsonNull) }
        s["identity"] = renewed.getValue("identity"); s["credential"] = JsonPrimitive(credential); s["certExpires"] = cert.getValue("expires_at"); s["certified"] = JsonPrimitive(true)
        g["blob"] = renewed.getValue("group"); g["pending"] = request
        all[gid] = JsonObject(g); s["groups"] = JsonObject(all)
        save(b, s, check) // New identity and staged group are committed together BEFORE membership POST.
        acceptPending(b, s, token, gid, task, channel, check)
    }
    suspend fun cacheTasks(tasks: List<TaskItem>, append: Boolean) = work { b, s, check ->
        val json = Json { ignoreUnknownKeys = true }
        val previous = if (append) s["tasks"]?.let { json.decodeFromJsonElement<List<TaskItem>>(it) } ?: emptyList() else emptyList()
        s["tasks"] = json.encodeToJsonElement((previous + tasks).distinctBy { it.id })
        save(b, s, check)
    }
    suspend fun cachedTasks(): List<TaskItem> = work { _, s, _ ->
        s["tasks"]?.let { Json { ignoreUnknownKeys = true }.decodeFromJsonElement<List<TaskItem>>(it) } ?: emptyList()
    }
    suspend fun rememberReport(artifact: ReportArtifact) = work { b, s, check ->
        require(artifact.scope == b.scope)
        val records = array(s, "reportArtifacts").filter { field(it.jsonObject, "filename") != artifact.file.name }
        s["reportArtifacts"] = JsonArray(records + buildJsonObject { put("filename", artifact.file.name); put("format", artifact.format) }); save(b, s, check)
    }
    suspend fun reports(): List<Triple<String, String, String>> = work { b, s, _ -> array(s, "reportArtifacts").map { Triple(field(it.jsonObject, "filename")!!, field(it.jsonObject, "format")!!, b.scope) } }
    suspend fun securityValue(name: String, value: JsonElement) = work { b, s, check ->
        require(name in setOf("backupCodes", "recoveryTicket")); s[name] = value; save(b, s, check)
    }
    suspend fun backupCodes(): List<String> = work { _, s, _ -> array(s, "backupCodes").map { it.jsonPrimitive.content } }

    suspend fun createTask(token: String, title: String, details: String, priority: Int, dueAt: String): TaskItem {
        val task = work { b, s, check ->
            requireReady(s); require(b.actor.can("task.create") && b.actor.can("crypto.manage")) { "Explicit task.create and crypto.manage permissions are required." }
            require(title.isNotBlank() && title.length <= 300 && details.length <= 16000 && priority in 1..4)
            Instant.parse(dueAt)
            val id = UUID.randomUUID().toString(); val messageId = UUID.randomUUID().toString(); val detailsId = UUID.randomUUID().toString()
            val all = groups(s)
            for (channel in listOf("WORK", "CHAT", "FINANCE")) {
                val gid = MessageContext.group(id, channel)
                val created = native(s, "group.create", "group_id" to gid)
                all[gid] = buildJsonObject { put("blob", created.getValue("group")); put("epoch", 0); put("joinedEpoch", 0); put("cursor", 0); put("inbox", JsonArray(emptyList())) }
            }
            val gid = MessageContext.group(id, "WORK"); val g = all.getValue(gid).jsonObject.toMutableMap()
            val payload = buildJsonObject { put("type", "task.details"); put("taskId", id); put("channel", "WORK"); put("messageId", messageId); put("title", title); put("description", details); put("text", "$title\n$details") }
            val encrypted = native(s, "group.encrypt", "group_id" to gid, "group" to bytes(field(g, "blob")!!), "plaintext" to payload.toString().toByteArray(), "aad" to MessageContext.aad(id, "WORK", messageId))
            g["blob"] = encrypted.getValue("group"); all[gid] = JsonObject(g); s["groups"] = JsonObject(all)
            val request = buildJsonObject { put("id", id); put("encryptedPayload", encrypted.getValue("message")); put("priority", priority); put("dueAt", dueAt); put("idempotencyKey", id); put("timeZone", "Asia/Damascus") }
            // Preserve even a failed create and its exact request/key before transmission; no regenerated ciphertext.
            s["creates"] = JsonObject(obj(s, "creates") + (id to buildJsonObject { put("request", request); put("details", payload); put("detailsMessageId", detailsId); put("status", "uncertain") }))
            save(b, s, check)
            check(); val created = TaskApi(b.server, tokenProvider).postObject("/tasks", token, request)
            require(field(created, "id") == id) { "Server did not retain client task id." }
            for (channel in listOf("WORK", "CHAT", "FINANCE")) applyMembership(b, s, token, id, channel, emptyList(), emptyList(), check)
            s["creates"] = JsonObject(obj(s, "creates") + (id to buildJsonObject { put("request", request); put("details", payload); put("detailsMessageId", detailsId); put("status", "created") }))
            save(b, s, check)
            TaskItem(id, field(created, "publicReference")!!, created["phase"]!!.jsonPrimitive.int, priority, dueAt, created["revision"]!!.jsonPrimitive.long, b.actor.userId) to detailsId
        }
        // The draft payload consumed epoch 0. Publish details again at the fresh, accepted WORK epoch.
        enqueue(task.first.id, "WORK", "task.details", "$title\n$details", fixedId = task.second)
        synchronize(token, task.first.id, "WORK")
        completeCreate(task.first.id)
        return task.first
    }
    private suspend fun completeCreate(id: String) = work { b, s, check ->
        val create = obj(s, "creates")[id]!!.jsonObject
        s["creates"] = JsonObject(obj(s, "creates") + (id to JsonObject(create + ("status" to JsonPrimitive("complete")))))
        save(b, s, check)
    }
    suspend fun resumeTask(token: String, id: String): TaskItem {
        val recovered = work { b, s, check ->
            requireReady(s); UUID.fromString(id); require(b.actor.can("task.create") && b.actor.can("crypto.manage"))
            val create = obj(s, "creates")[id]?.jsonObject ?: error("No private pending create for this task.")
            val request = create.getValue("request").jsonObject
            val api = TaskApi(b.server, tokenProvider)
            val task = try { check(); api.getObject("/tasks/$id", token) }
                catch (error: ApiException) { if (error.status != 404) throw error; check(); api.postObject("/tasks", token, request) }
            require(field(task, "id") == id)
            for (channel in listOf("WORK", "CHAT", "FINANCE")) {
                val gid = MessageContext.group(id, channel); val g = groups(s)[gid]?.jsonObject ?: error("Missing retained group state.")
                if (g["pending"] != null) acceptPending(b, s, token, gid, id, channel, check)
                else if (g["epoch"]!!.jsonPrimitive.long == 0L) applyMembership(b, s, token, id, channel, emptyList(), emptyList(), check)
            }
            val detailsId = field(create, "detailsMessageId") ?: UUID.randomUUID().toString()
            s["creates"] = JsonObject(obj(s, "creates") + (id to JsonObject(create + ("detailsMessageId" to JsonPrimitive(detailsId)))))
            save(b, s, check)
            Triple(TaskItem(id, field(task, "publicReference")!!, task["phase"]!!.jsonPrimitive.int, request["priority"]!!.jsonPrimitive.int,
                field(request, "dueAt")!!, task["revision"]!!.jsonPrimitive.long, b.actor.userId), detailsId, field(create.getValue("details").jsonObject, "text")!!)
        }
        enqueue(id, "WORK", "task.details", recovered.third, fixedId = recovered.second)
        synchronize(token, id, "WORK"); completeCreate(id); return recovered.first
    }
    private suspend fun applyMembership(b: Binding, s: MutableMap<String, JsonElement>, token: String, task: String, channel: String,
        packages: List<String>, deviceIds: List<String>, check: () -> Unit, writers: List<String>? = null, removeDevices: List<String> = emptyList()) {
        val gid = MessageContext.group(task, channel); var all = groups(s); var g = all.getValue(gid).jsonObject.toMutableMap()
        require(g["pending"] == null) { "Pending membership update must be reconciled before another change." }
        val members = native(s, "group.members", "group_id" to gid, "group" to bytes(field(g, "blob")!!))["members"]!!.jsonArray.map { field(it.jsonObject, "device_id")!! }
        val revoked = array(s, "revoked").map { it.jsonPrimitive.content }.toSet()
        val removed = members.filter { it in revoked || it in removeDevices }
        require(b.actor.deviceId !in removed) { "Do not remove the operating device from its own workflow." }
        val result = native(s, "group.commit", "group_id" to gid, "group" to bytes(field(g, "blob")!!), "add" to packages.map(::bytes), "remove" to removed)
        val devices = (members.filterNot { it in removed } + deviceIds).distinct()
        val request = buildJsonObject {
            put("id", UUID.randomUUID().toString()); put("baseEpoch", g.getValue("epoch"))
            put("devices", JsonArray(devices.map(::JsonPrimitive))); put("writers", JsonArray((writers ?: devices).filter { it in devices }.map(::JsonPrimitive)))
            put("commit", result.getValue("commit")); put("welcome", result["welcome"] ?: JsonNull)
        }
        g["blob"] = result.getValue("group"); g["pending"] = request
        all[gid] = JsonObject(g); s["groups"] = JsonObject(all); save(b, s, check)
        acceptPending(b, s, token, gid, task, channel, check)
    }
    private suspend fun acceptPending(b: Binding, s: MutableMap<String, JsonElement>, token: String, gid: String, task: String, channel: String, check: () -> Unit) {
        var all = groups(s); val g = all.getValue(gid).jsonObject.toMutableMap()
        val request = g.getValue("pending").jsonObject
        // Explicit resume reuses the exact durable membership id/request; never regenerate a pending commit.
        check(); val accepted = TaskApi(b.server, tokenProvider).postObject("/tasks/$task/channels/$channel/membership", token, request)
        val merged = native(s, "group.merge", "group_id" to gid, "group" to bytes(field(g, "blob")!!))
        require(accepted["epoch"]!!.jsonPrimitive.long == merged["epoch"]!!.jsonPrimitive.long)
        val verified = native(s, "group.members", "group_id" to gid, "group" to merged.bytes("group"))["members"]!!.jsonArray.map { field(it.jsonObject, "device_id")!! }.toSet()
        require(verified == request["devices"]!!.jsonArray.map { it.jsonPrimitive.content }.toSet()) { "Accepted membership does not match MLS certificate devices." }
        g["blob"] = merged.getValue("group"); g["epoch"] = merged.getValue("epoch"); g["writers"] = request.getValue("writers"); g.remove("pending")
        all = groups(s); all[gid] = JsonObject(g); s["groups"] = JsonObject(all); save(b, s, check)
    }
    suspend fun assignDevice(token: String, task: TaskItem, personId: String, deviceId: String, channel: String) = work { b, s, check ->
        requireReady(s); require(b.actor.can("task.assign") && b.actor.can("crypto.manage")); UUID.fromString(personId); UUID.fromString(deviceId)
        require(channel in setOf("WORK", "CHAT")) { "Finance membership requires a separate explicit financial access workflow." }
        check(); val api = TaskApi(b.server, tokenProvider)
        val members = api.getObject("/tasks/${task.id}/members", token)["items"]!!.jsonArray
        if (members.none { field(it.jsonObject, "personId") == personId }) {
            val current = api.getObject("/tasks/${task.id}", token)
            require(current["phase"]!!.jsonPrimitive.int == 0) { "Assign the employee in the draft phase before changing channel membership." }
            api.postObject("/tasks/${task.id}/assign", token, buildJsonObject { put("members", JsonArray(listOf(JsonPrimitive(personId)))); put("expectedRevision", current.getValue("revision")) })
        }
        sync(b, s, token, task.id, channel, check)
        val claimKey = "${task.id}:$channel:$deviceId"
        val claims = obj(s, "claims").toMutableMap()
        var claim = claims[claimKey]?.jsonObject ?: buildJsonObject { put("idempotencyKey", UUID.randomUUID().toString()) }
        claims[claimKey] = claim; s["claims"] = JsonObject(claims); save(b, s, check)
        if (field(claim, "package") == null) {
            check(); val pkg = api.postObject("/tasks/${task.id}/channels/$channel/key-packages/$deviceId/claim", token, buildJsonObject { put("idempotencyKey", claim.getValue("idempotencyKey")) })
            claim = JsonObject(claim + ("package" to pkg.getValue("package"))); claims[claimKey] = claim; s["claims"] = JsonObject(claims); save(b, s, check)
        }
        applyMembership(b, s, token, task.id, channel, listOf(field(claim, "package")!!), listOf(deviceId), check)
        // Caller must publish fresh details after WORK membership; never reuse old ciphertext.
    }
    suspend fun readdEmployeeDevice(token: String, task: String, channel: String, device: String) = work { b, s, check ->
        requireReady(s); require(b.actor.can("crypto.manage")); UUID.fromString(device)
        val api = TaskApi(b.server, tokenProvider); check(); require(field(api.getObject("/tasks/$task", token), "ownerId") == b.actor.userId)
        sync(b, s, token, task, channel, check, allowFrozen = true)
        val gid = MessageContext.group(task, channel); val g = groups(s).getValue(gid).jsonObject
        val members = native(s, "group.members", "group_id" to gid, "group" to bytes(field(g, "blob")!!))["members"]!!.jsonArray
        require(members.any { field(it.jsonObject, "device_id") == device } && device != b.actor.deviceId)
        val claimKey = "$gid:renewal:$device:${field(g, "epoch")}"; val claims = obj(s, "claims").toMutableMap()
        var claim = claims[claimKey]?.jsonObject ?: buildJsonObject { put("idempotencyKey", UUID.randomUUID().toString()) }
        claims[claimKey] = claim; s["claims"] = JsonObject(claims); save(b, s, check)
        if (field(claim, "package") == null) {
            check(); val pkg = api.postObject("/tasks/$task/channels/$channel/key-packages/$device/claim", token, buildJsonObject { put("idempotencyKey", claim.getValue("idempotencyKey")) })
            claim = JsonObject(claim + ("package" to pkg.getValue("package"))); claims[claimKey] = claim; s["claims"] = JsonObject(claims); save(b, s, check)
        }
        applyMembership(b, s, token, task, channel, listOf(field(claim, "package")!!), listOf(device), check,
            writers = g["writers"]?.jsonArray?.map { it.jsonPrimitive.content } ?: error("Existing writer roster required."), removeDevices = listOf(device))
    }
    suspend fun financeAccess(token: String, task: String, person: String, device: String, access: String) = work { b, s, check ->
        requireReady(s); require(b.actor.can("finance.manage") && b.actor.can("crypto.manage"))
        UUID.fromString(person); UUID.fromString(device); require(access in setOf("none", "read", "write", "approve"))
        val api = TaskApi(b.server, tokenProvider)
        check(); api.putObject("/tasks/$task/members/$person/finance", token, buildJsonObject { put("access", access) })
        sync(b, s, token, task, "FINANCE", check, allowFrozen = true)
        val g = groups(s).getValue(MessageContext.group(task, "FINANCE")).jsonObject
        val members = native(s, "group.members", "group_id" to MessageContext.group(task, "FINANCE"), "group" to bytes(field(g, "blob")!!))["members"]!!.jsonArray
        check(); val metadata = api.getObject("/tasks/$task/members", token)["items"]!!.jsonArray
        check(); val owner = field(api.getObject("/tasks/$task", token), "ownerId")
        val allowedUsers = metadata.filter { field(it.jsonObject, "moneyAccess") == "write" }.map { field(it.jsonObject, "personId") }.toSet() + owner
        val existing = members.map { field(it.jsonObject, "device_id")!! }
        val writers = members.filter { field(it.jsonObject, "user_id") in allowedUsers }.map { field(it.jsonObject, "device_id")!! }.toMutableList()
        if (access == "write") writers.add(device) else writers.remove(device)
        val packages = mutableListOf<String>()
        if (access != "none" && device !in existing) {
            val key = "$task:FINANCE:$device"
            val claims = obj(s, "claims").toMutableMap()
            var claim = claims[key]?.jsonObject ?: buildJsonObject { put("idempotencyKey", UUID.randomUUID().toString()) }
            claims[key] = claim; s["claims"] = JsonObject(claims); save(b, s, check)
            if (field(claim, "package") == null) {
                check(); val claimed = api.postObject("/tasks/$task/channels/FINANCE/key-packages/$device/claim", token, buildJsonObject { put("idempotencyKey", claim.getValue("idempotencyKey")) })
                claim = JsonObject(claim + ("package" to claimed.getValue("package"))); claims[key] = claim; s["claims"] = JsonObject(claims); save(b, s, check)
            }
            packages.add(field(claim, "package")!!)
        }
        applyMembership(b, s, token, task, "FINANCE", packages, if (packages.isNotEmpty()) listOf(device) else emptyList(), check,
            writers = writers.distinct(), removeDevices = if (access == "none") listOf(device) else emptyList())
    }
    suspend fun rekeyRevoked(token: String, task: String, channel: String) = work { b, s, check ->
        requireReady(s); require(b.actor.can("crypto.manage"))
        val api = TaskApi(b.server, tokenProvider); check(); require(field(api.getObject("/tasks/$task", token), "ownerId") == b.actor.userId)
        sync(b, s, token, task, channel, check, allowFrozen = true)
        val gid = MessageContext.group(task, channel); val g = groups(s).getValue(gid).jsonObject
        val writers = g["writers"]?.jsonArray?.map { it.jsonPrimitive.content } ?: error("Existing writer roster is required for rekey.")
        applyMembership(b, s, token, task, channel, emptyList(), emptyList(), check, writers = writers)
    }

    private suspend fun sync(b: Binding, s: MutableMap<String, JsonElement>, token: String, task: String, channel: String, check: () -> Unit, allowFrozen: Boolean = false) {
        requireReady(s)
        val gid = MessageContext.group(task, channel); val api = TaskApi(b.server, tokenProvider)
        require(groups(s)["task:$task:$channel"] == null) { "Legacy experimental group namespace found; state is retained and requires explicit migration, not reset." }
        check(); val metadata = api.getObject("/tasks/$task", token)
        val owner = field(metadata, "ownerId")
        var all = groups(s); var g = all[gid]?.jsonObject?.toMutableMap()
        check(); val channels = api.getObject("/tasks/$task/channels", token)["items"]!!.jsonArray
        val remote = channels.firstOrNull { field(it.jsonObject, "kind") == channel }?.jsonObject ?: error("Channel membership unavailable.")
        require(allowFrozen || !remote["frozen"]!!.jsonPrimitive.boolean) { "Channel frozen; membership update required." }
        val remoteEpoch = remote["epoch"]!!.jsonPrimitive.long
        if (g == null) {
            check(); val welcome = api.getObject("/tasks/$task/channels/$channel/welcome", token)
            val joined = native(s, "group.join", "group_id" to gid, "welcome" to bytes(field(welcome, "welcome")!!))
            require(joined["epoch"]!!.jsonPrimitive.long == welcome["epoch"]!!.jsonPrimitive.long)
            s["identity"] = joined.getValue("identity")
            g = mutableMapOf("blob" to joined.getValue("group"), "epoch" to joined.getValue("epoch"), "joinedEpoch" to joined.getValue("epoch"), "cursor" to JsonPrimitive(0), "inbox" to JsonArray(emptyList()))
            all[gid] = JsonObject(g); s["groups"] = JsonObject(all); save(b, s, check)
        }
        var pages = 0
        while (true) {
            require(++pages <= 2000) { "Inbox exceeds synchronization budget; sync again." }
            check(); val packets = api.getObject("/tasks/$task/packets?channel=$channel&after=${g.getValue("cursor").jsonPrimitive.long}&limit=5", token)["items"]!!.jsonArray
            for (item in packets) {
                val p = item.jsonObject; val sequence = p["sequence"]!!.jsonPrimitive.long
                require(sequence == g.getValue("cursor").jsonPrimitive.long + 1) { "Packet sequence gap." }
                val epoch = p["epoch"]!!.jsonPrimitive.long; val messageId = field(p, "messageId") ?: error("Backend must expose packet messageId.")
                MessageContext.aad(task, channel, messageId)
                if (epoch >= g.getValue("joinedEpoch").jsonPrimitive.long) {
                    // Read old-epoch application packets BEFORE advancing to their successor commit.
                    // This prevents valid unread content being stranded by an eager epoch update.
                    advance(b, s, token, task, channel, gid, g, epoch, check)
                    require(g.getValue("epoch").jsonPrimitive.long == epoch) { "Packet predates retained state; explicit quarantine/recovery required." }
                }
                g["pendingInbox"]?.let { require(it == p) { "Pending inbox replay mismatch." } }
                g["pendingInbox"] = p; all = groups(s); all[gid] = JsonObject(g); s["groups"] = JsonObject(all); save(b, s, check)
                val inbox = array(g, "inbox").toMutableList()
                if (epoch >= g.getValue("joinedEpoch").jsonPrimitive.long) {
                    val ciphertext = field(p, "ciphertextBase64") ?: error("Missing packet ciphertext.")
                    val result = native(s, "group.process", "group_id" to gid, "group" to bytes(field(g, "blob")!!), "message" to bytes(ciphertext), "expected_aad" to MessageContext.aad(task, channel, messageId))
                    val own = array(s, "outbox").firstOrNull { field(it.jsonObject, "messageId") == messageId }?.jsonObject
                    val payload = AuthenticatedPacket.payload(result, task, channel, messageId, epoch, field(p, "senderDevice")!!, b.actor.deviceId, ciphertext, own)
                    if (field(payload, "type") == "message.receipt" && field(result, "kind") == "application" && field(payload, "targetSenderDevice") == b.actor.deviceId) {
                        val original = array(s, "outbox").firstOrNull { field(it.jsonObject, "messageId") == field(payload, "targetMessageId") }?.jsonObject ?: error("Receipt has no original outgoing message.")
                        val senderUser = field(result["sender"]!!.jsonObject, "user_id")!!
                        DeliveryRules.validate(payload, field(p, "senderDevice")!!, senderUser, b.actor.deviceId, original)
                        s["outbox"] = JsonArray(array(s, "outbox").map { item -> if (field(item.jsonObject, "messageId") == field(payload, "targetMessageId"))
                            JsonObject(item.jsonObject + ("status" to JsonPrimitive("delivered"))) else item })
                    }
                    if (field(payload, "type") == "task.details") {
                        val senderUser = if (field(result, "kind") == "own_message") b.actor.userId else field(result["sender"]!!.jsonObject, "user_id")
                        require(owner != null && senderUser == owner) { "Task details must be authenticated as the task owner." }
                    }
                    if (field(payload, "type") == "task.decision") {
                        val senderUser = if (field(result, "kind") == "own_message") b.actor.userId else field(result["sender"]!!.jsonObject, "user_id")!!
                        check(); val roster = api.getObject("/tasks/$task/members", token)["items"]!!.jsonArray
                        val leads = roster.filter { it.jsonObject["lead"]?.jsonPrimitive?.booleanOrNull == true }.map { field(it.jsonObject, "personId")!! }.toSet()
                        check(); val current = api.getObject("/tasks/$task", token)
                        ControlRules.authorize(payload, senderUser, owner, leads, current["revision"]!!.jsonPrimitive.long)
                        val expected = payload["expectedRevision"]!!.jsonPrimitive.long
                        check(); val history = api.getObject("/tasks/$task/history?afterRevision=$expected", token)["items"]!!.jsonArray
                        val linked = history.firstOrNull { field(it.jsonObject, "messageId") == messageId }?.jsonObject
                        require(linked != null && field(linked, "actorId") == senderUser && linked["revision"]!!.jsonPrimitive.long == expected + 1 &&
                            linked["epoch"]?.jsonPrimitive?.long == epoch && field(linked, "encryptedReason") == ciphertext && field(linked, "packetId") == field(p, "id") &&
                            field(linked, "to") == listOf("draft", "assigned", "active", "review", "closed", "cancelled")[payload["phase"]!!.jsonPrimitive.int]) { "Protected WORK history pointer does not match authenticated control." }
                    }
                    if (field(payload, "type") in setOf("obstacle.details", "obstacle.resolution", "expense.decision")) {
                        val senderUser = if (field(result, "kind") == "own_message") b.actor.userId else field(result["sender"]!!.jsonObject, "user_id")!!
                        verifyDomainControl(api, token, task, payload, p, senderUser, check)
                    }
                    inbox.add(buildJsonObject { put("messageId", messageId); put("payload", payload); put("sender", field(p, "senderDevice")!!); put("ciphertext", ciphertext); field(p, "createdAt")?.let { put("at", it) }
                        put("senderUser", if (field(result, "kind") == "own_message") b.actor.userId else field(result["sender"]!!.jsonObject, "user_id")!!); put("status", "receivedLocal") })
                    g["blob"] = result.getValue("group")
                    if (own != null) s["outbox"] = JsonArray(array(s, "outbox").map { if (field(it.jsonObject, "messageId") == messageId) JsonObject(it.jsonObject + mapOf("status" to JsonPrimitive(if (field(it.jsonObject, "status") == "delivered") "delivered" else "savedServer"), "sequence" to JsonPrimitive(sequence))) else it })
                }
                // Historical packets before this Welcome are intentionally not represented as decrypted content.
                g["inbox"] = JsonArray(inbox.takeLast(2000)); g["cursor"] = JsonPrimitive(sequence)
                g.remove("pendingInbox"); all = groups(s); all[gid] = JsonObject(g); s["groups"] = JsonObject(all); save(b, s, check)
            }
            if (packets.size < 5) break
        }
        // No old-epoch packets remain; advance remaining commits before preparing new outgoing ciphertext.
        advance(b, s, token, task, channel, gid, g, maxOf(remoteEpoch, g.getValue("epoch").jsonPrimitive.long), check)
        // First persist inbox/cache/native state above; only then stage one encrypted control receipt.
        val acknowledged = obj(s, "receipts").toMutableMap(); val queue = array(s, "outbox").toMutableList()
        for (entry in array(g, "inbox")) {
            val record = entry.jsonObject; val payload = record["payload"]!!.jsonObject
            val target = field(record, "messageId")!!; val sender = field(record, "sender")!!
            if (field(payload, "type") in ConversationEvents || sender == b.actor.deviceId || acknowledged["$gid:$target"] != null) continue
            val id = UUID.randomUUID().toString()
            val receipt = buildJsonObject { put("type", "message.receipt"); put("taskId", task); put("channel", channel); put("messageId", id)
                put("targetMessageId", target); put("targetSenderDevice", sender); put("recipientDevice", b.actor.deviceId); put("recipientUser", b.actor.userId) }
            queue.add(buildJsonObject { put("taskId", task); put("channel", channel); put("messageId", id); put("payload", receipt); put("status", "queued") })
            acknowledged["$gid:$target"] = JsonPrimitive(id)
        }
        s["receipts"] = JsonObject(acknowledged); s["outbox"] = JsonArray(queue); save(b, s, check)
    }
    private suspend fun advance(b: Binding, s: MutableMap<String, JsonElement>, token: String, task: String, channel: String, gid: String,
        g: MutableMap<String, JsonElement>, target: Long, check: () -> Unit) {
        val api = TaskApi(b.server, tokenProvider)
        var budget = 0
        while (g.getValue("epoch").jsonPrimitive.long < target) {
            require(++budget <= 1000) { "Membership synchronization budget exceeded." }
            check(); val commits = api.getObject("/tasks/$task/channels/$channel/commits?afterEpoch=${g.getValue("epoch").jsonPrimitive.long}&limit=100", token)["items"]!!.jsonArray
            require(commits.isNotEmpty()) { "Missing sequential membership commit." }
            for (item in commits) {
                if (g.getValue("epoch").jsonPrimitive.long == target) break
                val c = item.jsonObject; val base = c["baseEpoch"]!!.jsonPrimitive.long
                require(base == g.getValue("epoch").jsonPrimitive.long && c["epoch"]!!.jsonPrimitive.long == base + 1) { "Membership epoch gap." }
                val result = native(s, "group.process", "group_id" to gid, "group" to bytes(field(g, "blob")!!), "message" to bytes(field(c, "commit")!!))
                val pending = g["pending"]?.jsonObject; val own = field(result, "kind") == "own_commit"
                require(if (own) pending != null && field(pending, "id") == field(c, "id") && field(pending, "commit") == field(c, "commit") && field(c, "senderDevice") == b.actor.deviceId
                    else field(result, "kind") == "commit" && field(result["sender"]!!.jsonObject, "device_id") == field(c, "senderDevice")) { "Unverified membership sender." }
                require(result["epoch"]!!.jsonPrimitive.long == base + 1)
                val members = native(s, "group.members", "group_id" to gid, "group" to result.bytes("group"))["members"]!!.jsonArray.map { field(it.jsonObject, "device_id") }.toSet()
                require(members == c["devices"]!!.jsonArray.map { it.jsonPrimitive.content }.toSet()) { "Server membership differs from authenticated MLS members." }
                if (pending != null) s["membershipHistory"] = JsonArray((array(s, "membershipHistory") + buildJsonObject { put("request", pending); put("status", if (own) "accepted" else "superseded") }).takeLast(1000))
                g["blob"] = result.getValue("group"); g["epoch"] = result.getValue("epoch"); g["writers"] = c.getValue("writers"); g.remove("pending")
                val all = groups(s); all[gid] = JsonObject(g); s["groups"] = JsonObject(all); save(b, s, check)
                require(result["self_removed"]?.jsonPrimitive?.booleanOrNull != true) { "This device was removed from the channel." }
            }
        }
    }
    private suspend fun verifyDomainControl(api: TaskApi, token: String, task: String, payload: JsonObject, packet: JsonObject, sender: String, check: () -> Unit) {
        val type = field(payload, "type"); val message = field(payload, "messageId"); val cipher = field(packet, "ciphertextBase64")
        check()
        when (type) {
            "obstacle.details" -> {
                val rows = api.getObject("/tasks/$task/obstacles", token)["items"]!!.jsonArray
                val row = rows.firstOrNull { field(it.jsonObject, "id") == field(payload, "obstacleId") }?.jsonObject ?: error("No protected obstacle record.")
                require(field(row, "createdBy") == sender && field(row, "messageId") == message && field(row, "encryptedDescription") == cipher &&
                    row["epoch"]!!.jsonPrimitive.long == packet["epoch"]!!.jsonPrimitive.long && field(row, "packetId") == field(packet, "id") &&
                    row["severity"]!!.jsonPrimitive.int == payload["severity"]!!.jsonPrimitive.int &&
                    field(row, "responsibleId") == (field(payload, "responsibleId") ?: sender)) { "Obstacle actor/identity/ciphertext pointer mismatch." }
            }
            "obstacle.resolution" -> {
                val rows = api.getObject("/tasks/$task/obstacles/${field(payload, "obstacleId")}/events", token)["items"]!!.jsonArray
                val row = rows.firstOrNull { field(it.jsonObject, "messageId") == message }?.jsonObject ?: error("No immutable obstacle resolution proof.")
                require(field(row, "actorId") == sender && field(row, "encryptedResolution") == cipher && field(row, "packetId") == field(packet, "id") &&
                    row["epoch"]!!.jsonPrimitive.long == packet["epoch"]!!.jsonPrimitive.long && row["revision"]!!.jsonPrimitive.long == payload["expectedRevision"]!!.jsonPrimitive.long + 1)
            }
            "expense.decision" -> {
                val rows = api.getObject("/tasks/$task/expenses/${field(payload, "expenseId")}/events", token)["items"]!!.jsonArray
                val row = rows.firstOrNull { field(it.jsonObject, "id") == message }?.jsonObject ?: error("No immutable expense decision proof.")
                require(field(row, "actorId") == sender && field(row, "encryptedReason") == cipher && field(row, "toState") == field(payload, "state") &&
                    row["revision"]!!.jsonPrimitive.long == payload["expectedRevision"]!!.jsonPrimitive.long + 1)
            }
        }
    }
    suspend fun synchronize(token: String, task: String, channel: String): List<ChannelMessage> = work { b, s, check ->
        sync(b, s, token, task, channel, check); flush(b, s, token, task, channel, check); messages(s, task, channel)
    }
    suspend fun enqueue(task: String, channel: String, type: String, text: String, replyTo: String? = null, fixedId: String? = null, target: String? = null, pinned: Boolean? = null, mentions: List<String> = emptyList()): String = work { b, s, check ->
        requireReady(s); MessageContext.group(task, channel)
        val event = type in setOf("chat.edit", "chat.delete", "chat.pin", "chat.read")
        require(type in setOf("chat.message", "task.details", "obstacle.created", "obstacle.resolved") && text.isNotBlank() && text.toByteArray().size <= 64 * 1024 || event && target != null)
        if (replyTo != null) UUID.fromString(replyTo)
        val id = fixedId ?: UUID.randomUUID().toString(); UUID.fromString(id)
        if (array(s, "outbox").any { field(it.jsonObject, "messageId") == id }) return@work id
        val payload = buildJsonObject { put("type", type); put("taskId", task); put("channel", channel); put("messageId", id)
            if (!event || type == "chat.edit") put("text", text)
            if (event) put("targetMessageId", target!!)
            if (type == "chat.pin") put("pinned", pinned == true)
            if (type == "chat.message") put("replyTo", replyTo?.let(::JsonPrimitive) ?: JsonNull)
            if (type == "chat.message" && mentions.isNotEmpty()) put("mentions", JsonArray(mentions.distinct().map(::JsonPrimitive)))
            if (type == "task.details") {
                val previous = (array(obj(groups(s), MessageContext.group(task, "WORK")), "inbox") + array(s, "outbox")).mapNotNull { it.jsonObject["payload"]?.jsonObject }
                    .lastOrNull { field(it, "type") == "task.details" && field(it, "taskId") == task }
                val original = previous ?: obj(s, "creates")[task]?.jsonObject?.get("details")?.jsonObject
                put("title", original?.get("title") ?: JsonPrimitive(text.substringBefore('\n')))
                put("description", original?.get("description") ?: JsonPrimitive(text.substringAfter('\n', "")))
            }
        }
        PayloadRules.validate(payload, task, channel, id)
        val queue = array(s, "outbox").toMutableList(); require(queue.count { field(it.jsonObject, "status") !in setOf("savedServer", "delivered", "blocked") } < 500) { "Outbox full." }
        queue.add(buildJsonObject { put("messageId", id); put("taskId", task); put("channel", channel); put("payload", payload); put("status", "queued"); put("at", java.time.Instant.now().toString()) })
        s["outbox"] = JsonArray(queue); save(b, s, check); id
    }
    private suspend fun flush(b: Binding, s: MutableMap<String, JsonElement>, token: String, task: String, channel: String, check: () -> Unit) {
        val gid = MessageContext.group(task, channel); val api = TaskApi(b.server, tokenProvider)
        val queue = array(s, "outbox").toMutableList()
        for (i in queue.indices) {
            var q = queue[i].jsonObject.toMutableMap()
            if (field(q, "taskId") != task || field(q, "channel") != channel || field(q, "status") in setOf("savedServer", "delivered", "blocked")) continue
            if (field(q, "packetStored") == "true" && field(q, "operation") in setOf("obstacle.create", "obstacle.resolve")) {
                val completed = finishObstacle(api, token, task, q)
                q["status"] = JsonPrimitive(if (completed) "savedServer" else "blocked"); queue[i] = JsonObject(q); s["outbox"] = JsonArray(queue); save(b, s, check)
                require(completed) { "Obstacle metadata changed or was rejected; the encrypted packet is retained." }
                continue
            }
            var all = groups(s); val g = all.getValue(gid).jsonObject.toMutableMap(); val epoch = g.getValue("epoch").jsonPrimitive.long
            if (field(q, "status") == "uncertain" && q["epoch"]!!.jsonPrimitive.long != epoch) error("Ambiguous earlier send at another epoch. Reconcile messageId with the server before re-encrypting.")
            if (field(q, "fileId") != null && q["fileUploaded"]?.jsonPrimitive?.booleanOrNull != true) {
                val fileId = field(q, "fileId")!!; val attachment = q.getValue("payload").jsonObject.getValue("attachment").jsonObject
                val expenseId = field(attachment, "expenseId")
                save(b, s, check)
                check(); val stored = api.uploadFile("/tasks/$task/channels/$channel/attachments/$fileId?epoch=$epoch" + (expenseId?.let { "&expenseId=$it" } ?: ""), token, files!!.sealed(b.scope, fileId))
                require(field(stored, "id") == fileId && field(stored, "sha256") == field(q, "sealedHash")) { "File receipt does not match the stored encrypted envelope." }
                q["fileUploaded"] = JsonPrimitive(true); queue[i] = JsonObject(q); s["outbox"] = JsonArray(queue); save(b, s, check)
            }
            if (field(q, "ciphertext") == null || q["epoch"]!!.jsonPrimitive.long != epoch) {
                PayloadRules.validate(q.getValue("payload").jsonObject, task, channel, field(q, "messageId")!!)
                val members = native(s, "group.members", "group_id" to gid, "group" to bytes(field(g, "blob")!!))["members"]!!.jsonArray
                require(members.none { member -> array(s, "revoked").any { it.jsonPrimitive.content == field(member.jsonObject, "device_id") } }) { "A revoked member remains; rekey before encryption." }
                val encrypted = native(s, "group.encrypt", "group_id" to gid, "group" to bytes(field(g, "blob")!!), "plaintext" to q.getValue("payload").toString().toByteArray(), "aad" to MessageContext.aad(task, channel, field(q, "messageId")!!))
                q["recipients"] = JsonArray(members.filter { field(it.jsonObject, "device_id") != b.actor.deviceId })
                require(encrypted["epoch"]!!.jsonPrimitive.long == epoch)
                g["blob"] = encrypted.getValue("group"); q["ciphertext"] = encrypted.getValue("message"); q["epoch"] = JsonPrimitive(epoch)
                all[gid] = JsonObject(g); s["groups"] = JsonObject(all)
            }
            q["status"] = JsonPrimitive("uncertain"); queue[i] = JsonObject(q); s["outbox"] = JsonArray(queue)
            save(b, s, check) // Ratchet + own plaintext cache + exact ciphertext durable before the HTTP request.
            val payload = q.getValue("payload").jsonObject
            val operation = field(q, "operation")
            val endpoint = when (operation) {
                "expense.create" -> "/tasks/$task/expenses"
                "expense.state" -> "/tasks/$task/expenses/${field(payload, "expenseId")}/state"
                "task.transition" -> "/tasks/$task/transition"
                "obstacle.create" -> "/tasks/$task/obstacles"
                "obstacle.resolve" -> "/tasks/$task/obstacles/${field(payload, "obstacleId")}/resolve"
                else -> "/tasks/$task/packets"
            }
            val request = when (operation) {
                "expense.create" -> buildJsonObject { put("id", q.getValue("messageId")); put("epoch", epoch); put("encryptedDetails", q.getValue("ciphertext")) }
                "expense.state" -> buildJsonObject { put("state", payload.getValue("state")); put("expectedRevision", payload.getValue("expectedRevision")); put("epoch", epoch)
                    put("idempotencyKey", q.getValue("messageId")); put("encryptedReason", q.getValue("ciphertext")) }
                "task.transition" -> buildJsonObject { put("phase", payload.getValue("phase")); put("expectedRevision", payload.getValue("expectedRevision")); put("epoch", epoch)
                    put("idempotencyKey", q.getValue("messageId")); put("encryptedReason", q.getValue("ciphertext")) }
                "obstacle.create" -> buildJsonObject { put("id", q.getValue("messageId")); put("epoch", epoch); put("severity", payload.getValue("severity"))
                    put("encryptedDescription", q.getValue("ciphertext")); put("followUpAt", payload["followUpAt"] ?: JsonNull); put("responsibleId", payload["responsibleId"] ?: JsonNull) }
                "obstacle.resolve" -> buildJsonObject { put("expectedRevision", payload.getValue("expectedRevision")); put("epoch", epoch)
                    put("idempotencyKey", q.getValue("messageId")); put("encryptedResolution", q.getValue("ciphertext")) }
                else -> buildJsonObject { put("channel", channel); put("kind", "application"); put("epoch", epoch); put("sequence", 0)
                    put("ciphertextBase64", q.getValue("ciphertext")); put("idempotencyKey", q.getValue("messageId")) }
            }
            val receipt = try { check(); api.postObject(endpoint, token, request) }
            catch (error: ApiException) {
                if (error.status == 409 && error.code == "channel_frozen_or_stale_epoch") {
                    // A definitive transactional rejection permits re-encryption, after the next inbox/commit reconciliation.
                    q["status"] = JsonPrimitive("queued"); queue[i] = JsonObject(q); s["outbox"] = JsonArray(queue); save(b, s, check)
                } else if (error.code in setOf("expense_revision_conflict", "expense_transition_forbidden", "idempotency_conflict", "channel_read_only")) {
                    q["status"] = JsonPrimitive("blocked"); queue[i] = JsonObject(q); s["outbox"] = JsonArray(queue); save(b, s, check)
                }
                throw error
            }
            q["sequence"] = receipt["sequence"] ?: JsonNull
            // HTTP success is savedServer only, never an authenticated recipient delivery/read receipt.
            q["status"] = JsonPrimitive("savedServer")
            queue[i] = JsonObject(q); s["outbox"] = JsonArray(queue); save(b, s, check)
        }
    }
    private fun messages(s: Map<String, JsonElement>, task: String, channel: String): List<ChannelMessage> {
        val inbox = array(obj(groups(s), MessageContext.group(task, channel)), "inbox")
        val own = array(s, "outbox").filter { field(it.jsonObject, "taskId") == task && field(it.jsonObject, "channel") == channel }
        val records = (own + inbox).map { it.jsonObject }.distinctBy { field(it, "messageId") }
        val senderOf = records.associate { field(it, "messageId")!! to (field(it, "sender") ?: "self") }
        val edits = mutableMapOf<String, String>(); val deleted = mutableSetOf<String>(); val pins = mutableMapOf<String, Boolean>(); val reads = mutableMapOf<String, MutableSet<String>>()
        for (record in records) {
            val p = record.getValue("payload").jsonObject; val type = field(p, "type"); val target = field(p, "targetMessageId") ?: continue
            val actor = field(record, "sender") ?: "self"; val author = senderOf[target] ?: continue
            when (type) {
                // Authorisation mirrors Web: only the author edits; author deletes (owner moderation is enforced on Web and shown there).
                "chat.edit" -> if (actor == author && target !in deleted) field(p, "text")?.let { edits[target] = it }
                "chat.delete" -> if (actor == author) deleted.add(target)
                "chat.pin" -> pins[target] = p["pinned"]?.jsonPrimitive?.booleanOrNull == true
                "chat.read" -> if (actor != author) reads.getOrPut(target) { mutableSetOf() }.add(actor)
            }
        }
        return records.filter { field(it.getValue("payload").jsonObject, "type") !in ConversationEvents }.map {
            val p = it.getValue("payload").jsonObject; val id = field(it, "messageId")!!
            val storedStatus = field(it, "status")!!
            val status = when (storedStatus) { "received" -> "receivedLocal"; else -> storedStatus }
            val base = field(p, "text") ?: listOfNotNull(field(p, "title"), field(p, "description"), p["attachment"]?.jsonObject?.let { a -> field(a, "name") }).joinToString("\n")
            ChannelMessage(id, field(p, "type") ?: "unknown", if (id in deleted) "" else edits[id] ?: base, field(it, "sender") ?: "You", status, field(p, "replyTo"), p["attachment"] != null,
                edited = id in edits && id !in deleted, deleted = id in deleted, pinned = pins[id] == true && id !in deleted, readBy = reads[id]?.size ?: 0,
                senderUser = field(it, "senderUser"), at = field(it, "at") ?: field(it, "createdAt"), mentions = p["mentions"]?.jsonArray?.map { m -> m.jsonPrimitive.content } ?: emptyList())
        }
    }
    suspend fun cachedMessages(task: String, channel: String): List<ChannelMessage> = work { _, s, _ -> requireReady(s); messages(s, task, channel) }
    suspend fun pendingPacket(task: String, channel: String): Long? = work { _, s, _ ->
        obj(groups(s), MessageContext.group(task, channel))["pendingInbox"]?.jsonObject?.get("sequence")?.jsonPrimitive?.long
    }
    suspend fun quarantinePacket(task: String, channel: String, sequence: Long) = work { b, s, check ->
        requireReady(s)
        val gid = MessageContext.group(task, channel); val all = groups(s); val g = all.getValue(gid).jsonObject.toMutableMap()
        val pending = g["pendingInbox"]?.jsonObject ?: error("No durable failed packet to quarantine.")
        require(pending["sequence"]!!.jsonPrimitive.long == sequence && sequence == g["cursor"]!!.jsonPrimitive.long + 1)
        require(array(g, "quarantined").size < 1000)
        g["quarantined"] = JsonArray(array(g, "quarantined") + pending)
        // Explicit local cursor advance only. The native group blob is untouched; ciphertext is retained.
        g["cursor"] = JsonPrimitive(sequence); g.remove("pendingInbox")
        all[gid] = JsonObject(g); s["groups"] = JsonObject(all); save(b, s, check)
    }
    suspend fun clearReadHistory(task: String, channel: String) = work { b, s, check ->
        requireReady(s)
        val gid = MessageContext.group(task, channel); val all = groups(s); val g = all.getValue(gid).jsonObject.toMutableMap()
        val cursor = g["cursor"]!!.jsonPrimitive.long
        g["inbox"] = JsonArray(emptyList())
        s["outbox"] = JsonArray(array(s, "outbox").filterNot { q ->
            field(q.jsonObject, "taskId") == task && field(q.jsonObject, "channel") == channel && field(q.jsonObject, "status") in setOf("savedServer", "delivered") &&
                q.jsonObject["sequence"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.long?.let { it <= cursor } == true
        })
        all[gid] = JsonObject(g); s["groups"] = JsonObject(all); save(b, s, check)
    }
    suspend fun queueTransition(task: TaskItem, phase: Int, reason: String): String = work { b, s, check ->
        requireReady(s); MessageContext.group(task.id, "WORK"); require(phase in 0..5 && reason.toByteArray().size <= 16000)
        require(b.actor.role == "employee" || b.actor.can("task.transition"))
        val id = UUID.randomUUID().toString()
        val payload = buildJsonObject { put("type", "task.decision"); put("taskId", task.id); put("channel", "WORK"); put("messageId", id)
            put("phase", phase); put("reason", reason); put("expectedRevision", task.revision); put("text", reason) }
        PayloadRules.validate(payload, task.id, "WORK", id)
        val queue = array(s, "outbox").toMutableList()
        queue.add(buildJsonObject { put("taskId", task.id); put("channel", "WORK"); put("messageId", id); put("payload", payload); put("operation", "task.transition"); put("status", "queued") })
        s["outbox"] = JsonArray(queue); save(b, s, check); id
    }

    suspend fun queueObstacle(task: String, text: String, severity: Int, followUp: String?, row: ObstacleView? = null): String = work { b, s, check ->
        require(sharedObstaclePayloads) { "The current Web schema does not accept WORK obstacle payload types; do not fork the encrypted protocol." }
        requireReady(s); MessageContext.group(task, "WORK"); require(text.isNotBlank() && text.toByteArray().size <= (if (row == null) 64000 else 16000) && severity in 1..4)
        if (!followUp.isNullOrBlank()) require(Instant.parse(followUp).isAfter(Instant.now())) { "Follow-up must be in the future." }
        if (row != null) require(row.canResolve) { "Creator/responsible or authorized task-edit manager resolution is required." }
        val message = UUID.randomUUID().toString(); val obstacle = row?.id ?: message
        val payload = buildJsonObject { put("type", if (row == null) "obstacle.details" else "obstacle.resolution"); put("taskId", task); put("channel", "WORK"); put("messageId", message)
            put("obstacleId", obstacle); put("text", text)
            if (row == null) { put("description", text); put("severity", severity); put("followUpAt", followUp?.takeIf { it.isNotBlank() }?.let(::JsonPrimitive) ?: JsonNull); put("responsibleId", b.actor.userId) }
            else { put("resolution", text); put("expectedRevision", row.revision) } }
        PayloadRules.validate(payload, task, "WORK", message)
        val queue = array(s, "outbox").toMutableList(); require(queue.count { field(it.jsonObject, "status") !in setOf("delivered", "blocked") } < 500)
        queue.add(buildJsonObject { put("taskId", task); put("channel", "WORK"); put("messageId", message); put("payload", payload); put("status", "queued")
            put("operation", if (row == null) "obstacle.create" else "obstacle.resolve") })
        s["outbox"] = JsonArray(queue); save(b, s, check); message
    }
    private suspend fun finishObstacle(api: TaskApi, token: String, task: String, q: Map<String, JsonElement>): Boolean {
        val payload = q.getValue("payload").jsonObject
        return try {
            if (field(q, "operation") == "obstacle.create") {
                api.postObject("/tasks/$task/obstacles", token, buildJsonObject { put("id", payload.getValue("obstacleId")); put("encryptedDescription", q.getValue("ciphertext")); put("severity", payload.getValue("severity")); put("followUpAt", payload["followUpAt"] ?: JsonNull) })
            } else {
                val rows = api.getObject("/tasks/$task/obstacles", token)["items"]!!.jsonArray
                val row = rows.firstOrNull { field(it.jsonObject, "id") == field(payload, "obstacleId") }?.jsonObject ?: return false
                val expected = payload["expectedRevision"]!!.jsonPrimitive.long
                if (row["resolved"]!!.jsonPrimitive.boolean) return field(row, "encryptedResolution") == field(q, "ciphertext") && row["revision"]!!.jsonPrimitive.long == expected + 1
                if (row["revision"]!!.jsonPrimitive.long != expected) return false
                api.postObject("/tasks/$task/obstacles/${field(payload, "obstacleId")}/resolve", token, buildJsonObject { put("encryptedResolution", q.getValue("ciphertext")); put("expectedRevision", expected) })
            }
            true
        } catch (error: ApiException) {
            if (error.status in setOf(400, 403, 409)) false else throw error
        }
    }
    suspend fun obstacles(token: String, task: String): List<ObstacleView> = work { b, s, check ->
        requireReady(s)
        check(); val rows = TaskApi(b.server, tokenProvider).getObject("/tasks/$task/obstacles", token)["items"]!!.jsonArray
        val records = (array(obj(groups(s), MessageContext.group(task, "WORK")), "inbox") + array(s, "outbox")).map { it.jsonObject }
        val result = rows.map { item ->
            val row = item.jsonObject
            fun text(column: String): String? = records.firstOrNull { field(it, "ciphertext") == field(row, column) && field(it.getValue("payload").jsonObject, "obstacleId") == field(row, "id") &&
                field(it, "messageId") == field(row, if (column == "encryptedDescription") "messageId" else "resolutionMessageId") }
                ?.get("payload")?.jsonObject?.let { field(it, if (column == "encryptedDescription") "description" else "resolution") }
            ObstacleView(field(row, "id")!!, row["severity"]!!.jsonPrimitive.int, row["revision"]!!.jsonPrimitive.long, row["resolved"]!!.jsonPrimitive.boolean,
                text("encryptedDescription"), field(row, "encryptedResolution")?.let { text("encryptedResolution") },
                field(row, "createdBy") == b.actor.userId || field(row, "responsibleId") == b.actor.userId || (b.actor.role in setOf("principal", "manager") && b.actor.can("task.edit")))
        }
        s["obstacleMetadata:$task"] = rows; save(b, s, check); result
    }

    suspend fun queueExpense(task: String, amount: String, currency: String, description: String): String = work { b, s, check ->
        requireReady(s); MessageContext.group(task, "FINANCE"); require(description.isNotBlank() && description.toByteArray().size <= 1024)
        val id = UUID.randomUUID().toString()
        val payload = buildJsonObject {
            put("type", "expense.details"); put("taskId", task); put("channel", "FINANCE"); put("messageId", id); put("expenseId", id)
            put("amount", FinanceRules.amount(amount)); put("currency", FinanceRules.currency(currency)); put("description", description)
            put("beneficiary", description)
            put("text", "${FinanceRules.amount(amount)} ${FinanceRules.currency(currency)}\n$description")
        }
        val queue = array(s, "outbox").toMutableList(); require(queue.count { field(it.jsonObject, "status") != "delivered" } < 500)
        queue.add(buildJsonObject { put("taskId", task); put("channel", "FINANCE"); put("messageId", id); put("payload", payload); put("status", "queued"); put("operation", "expense.create") })
        s["outbox"] = JsonArray(queue); save(b, s, check); id
    }
    suspend fun queueExpenseDecision(task: String, row: ExpenseView, state: String, reason: String): String = work { b, s, check ->
        requireReady(s); MessageContext.group(task, "FINANCE"); FinanceRules.decision(row, b.actor.userId, state)
        require(reason.isNotBlank() && reason.length <= 16000) { "Every financial decision requires encrypted proof/reason." }
        val id = UUID.randomUUID().toString()
        val payload = buildJsonObject { put("type", "expense.decision"); put("taskId", task); put("channel", "FINANCE"); put("messageId", id)
            put("expenseId", row.id); put("state", state); put("expectedRevision", row.revision); put("reason", reason); put("text", "$state\n$reason") }
        val queue = array(s, "outbox").toMutableList()
        queue.add(buildJsonObject { put("taskId", task); put("channel", "FINANCE"); put("messageId", id); put("payload", payload); put("status", "queued"); put("operation", "expense.state") })
        s["outbox"] = JsonArray(queue); save(b, s, check); id
    }
    suspend fun expenses(token: String, task: String): List<ExpenseView> = work { b, s, check ->
        sync(b, s, token, task, "FINANCE", check)
        check(); val rows = TaskApi(b.server, tokenProvider).getObject("/tasks/$task/expenses", token)["items"]!!.jsonArray
        val records = (array(obj(groups(s), MessageContext.group(task, "FINANCE")), "inbox") + array(s, "outbox")).map { it.jsonObject }
        check(); val members = TaskApi(b.server, tokenProvider).getObject("/tasks/$task/members", token)["items"]!!.jsonArray
        check(); val owner = field(TaskApi(b.server, tokenProvider).getObject("/tasks/$task", token), "ownerId")
        val access = members.firstOrNull { field(it.jsonObject, "personId") == b.actor.userId }?.jsonObject?.let { field(it, "moneyAccess") }
        val mayApprove = b.actor.role in setOf("principal", "manager") && (owner == b.actor.userId || access == "approve")
        val result = rows.map { item ->
            val row = item.jsonObject
            val payload = records.find { record ->
                val p = record["payload"]?.jsonObject
                val sender = field(record, "senderUser") ?: if (field(record, "sender") == null) b.actor.userId else null
                p != null && field(record, "ciphertext") == field(row, "encryptedDetails") && sender == field(row, "submittedBy") &&
                    field(p, "type") == "expense.details" && field(p, "taskId") == task && field(p, "expenseId") == field(row, "id")
            }?.get("payload")?.jsonObject
            val amount = payload?.let { field(it, "amount") }?.let { FinanceRules.amount(it, allowZero = true) }
            val currency = payload?.let { field(it, "currency") }?.let(FinanceRules::currency)
            ExpenseView(field(row, "id")!!, field(row, "state")!!, row["revision"]!!.jsonPrimitive.long, field(row, "submittedBy")!!,
                amount, currency, payload?.let { field(it, "beneficiary") }, mayApprove)
        }
        s["expenseMetadata:$task"] = rows; save(b, s, check); result
    }
    suspend fun queueFile(task: String, channel: String, uri: android.net.Uri, description: String, expenseId: String? = null): String {
        val storage = files ?: error("Private file store unavailable.")
        val (name, plain) = storage.read(uri)
        return queueBytes(task, channel, name, plain, description, expenseId)
    }
    /** Seals in-memory content (file import or a recorded voice note) and queues it in the durable outbox. [plain] is wiped. */
    suspend fun queueBytes(task: String, channel: String, name: String, plain: ByteArray, description: String, expenseId: String? = null): String = work { b, s, check ->
        requireReady(s); MessageContext.group(task, channel); require(channel in setOf("CHAT", "FINANCE")) { "WORK file payloads are not in the shared peer schema." }; require(description.length <= 16000)
        require(name.isNotBlank() && name.toByteArray().size <= 512)
        if (expenseId != null) { UUID.fromString(expenseId); require(channel == "FINANCE") }
        val storage = files ?: error("Private file store unavailable.")
        val fileId = UUID.randomUUID().toString(); val messageId = UUID.randomUUID().toString()
        try {
            val mime = storage.mime(plain)
            require(mime in setOf("image/png", "image/jpeg", "application/pdf", "audio/wav", "audio/ogg", "audio/mpeg")) { "This format is not supported by the shared peer schema." }
            if (mime == "application/pdf") storage.preview(b.scope, fileId, plain, mime).delete()
            val encrypted = NativeAttachments.seal(plain, MessageContext.fileAad(task, channel, fileId))
            try {
                withContext(Dispatchers.IO) { storage.writeSealed(b.scope, fileId, encrypted.envelope) }
                val metadata = buildJsonObject { put("id", fileId); put("name", name); put("mime", mime); put("size", plain.size); put("description", description)
                    put("key", encrypted.key.b64()); put("sha256", MessageDigest.getInstance("SHA-256").digest(plain).b64()); if (expenseId != null) put("expenseId", expenseId) }
                val payload = buildJsonObject { put("type", if (channel == "FINANCE") "expense.invoice" else "chat.message"); put("taskId", task); put("channel", channel); put("messageId", messageId); put("attachment", metadata); put("text", "$name\n$description")
                    if (channel == "CHAT") put("replyTo", JsonNull) else put("expenseId", expenseId ?: error("FINANCE files require an existing expense link.")) }
                PayloadRules.validate(payload, task, channel, messageId)
                val queue = array(s, "outbox").toMutableList(); require(queue.count { field(it.jsonObject, "status") != "delivered" } < 500)
                queue.add(buildJsonObject { put("taskId", task); put("channel", channel); put("messageId", messageId); put("payload", payload); put("fileId", fileId)
                    put("fileUploaded", false); put("status", "queued"); put("sealedHash", MessageDigest.getInstance("SHA-256").digest(encrypted.envelope).joinToString("") { "%02X".format(it) }) })
                s["outbox"] = JsonArray(queue); save(b, s, check); messageId
            } finally { encrypted.key.fill(0) }
        } finally { plain.fill(0) }
    }
    suspend fun openFile(token: String, task: String, channel: String, messageId: String): Pair<java.io.File, String> = work { b, s, check ->
        requireReady(s); MessageContext.group(task, channel)
        val records = array(obj(groups(s), MessageContext.group(task, channel)), "inbox") + array(s, "outbox")
        val payload = records.map { it.jsonObject }.firstOrNull { field(it, "messageId") == messageId }?.get("payload")?.jsonObject ?: error("Verified encrypted attachment metadata is unavailable.")
        MessageContext.validatePayload(payload, task, channel, messageId)
        val metadata = payload.getValue("attachment").jsonObject; val id = field(metadata, "id")!!; UUID.fromString(id)
        check(); val sealed = TaskApi(b.server, tokenProvider).downloadFile("/tasks/$task/channels/$channel/attachments/$id", token)
        val key = bytes(field(metadata, "key")!!)
        val plain = try { NativeAttachments.open(key, sealed, MessageContext.fileAad(task, channel, id)) } finally { key.fill(0) }
        try {
            require(plain.size.toLong() == metadata["size"]!!.jsonPrimitive.long)
            field(metadata, "sha256")?.let { hash -> require(MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(plain), bytes(hash))) }
            check(); val file = withContext(Dispatchers.IO) { files!!.preview(b.scope, id, plain, field(metadata, "mime")!!) }
            try { check(); file to field(metadata, "mime")!! } catch (error: Exception) { file.delete(); throw error }
        } finally { plain.fill(0) }
    }
    suspend fun financeWritePermission(token: String, task: String): Boolean = work { b, s, check ->
        requireReady(s)
        val api = TaskApi(b.server, tokenProvider)
        check(); val owner = field(api.getObject("/tasks/$task", token), "ownerId")
        check(); val members = api.getObject("/tasks/$task/members", token)["items"]!!.jsonArray
        owner == b.actor.userId || members.any { field(it.jsonObject, "personId") == b.actor.userId && field(it.jsonObject, "moneyAccess") == "write" }
    }
}
