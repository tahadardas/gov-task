package gov.taskmgmt.app

import android.content.*
import android.os.Bundle
import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.core.crypto.*
import gov.taskmgmt.app.data.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Real separate APK/Keystore installation; fixture key is an in-memory instrumentation argument.
 * No plaintext bundle/key exported, no account/device identity cloning. */
class ContentApiJourneyTest {
    private val instrument get() = InstrumentationRegistry.getInstrumentation()
    private val context get() = instrument.targetContext
    private val dir get() = File(context.filesDir, "live-api").apply { mkdirs() }
    private fun input() = Json.parseToJsonElement(File(dir, "in.json").readText()).jsonObject
    private fun key() = android.util.Base64.decode(InstrumentationRegistry.getArguments().getString("recoveryKey")!!, android.util.Base64.NO_WRAP)
    private fun stage(name: String, data: JsonObject = JsonObject(emptyMap())) { File(dir, "out.json").writeText(data.toString()); instrument.sendStatus(0, Bundle().apply { putString("stream", "CONTENT_STAGE_$name\n") }) }
    private fun wait(name: String, action: () -> Unit) {
        val latch = CountDownLatch(1); val receiver = object : BroadcastReceiver() { override fun onReceive(c: Context?, i: Intent?) { latch.countDown() } }
        context.registerReceiver(receiver, IntentFilter("gov.taskmgmt.content.${input().string("nonce")}.$name"), Context.RECEIVER_EXPORTED)
        try { action(); assertTrue(latch.await(180, TimeUnit.SECONDS)) } finally { context.unregisterReceiver(receiver) }
    }
    private fun hash(data: ByteArray) = MessageDigest.getInstance("SHA-256").digest(data).b64()
    private fun hashes(history: JsonObject): JsonObject = buildJsonObject {
        val messages = history.getValue("messages").jsonArray
        put("chatHash", hash(JsonArray(messages.filter { it.jsonObject.string("channel") == "CHAT" }).toString().toByteArray()))
        put("financeHash", hash(JsonArray(messages.filter { it.jsonObject.string("channel") == "FINANCE" }).toString().toByteArray()))
        put("financeCacheHash", hash(history.getValue("financeMetadata").toString().toByteArray()))
        assertTrue(messages.any { it.jsonObject.string("channel") == "CHAT" }); assertTrue(messages.any { it.jsonObject.string("channel") == "FINANCE" })
        assertTrue(messages.any { it.jsonObject["payload"]!!.jsonObject["text"]?.jsonPrimitive?.content == "Actual Android chat before invite" })
        assertTrue(messages.any { it.jsonObject["payload"]!!.jsonObject["text"]?.jsonPrimitive?.content == "Actual WASM peer reply" })
        assertTrue(messages.any { it.jsonObject["payload"]!!.jsonObject["type"]?.jsonPrimitive?.content == "expense.details" })
        assertTrue(history.getValue("financeMetadata").jsonObject.isNotEmpty())
    }
    @Test fun publicDevice() { stage("DEVICE", buildJsonObject { put("deviceId", SessionStore(context).deviceId); put("publicKey", DeviceSigningKey().publicKeySpki()) }) }
    @Test fun actualBackupThenSyntheticLocalLossAndRevokedOldEpoch() = runBlocking {
        val store = SessionStore(context); val repository = TaskRepository(store); assertTrue(repository.restore()); val actor = repository.me()
        val recoveryKey = key(); val vault = EncryptedVault(context); val scope = vault.scope(store.server, actor.userId, actor.deviceId)
        try {
            val old = vault.load(scope)!!; val root = old.string("pinned"); val oldSession = store.load()!!
            val id = repository.createContentArchive(recoveryKey, true); val archive = ContentRecovery(context); val cipher = archive.read(id)
            val history = archive.open(cipher, actor.userId, root, UUID.randomUUID().toString(), recoveryKey)
            val expected = hashes(history).toMutableMap(); assertTrue(history.getValue("files").jsonArray.isNotEmpty())
            val f = history.getValue("files").jsonArray.first().jsonObject
            val record = history.getValue("messages").jsonArray.first { it.jsonObject.getValue("payload").jsonObject["attachment"]?.jsonObject?.get("id")?.jsonPrimitive?.content == f.string("id") }.jsonObject
            val fileKey = record.getValue("payload").jsonObject.getValue("attachment").jsonObject.bytes("key")
            val plaintext = try { NativeAttachments.open(fileKey, f.bytes("ciphertext"), MessageContext.fileAad(f.string("taskId"), f.string("channel"), f.string("id"))) } finally { fileKey.fill(0) }
            try { expected["fileHash"] = JsonPrimitive(hash(plaintext)) } finally { plaintext.fill(0) }
            expected["fileMessage"] = record.getValue("messageId"); expected["archiveId"] = JsonPrimitive(id)
            // Synthetic loss AFTER valid backup: erase only this test scope, not other users' state/keys.
            assertEquals(1, vault.writableDatabase.delete("vault", "scope=?", arrayOf(scope)))
            history.getValue("files").jsonArray.forEach { PrivateFiles(context).sealed(scope, it.jsonObject.string("id")).delete() }
            store.clear(); repository.forgetMemory(); assertNull(vault.load(scope)); assertFalse(store.hasSession())
            wait("OLD_REVOKED") { stage("BACKUP", JsonObject(expected)) }
            val denied = assertThrows(gov.taskmgmt.app.network.ApiException::class.java) { runBlocking { gov.taskmgmt.app.network.TaskApi(oldSession.server).me(oldSession.token) } }; assertEquals(401, denied.status)
            val facts = input(); val oldKey = old.bytes("stateKey")
            try {
                val revoked = CryptoCore.call("identity.revocations", "key" to oldKey, "identity" to old.bytes("identity"), "signed" to facts.bytes("signedRevocations"))
                val group = old.getValue("groups").jsonObject.getValue("${facts.string("task")}:CHAT").jsonObject.bytes("blob")
                assertThrows(CryptoException::class.java) { CryptoCore.call("group.encrypt", "key" to oldKey, "identity" to revoked.bytes("identity"), "group_id" to "${facts.string("task")}:CHAT", "group" to group, "plaintext" to "Revoked writer must be blocked".toByteArray(), "aad" to MessageContext.aad(facts.string("task"), "CHAT", UUID.randomUUID().toString())) }
                val removed = CryptoCore.call("group.process", "key" to oldKey, "identity" to revoked.bytes("identity"), "group_id" to "${facts.string("task")}:CHAT", "group" to group, "message" to facts.bytes("removeCommit"))
                assertTrue(removed["self_removed"]!!.jsonPrimitive.boolean)
                assertThrows(CryptoException::class.java) { CryptoCore.call("group.process", "key" to oldKey, "identity" to revoked.bytes("identity"), "group_id" to "${facts.string("task")}:CHAT", "group" to removed.bytes("group"), "message" to facts.bytes("newEpochMessage")) }
            } finally { oldKey.fill(0) }
            cipher.fill(0); stage("OLD_LOST", buildJsonObject { put("oldScopeGone", true); put("oldRevokedCannotDecryptNewEpoch", true) })
        } finally { recoveryKey.fill(0); vault.close() }
    }
    @Test fun actualNewApprovedSameUserContentImport() = runBlocking {
        val f = input(); val store = SessionStore(context); val repository = TaskRepository(store)
        repository.login(f.string("server"), f.string("userName"), f.string("password"), f.string("totpCode"))
        val actor = repository.me(); assertEquals(f.string("sameUser"), actor.userId); assertNotEquals(f.string("oldDevice"), actor.deviceId)
        assertFalse(repository.enrollment().ready); repository.pinAuthority(f.string("authorityFingerprint"))
        wait("CERTIFIED") { stage("CERT") }; assertTrue(repository.enrollment().ready)
        val vault = EncryptedVault(context); val scope = vault.scope(store.server, actor.userId, actor.deviceId); val fresh = vault.load(scope)!!
        val archive = ContentRecovery(context); val id = f.string("archiveId"); val cipher = archive.read(id); val recoveryKey = key()
        try {
            val selected = File(dir, "selected-cipher.tmcr").apply { writeBytes(cipher) }
            val selectedUri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.fixtures", selected)
            assertEquals(id, repository.stageContentArchive(selectedUri)) // Explicit ciphertext picker path, no key/session fallback.
            assertThrows(CryptoException::class.java) { archive.open(cipher, actor.userId, fresh.string("pinned"), actor.deviceId, ByteArray(32)) }
            assertThrows(Exception::class.java) { archive.open(cipher, UUID.randomUUID().toString(), fresh.string("pinned"), actor.deviceId, recoveryKey) }
            assertThrows(Exception::class.java) { archive.open(cipher, actor.userId, ByteArray(32).b64(), actor.deviceId, recoveryKey) }
            val envelope = Json.parseToJsonElement(cipher.toString(Charsets.UTF_8)).jsonObject
            val tampered = envelope.bytes("ciphertext"); tampered[tampered.lastIndex] = (tampered.last().toInt() xor 1).toByte()
            val bad = JsonObject(envelope + ("ciphertext" to JsonPrimitive(tampered.b64()))).toString().toByteArray()
            selected.writeBytes(bad)
            assertThrows(Exception::class.java) { runBlocking { repository.stageContentArchive(selectedUri) } } // Different ciphertext must never overwrite a same-ID archive.
            assertArrayEquals(cipher, archive.read(id))
            selected.writeText("{\"oldState\":\"plaintext bundles are forbidden\"}")
            assertThrows(Exception::class.java) { runBlocking { repository.stageContentArchive(selectedUri) } }; selected.delete()
            assertThrows(CryptoException::class.java) { archive.open(bad, actor.userId, fresh.string("pinned"), actor.deviceId, recoveryKey) }
            assertThrows(Exception::class.java) { archive.open(JsonObject(envelope + ("version" to JsonPrimitive(2))).toString().toByteArray(), actor.userId, fresh.string("pinned"), actor.deviceId, recoveryKey) }
            assertThrows(Exception::class.java) { archive.open(ByteArray(ContentRecovery.MAX_ARCHIVE + 1), actor.userId, fresh.string("pinned"), actor.deviceId, recoveryKey) }
            repository.importContentArchive(id, recoveryKey, true)
            val restored = vault.load(scope)!!
            for (field in listOf("identity", "stateKey", "mlsPublicKey", "credential", "groups", "outbox", "packages")) assertEquals("Never restore old writer $field", fresh[field], restored[field])
            val history = repository.contentHistory(id); val actual = hashes(history)
            for ((name, value) in actual) assertEquals(f[name], value)
            val preview = repository.openHistoricalFile(id, f.string("fileMessage")); try { assertEquals(f.string("fileHash"), hash(preview.first.readBytes())) } finally { preview.first.delete() }
            repository.forgetMemory(); assertTrue(repository.restore()); repository.me(); assertEquals(actual, hashes(repository.contentHistory(id)))
            stage("RECOVERED", buildJsonObject { put("sameUserNewDevice", true); put("oldWriterNotCloned", true); put("chatFinanceFileHashesMatch", true); put("wrongKeyUserAuthorityVersionTamperLimitRejected", true); put("processRestart", true) })
        } finally { recoveryKey.fill(0); cipher.fill(0); vault.close() }
    }
}
