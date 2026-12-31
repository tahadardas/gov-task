package gov.taskmgmt.app

import android.content.*
import android.os.Bundle
import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.data.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Separate APK UID/Keystore: real employee, never a copied manager MLS identity. */
class EmployeeApiJourneyTest {
    private val instrument get() = InstrumentationRegistry.getInstrumentation()
    private val context get() = instrument.targetContext
    private val dir get() = File(context.filesDir, "live-api").apply { mkdirs() }
    private fun input() = Json.parseToJsonElement(File(dir, "in.json").readText()).jsonObject
    private fun value(f: JsonObject, key: String) = f.getValue(key).jsonPrimitive.content
    private fun stage(name: String, data: JsonObject = JsonObject(emptyMap())) { File(dir, "out.json").writeText(data.toString()); instrument.sendStatus(0, Bundle().apply { putString("stream", "EMPLOYEE_STAGE_$name\n") }) }
    private fun wait(name: String, action: () -> Unit) {
        val latch = CountDownLatch(1); val receiver = object : BroadcastReceiver() { override fun onReceive(c: Context?, i: Intent?) { latch.countDown() } }
        context.registerReceiver(receiver, IntentFilter("gov.taskmgmt.employee.${value(input(), "nonce")}.$name"), Context.RECEIVER_EXPORTED)
        try { action(); assertTrue(latch.await(120, TimeUnit.SECONDS)) } finally { context.unregisterReceiver(receiver) }
    }
    @Test fun publicDevice() { stage("DEVICE", buildJsonObject { put("deviceId", SessionStore(context).deviceId); put("publicKey", DeviceSigningKey().publicKeySpki()) }) }
    @Test fun actualEmployeeWelcomeAckChatAndCoordinatedRenewal() = runBlocking {
        val f = input(); val repository = TaskRepository(SessionStore(context))
        repository.login(value(f, "server"), value(f, "userName"), value(f, "password"), value(f, "totpCode"))
        assertEquals("employee", repository.me().role); assertTrue(repository.me().permissions.isEmpty())
        assertFalse(repository.enrollment().ready); repository.pinAuthority(value(f, "authorityFingerprint"))
        wait("CERTIFIED") { stage("CERT") }; assertTrue(repository.enrollment().ready)
        wait("TASK_READY") { stage("READY") }
        val task = value(input(), "task")
        val details = repository.channel(task, "WORK"); assertTrue(details.any { it.type == "task.details" && it.text.contains("Employee actual details") })
        repository.acknowledge(repository.task(task)); assertEquals(2, repository.task(task).phase)
        repository.queueMessage(task, "CHAT", "chat.message", "Actual employee encrypted message")
        repository.channel(task, "CHAT")
        assertThrows(Exception::class.java) { runBlocking { repository.renewCredential(task, "CHAT") } } // Owner-only API is not bypassed.
        wait("NEW_CERT") { stage("RENEW_CERT_READY", buildJsonObject { put("task", task) }) }
        repository.prepareEmployeeRenewal()
        wait("RE_ADDED") { stage("NEW_PACKAGES") }
        repository.rejoinWelcome(task, "CHAT")
        repository.queueMessage(task, "CHAT", "chat.message", "Actual employee after same-device re-add")
        repository.channel(task, "CHAT")
        stage("DONE", buildJsonObject { put("task", task); put("sameDevice", SessionStore(context).deviceId); put("identityCloned", false) })
    }
}
