package gov.taskmgmt.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import androidx.core.content.FileProvider
import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.data.*
import gov.taskmgmt.app.network.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** Real Production TLS/API/DB/native path. Private disposable fixture supplied by tools/live-api.mjs.
 * No fake endpoints, stub crypto, TLS override, production keys or visual-UI acceptance claim. */
class LiveApiJourneyTest {
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private val context get() = instrumentation.targetContext
    private val dir get() = File(context.filesDir, "live-api").apply { mkdirs() }
    private fun input() = Json.parseToJsonElement(File(dir, "in.json").readText()).jsonObject
    private fun value(obj: JsonObject, name: String) = obj.getValue(name).jsonPrimitive.content
    private fun emit(stage: String, facts: JsonObject = JsonObject(emptyMap())) {
        File(dir, "out.json").writeText(facts.toString())
        instrumentation.sendStatus(0, Bundle().apply { putString("stream", "LIVE_STAGE_$stage\n") })
    }
    private fun waitFor(stage: String, action: () -> Unit = {}) {
        val latch = CountDownLatch(1)
        val receiver = object : BroadcastReceiver() { override fun onReceive(c: Context?, intent: Intent?) { latch.countDown() } }
        val token = value(input(), "nonce")
        context.registerReceiver(receiver, IntentFilter("gov.taskmgmt.fixture.$token.$stage"), Context.RECEIVER_EXPORTED)
        try { action(); assertTrue("Timed out awaiting real fixture stage $stage", latch.await(180, TimeUnit.SECONDS)) }
        finally { context.unregisterReceiver(receiver) }
    }
    private fun totp(seed: String): String {
        var bits = 0; var number = 0; val bytes = mutableListOf<Byte>()
        seed.forEach { number = (number shl 5) or "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(it); bits += 5
            if (bits >= 8) { bits -= 8; bytes.add((number shr bits).toByte()); number = number and ((1 shl bits) - 1) } }
        val mac = Mac.getInstance("HmacSHA1").apply { init(SecretKeySpec(bytes.toByteArray(), "HmacSHA1")) }
        val hash = mac.doFinal(java.nio.ByteBuffer.allocate(8).putLong(Instant.now().epochSecond / 30).array())
        val offset = hash.last().toInt() and 15
        val n = java.nio.ByteBuffer.wrap(hash, offset, 4).int and 0x7fffffff
        return (n % 1_000_000).toString().padStart(6, '0')
    }
    @Test fun exportDevicePublicProvisioning() {
        val store = SessionStore(context); val key = DeviceSigningKey()
        emit("DEVICE", buildJsonObject { put("deviceId", store.deviceId); put("publicKey", key.publicKeySpki()) })
    }
    @Test fun phase1RealLoginEnrollmentTaskChatFileWorkAndFinance() = runBlocking {
        val f = input(); val server = value(f, "server"); val peer = value(f, "peerUser"); val peerDevice = value(f, "peerDevice")
        val repository = TaskRepository(SessionStore(context))
        repository.login(server, value(f, "userName"), value(f, "password"), value(f, "totpCode")) // Actual independent fixture authenticator, no guest clock override.
        val actor = repository.me(); assertTrue(actor.can("task.create") && actor.can("crypto.manage")); assertEquals(value(f, "deviceId"), actor.deviceId)
        assertFalse(repository.enrollment().ready)
        repository.pinAuthority(value(f, "authorityFingerprint"))
        waitFor("CERT_READY") { emit("CERT_REQUEST") }
        assertTrue(repository.enrollment().ready)
        val task = repository.createTask("Real Android isolated task", "Actual encrypted WORK details", 3, Instant.now().plusSeconds(86400).toString())
        waitFor("TASK_CHECKED") { emit("TASK_CREATED", buildJsonObject { put("task", task.id) }) }
        val own = repository.queueMessage(task.id, "CHAT", "chat.message", "Actual Android chat before invite")
        assertTrue(repository.channel(task.id, "CHAT").any { it.id == own && it.status == "savedServer" })
        repository.assignDevice(task, peer, peerDevice, "WORK"); repository.assignDevice(task, peer, peerDevice, "CHAT")
        waitFor("PEER_SENT") { emit("PEER_JOIN", buildJsonObject { put("task", task.id); put("ownMessage", own) }) }
        assertTrue(repository.channel(task.id, "CHAT").any { it.text == "Actual WASM peer reply" && it.sender == peerDevice })
        val image = android.graphics.Bitmap.createBitmap(16, 16, android.graphics.Bitmap.Config.ARGB_8888)
        val file = File(dir, "test-image.png"); file.outputStream().use { assertTrue(image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)) }; image.recycle()
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fixtures", file)
        val fileMessage = repository.queueFile(task.id, "CHAT", uri, "Actual encrypted PNG")
        repository.channel(task.id, "CHAT")
        waitFor("FILE_VERIFIED") { emit("FILE_READY", buildJsonObject { put("task", task.id); put("fileMessage", fileMessage) }) }
        assertTrue(repository.channel(task.id, "CHAT").any { it.id == fileMessage && it.status == "delivered" })
        val obstacleMessage = repository.queueObstacle(task.id, "Actual encrypted obstacle", 2, null)
        repository.channel(task.id, "WORK")
        val obstacle = repository.obstacles(task.id).first { it.id == obstacleMessage }; assertEquals("Actual encrypted obstacle", obstacle.description)
        repository.queueObstacle(task.id, "Actual encrypted resolution", 2, null, obstacle); repository.channel(task.id, "WORK")
        assertTrue(repository.obstacles(task.id).first { it.id == obstacle.id }.resolved)
        repository.transition(repository.task(task.id), 3, "Actual encrypted review result")
        assertEquals(3, repository.task(task.id).phase)
        waitFor("FINANCE_START") { emit("CORE_DONE", buildJsonObject { put("task", task.id); put("fileMessage", fileMessage); put("obstacle", obstacle.id) }) }
        repository.financeAccess(task.id, peer, peerDevice, "write")
        waitFor("FINANCE_JOINED") { emit("FINANCE_JOIN", buildJsonObject { put("task", task.id) }) }
        val expenseId = repository.queueExpense(task.id, "0.10", "USD", "Actual encrypted beneficiary")
        repository.channel(task.id, "FINANCE")
        var expense = repository.expenses(task.id).first { it.id == expenseId }; assertEquals("0.10", expense.amount)
        repository.queueExpenseDecision(task.id, expense, "submitted", "Actual encrypted submission"); repository.channel(task.id, "FINANCE")
        expense = repository.expenses(task.id).first { it.id == expenseId }; assertEquals("submitted", expense.state)
        assertThrows(Exception::class.java) { runBlocking { repository.queueExpenseDecision(task.id, expense, "approved", "Self approval forbidden") } }
        repository.financeAccess(task.id, peer, peerDevice, "approve")
        waitFor("FINANCE_APPROVED") { emit("FINANCE_APPROVE", buildJsonObject { put("task", task.id); put("expense", expenseId) }) }
        repository.channel(task.id, "FINANCE")
        assertEquals("approved", repository.expenses(task.id).first { it.id == expenseId }.state)
        File(dir, "journey.json").writeText(buildJsonObject { put("task", task.id); put("fileMessage", fileMessage); put("expense", expenseId) }.toString())
        emit("PHASE1_DONE", Json.parseToJsonElement(File(dir, "journey.json").readText()).jsonObject)
    }
    @Test fun phase2AfterActualProcessRestartAndSignedRevocationRekey() = runBlocking {
        val f = input(); val j = Json.parseToJsonElement(File(dir, "journey.json").readText()).jsonObject
        val task = value(j, "task"); val store = SessionStore(context); val repository = TaskRepository(store)
        assertTrue(repository.restore()); repository.me()
        assertTrue(repository.cachedChannel(task, "CHAT").any { it.text == "Actual WASM peer reply" })
        val preview = repository.openFile(task, "CHAT", value(j, "fileMessage")); assertTrue(preview.first.exists()); assertEquals("image/png", preview.second)
        repository.channel(task, "CHAT")
        waitFor("REVOKED") { emit("REVOKE_READY", j) }
        repository.rekeyRevoked(task, "CHAT")
        repository.queueMessage(task, "CHAT", "chat.message", "Actual Android message after revocation")
        repository.channel(task, "CHAT")
        val session = store.load()!!; val api = TaskApi(value(f, "server"))
        val commits = api.getObject("/tasks/$task/channels/CHAT/commits?afterEpoch=2&limit=100", session.token)
        val packets = api.getObject("/tasks/$task/packets?channel=CHAT&after=0&limit=100", session.token)
        emit("PHASE2_DONE", buildJsonObject { put("task", task); put("commits", commits); put("packets", packets) })
        repository.forgetMemory(); assertFalse(preview.first.exists())
    }
    @Test fun phase3ActualMfaBackupsRotationAndRefreshInvalidation() = runBlocking {
        val f = input(); val store = SessionStore(context); val repository = TaskRepository(store)
        assertTrue(repository.restore()); repository.me()
        val codes = repository.issueBackupCodes(value(f, "password"), value(f, "mfaCode"))
        assertEquals(10, codes.size); assertEquals(codes, repository.backupCodes())
        val sealed = context.getSharedPreferences("session", 0).getString("ciphertext", null)!!
        assertFalse(sealed.contains(codes[0]))
        repository.login(value(f, "server"), value(f, "userName"), value(f, "password"), "", codes[0])
        assertThrows(ApiException::class.java) { runBlocking { repository.login(value(f, "server"), value(f, "userName"), value(f, "password"), "", codes[0]) } }
        waitFor("NEW_MFA_STEP") { emit("MFA_NEXT_STEP") }
        val updated = input()
        val pending = repository.mfaBegin(value(f, "password"), value(updated, "mfaCode"))
        val secret = pending["secret"]!!.jsonPrimitive.content
        // Test authenticator uses the real server time supplied by the fixture, not a guest-clock override.
        File(dir, "mfa-pending.json").writeText(pending.toString())
        waitFor("CONFIRM_MFA") { emit("MFA_CONFIRM_READY") }
        repository.mfaConfirm(pending["id"]!!.jsonPrimitive.content, value(input(), "newMfaCode"))
        assertFalse(store.hasSession())
        assertThrows(Exception::class.java) { runBlocking { repository.backupCodes() } }
        File(dir, "mfa-pending.json").delete()
        assertTrue(secret.isNotBlank())
        emit("MFA_DONE", buildJsonObject { put("rotated", true); put("backupReplayRejected", true); put("requiresFullLogin", true) })
    }
}
