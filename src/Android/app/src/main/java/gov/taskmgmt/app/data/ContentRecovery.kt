package gov.taskmgmt.app.data

import android.content.Context
import android.util.AtomicFile
import gov.taskmgmt.app.core.crypto.*
import kotlinx.serialization.json.*
import java.io.File
import java.security.MessageDigest
import java.util.UUID

/** Ciphertext-only owner archive. Recovery keys are caller-held, never stored by this class.
 * Archive identity/groups are evidence of OLD state, never installed as a current MLS writer. */
class ContentRecovery(private val context: Context) {
    companion object {
        const val FORMAT = "gov.taskmgmt.content-recovery"
        const val VERSION = 1
        const val MAX_PLAIN = 6 * 1024 * 1024
        const val MAX_ARCHIVE = 9 * 1024 * 1024
        fun organization(root: String) = MessageDigest.getInstance("SHA-256").digest(android.util.Base64.decode(root, android.util.Base64.NO_WRAP)).joinToString("") { "%02x".format(it) }
        fun aad(org: String, user: String, id: String) = JsonArray(listOf(JsonPrimitive(FORMAT), JsonPrimitive(VERSION), JsonPrimitive(org), JsonPrimitive(user), JsonPrimitive(id))).toString().toByteArray()
        fun historyAad(org: String, user: String, device: String, id: String) = JsonArray(listOf(JsonPrimitive("$FORMAT.history"), JsonPrimitive(VERSION), JsonPrimitive(org), JsonPrimitive(user), JsonPrimitive(device), JsonPrimitive(id))).toString().toByteArray()
    }
    private val directory = File(context.noBackupFilesDir, "content-recovery").apply { mkdirs() }
    fun file(id: String): File { require(UUID.fromString(id).toString() == id); return File(directory, "$id.tmcr") }
    fun read(id: String): ByteArray { val f = file(id); require(f.length() in 1..MAX_ARCHIVE.toLong()); return f.readBytes() }
    /** Explicit ciphertext-only document import. May stage while locked; no keys/session/decryption.
     * Owner/user/root/integrity authorization is mandatory later in open/import. */
    fun stageCiphertext(uri: android.net.Uri): String {
        require(uri.scheme == "content")
        val data = context.contentResolver.openInputStream(uri)?.use { input -> java.io.ByteArrayOutputStream().use { output ->
            val buffer = ByteArray(65536)
            while (true) { val count = input.read(buffer); if (count < 0) break; require(output.size() + count <= MAX_ARCHIVE); output.write(buffer, 0, count) }
            output.toByteArray()
        } } ?: error("Cannot read selected ciphertext archive.")
        try {
            val envelope = Json.parseToJsonElement(data.toString(Charsets.UTF_8)).jsonObject
            require(envelope.keys == setOf("format", "version", "archiveId", "organizationId", "userId", "ciphertext"))
            require(envelope.string("format") == FORMAT && envelope["version"]!!.jsonPrimitive.int == VERSION && envelope.string("ciphertext").isNotEmpty())
            val decoded = java.util.Base64.getDecoder().decode(envelope.string("ciphertext"))
            try { require(decoded.size in 28..MAX_PLAIN + 32 && decoded.b64() == envelope.string("ciphertext")) } finally { decoded.fill(0) }
            val id = envelope.string("archiveId"); val target = file(id)
            if (target.exists()) require(MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(read(id)), MessageDigest.getInstance("SHA-256").digest(data))) { "A different archive with this ID already exists; refusing overwrite." }
            else write(id, data)
            return id
        } finally { data.fill(0) }
    }
    fun write(id: String, cipher: ByteArray): File {
        require(cipher.size in 1..MAX_ARCHIVE)
        val atomic = AtomicFile(file(id)); val output = atomic.startWrite()
        try { output.write(cipher); atomic.finishWrite(output) } catch (error: Exception) { atomic.failWrite(output); throw error }
        return file(id)
    }
    fun seal(user: String, root: String, sourceDevice: String, state: JsonObject, files: JsonArray, recoveryKey: ByteArray): Pair<String, ByteArray> {
        require(recoveryKey.size == 32 && state.string("pinned") == root && state["certified"]?.jsonPrimitive?.boolean == true)
        val stateKey = state.bytes("stateKey")
        try { require(stateKey.size == 32 && state["identity"] != null) } finally { stateKey.fill(0) }
        val id = UUID.randomUUID().toString(); val org = organization(root)
        val plain = buildJsonObject {
            put("format", FORMAT); put("version", VERSION); put("archiveId", id); put("organizationId", org); put("userId", user)
            put("publicRoot", root); put("sourceDevice", sourceDevice); put("createdAt", java.time.Instant.now().toString())
            put("oldState", state); put("files", files); put("authoritySecret", JsonNull)
        }.toString().toByteArray()
        try {
            require(plain.size <= MAX_PLAIN) { "Archive exceeds 6 MiB; select a smaller private history. No unencrypted fallback." }
            val cipher = CryptoCore.binary("local.seal", plain, aad(org, user, id), recoveryKey).data
            try { return id to buildJsonObject { put("format", FORMAT); put("version", VERSION); put("archiveId", id); put("organizationId", org); put("userId", user); put("ciphertext", cipher.b64()) }.toString().toByteArray().also { require(it.size <= MAX_ARCHIVE) } }
            finally { cipher.fill(0) }
        } finally { plain.fill(0) }
    }
    /** Returns only immutable historical content. The old secret key/identity/groups die with parsing. */
    fun open(cipher: ByteArray, user: String, root: String, newDevice: String, recoveryKey: ByteArray): JsonObject {
        require(cipher.size in 1..MAX_ARCHIVE && recoveryKey.size == 32)
        val envelope = Json.parseToJsonElement(cipher.toString(Charsets.UTF_8)).jsonObject
        require(envelope.keys == setOf("format", "version", "archiveId", "organizationId", "userId", "ciphertext"))
        require(envelope.string("format") == FORMAT && envelope["version"]!!.jsonPrimitive.int == VERSION)
        val id = envelope.string("archiveId"); require(UUID.fromString(id).toString() == id)
        val org = organization(root)
        require(envelope.string("userId") == user && envelope.string("organizationId") == org) { "Recovery owner/organization mismatch." }
        val encrypted = envelope.bytes("ciphertext")
        val plain = try { require(encrypted.size <= MAX_PLAIN + 32); CryptoCore.binary("local.open", encrypted, aad(org, user, id), recoveryKey).data } finally { encrypted.fill(0) }
        try {
            require(plain.size <= MAX_PLAIN)
            val bundle = Json.parseToJsonElement(plain.toString(Charsets.UTF_8)).jsonObject
            require(bundle.string("format") == FORMAT && bundle["version"]!!.jsonPrimitive.int == VERSION && bundle.string("archiveId") == id && bundle.string("userId") == user && bundle.string("organizationId") == org && bundle.string("publicRoot") == root)
            require(bundle.string("sourceDevice") != newDevice) { "Use a NEW approved same-user device, not a writer rollback." }
            // No approved authority-custody policy/Android authority store exists. Fail closed even for principal.
            require(bundle["authoritySecret"] == JsonNull) { "Primary authority restoration requires a separate approved principal/public-root policy; unsupported here." }
            val old = bundle.getValue("oldState").jsonObject
            require(old.string("pinned") == root && old["certified"]?.jsonPrimitive?.boolean == true)
            val oldKey = old.bytes("stateKey")
            try { require(oldKey.size == 32); require(old.bytes("identity").isNotEmpty()) } finally { oldKey.fill(0) }
            val records = mutableListOf<JsonElement>()
            fun add(row: JsonObject, task: String, channel: String) {
                val payload = row.getValue("payload").jsonObject
                val message = payload.string("messageId")
                PayloadRules.validate(payload, task, channel, message)
                if (payload.string("type") != "message.receipt") records.add(buildJsonObject { put("taskId", task); put("channel", channel); put("messageId", message); put("payload", payload); put("historicalOnly", true) })
            }
            old["groups"]?.jsonObject?.forEach { (gid, value) ->
                val parts = gid.split(':'); require(parts.size == 2); MessageContext.group(parts[0], parts[1])
                value.jsonObject["inbox"]?.jsonArray?.forEach { row -> if (row.jsonObject["status"]?.jsonPrimitive?.content in setOf("received", "receivedLocal")) add(row.jsonObject, parts[0], parts[1]) }
            }
            old["outbox"]?.jsonArray?.forEach { row -> val r = row.jsonObject
                if (r["status"]?.jsonPrimitive?.content in setOf("savedServer", "delivered")) add(r, r.string("taskId"), r.string("channel"))
            }
            require(records.size <= 5000)
            val archivedFiles = bundle.getValue("files").jsonArray
            require(archivedFiles.size <= 100)
            archivedFiles.forEach { entry ->
                val f = entry.jsonObject; val task = f.string("taskId"); val channel = f.string("channel"); val fileId = f.string("id")
                val attachment = records.asSequence().map { it.jsonObject }.filter { it.string("taskId") == task && it.string("channel") == channel }.mapNotNull { it["payload"]?.jsonObject?.get("attachment")?.jsonObject }.firstOrNull { it.string("id") == fileId } ?: error("Archive file has no authorized historical key pointer.")
                val key = attachment.bytes("key"); val data = f.bytes("ciphertext")
                try { val opened = NativeAttachments.open(key, data, MessageContext.fileAad(task, channel, fileId)); try { require(opened.size.toLong() == attachment["size"]!!.jsonPrimitive.long); attachment["sha256"]?.let { val hash = attachment.bytes("sha256"); try { require(MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(opened), hash)) } finally { hash.fill(0) } } } finally { opened.fill(0) } }
                finally { key.fill(0); data.fill(0) }
            }
            return buildJsonObject { put("archiveId", id); put("organizationId", org); put("userId", user); put("sourceDevice", bundle.getValue("sourceDevice")); put("messages", JsonArray(records.distinctBy { val r = it.jsonObject; "${r.string("taskId")}:${r.string("channel")}:${r.string("messageId")}" })); put("files", archivedFiles)
                put("financeMetadata", JsonObject(old.filterKeys { it.startsWith("expenseMetadata:") })); put("tasks", old["tasks"] ?: JsonArray(emptyList())); put("historicalOnly", true) }
        } finally { plain.fill(0) }
    }
}
