package gov.taskmgmt.app.core.crypto

import kotlinx.serialization.json.*

object DeliveryRules {
    fun validate(receipt: JsonObject, senderDevice: String, senderUser: String, ownDevice: String, original: JsonObject) {
        fun text(o: JsonObject, key: String) = o.getValue(key).jsonPrimitive.content
        require(text(receipt, "targetMessageId") == text(original, "messageId") && text(receipt, "targetSenderDevice") == ownDevice)
        require(text(receipt, "recipientDevice") == senderDevice && text(receipt, "recipientUser") == senderUser)
        require(original.getValue("recipients").jsonArray.any { member ->
            member.jsonObject["device_id"]!!.jsonPrimitive.content == senderDevice && member.jsonObject["user_id"]!!.jsonPrimitive.content == senderUser
        }) { "Receipt sender was not in the immutable recipient snapshot." }
    }
}
