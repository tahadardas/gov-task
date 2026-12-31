package gov.taskmgmt.app.core.crypto

import kotlinx.serialization.json.*

/** Authorization of authenticated WORK control intent, independent of untrusted transport labels. */
object ControlRules {
    fun authorize(payload: JsonObject, senderUser: String, owner: String?, leads: Set<String>, committedRevision: Long) {
        val phase = payload.getValue("phase").jsonPrimitive
        val expected = payload.getValue("expectedRevision").jsonPrimitive
        require(!phase.isString && !expected.isString && phase.int in 0..5 && expected.long >= 1)
        require(senderUser == owner || (phase.int == 3 && senderUser in leads)) { "WORK control sender is not owner/responsible lead." }
        require(committedRevision > expected.long) { "No committed revision follows this control intent." }
    }
}
