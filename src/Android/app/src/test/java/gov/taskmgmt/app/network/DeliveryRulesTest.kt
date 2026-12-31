package gov.taskmgmt.app.network

import gov.taskmgmt.app.core.crypto.DeliveryRules
import kotlinx.serialization.json.*
import org.junit.Assert.assertThrows
import org.junit.Test

class DeliveryRulesTest {
    @Test fun receiptRequiresActualSenderAndOriginalRecipientSnapshot() {
        val original = buildJsonObject { put("messageId", "message"); put("recipients", JsonArray(listOf(buildJsonObject { put("device_id", "peer"); put("user_id", "user") }))) }
        val receipt = buildJsonObject { put("targetMessageId", "message"); put("targetSenderDevice", "self"); put("recipientDevice", "peer"); put("recipientUser", "user") }
        DeliveryRules.validate(receipt, "peer", "user", "self", original)
        assertThrows(Exception::class.java) { DeliveryRules.validate(receipt, "other", "user", "self", original) }
        assertThrows(Exception::class.java) { DeliveryRules.validate(receipt, "peer", "other-user", "self", original) }
        assertThrows(Exception::class.java) { DeliveryRules.validate(receipt, "peer", "user", "self", JsonObject(original + ("recipients" to JsonArray(emptyList())))) }
    }
}
