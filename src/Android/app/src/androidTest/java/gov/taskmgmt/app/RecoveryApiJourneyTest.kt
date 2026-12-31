package gov.taskmgmt.app

import android.os.Bundle
import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.data.*
import gov.taskmgmt.app.network.ApiException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class RecoveryApiJourneyTest {
    private val instrument get() = InstrumentationRegistry.getInstrumentation()
    private val context get() = instrument.targetContext
    private val dir get() = File(context.filesDir, "live-api").apply { mkdirs() }
    private fun input() = Json.parseToJsonElement(File(dir, "in.json").readText()).jsonObject
    private fun text(f: JsonObject, key: String) = f.getValue(key).jsonPrimitive.content
    private fun output(name: String, data: JsonObject) { File(dir, "out.json").writeText(data.toString()); instrument.sendStatus(0, Bundle().apply { putString("stream", "RECOVERY_STAGE_$name\n") }) }
    @Test fun publicDevice() { output("DEVICE", buildJsonObject { put("deviceId", SessionStore(context).deviceId); put("publicKey", DeviceSigningKey().publicKeySpki()) }) }
    @Test fun actualBoundKeyOneUseRecoveryClaim() = runBlocking {
        val f = input(); val repository = TaskRepository(SessionStore(context))
        repository.recoveryClaim(text(f, "server"), text(f, "recoveryToken"), text(f, "newPassword"), text(f, "newSeed"), text(f, "newCode"))
        assertFalse(SessionStore(context).hasSession()) // Claim grants login only, not a session/group.
        kotlinx.coroutines.delay(65_000) // Replenish unchanged login/claim bucket before intentional one-use negative.
        val replay = assertThrows(ApiException::class.java) { runBlocking { repository.recoveryClaim(text(f, "server"), text(f, "recoveryToken"), text(f, "newPassword"), text(f, "newSeed"), text(f, "newCode")) } }
        assertEquals(401, replay.status)
        output("CLAIMED", buildJsonObject { put("oneUse", true); put("accessTokenReturned", false); put("mlsApproved", false) })
    }
}
