package gov.taskmgmt.app.network

import gov.taskmgmt.app.core.crypto.ControlRules
import kotlinx.serialization.json.*
import org.junit.Assert.assertThrows
import org.junit.Test

class ControlRulesTest {
    @Test fun ownerLeadAndCommittedRevisionAreRequired() {
        val body = buildJsonObject { put("phase", 3); put("expectedRevision", 2) }
        ControlRules.authorize(body, "owner", "owner", emptySet(), 3)
        ControlRules.authorize(body, "lead", "owner", setOf("lead"), 3)
        assertThrows(Exception::class.java) { ControlRules.authorize(body, "member", "owner", setOf("lead"), 3) }
        assertThrows(Exception::class.java) { ControlRules.authorize(body, "owner", "owner", emptySet(), 2) }
        assertThrows(Exception::class.java) { ControlRules.authorize(JsonObject(body + ("phase" to JsonPrimitive(4))), "lead", "owner", setOf("lead"), 3) }
        assertThrows(Exception::class.java) { ControlRules.authorize(JsonObject(body + ("expectedRevision" to JsonPrimitive("2"))), "owner", "owner", emptySet(), 3) }
    }
}
