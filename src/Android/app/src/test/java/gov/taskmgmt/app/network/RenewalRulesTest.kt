package gov.taskmgmt.app.network

import gov.taskmgmt.app.core.crypto.RenewalRules
import kotlinx.serialization.json.*
import org.junit.Assert.assertThrows
import org.junit.Test

class RenewalRulesTest {
    @Test fun authenticatedActorMustMatchSignedRoleKeysAndDevice() {
        val actor = Identity("user", "device", "session", "manager")
        val cert = buildJsonObject { put("user_id", "user"); put("device_id", "device"); put("mls_key", "mls"); put("auth_key", "AQID"); put("admin", true); put("managed", false) }
        RenewalRules.self(actor, cert, "mls", "AQID")
        assertThrows(Exception::class.java) { RenewalRules.self(actor, JsonObject(cert + ("admin" to JsonPrimitive(false))), "mls", "AQID") }
        assertThrows(Exception::class.java) { RenewalRules.self(actor, cert, "other-mls", "AQID") }
        assertThrows(Exception::class.java) { RenewalRules.self(actor, cert, "mls", "BAUG") }
        assertThrows(Exception::class.java) { RenewalRules.self(actor.copy(deviceId = "other"), cert, "mls", "AQID") }
    }
}
