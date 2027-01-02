package gov.taskmgmt.app.core.crypto

import gov.taskmgmt.app.data.FinanceRules
import kotlinx.serialization.json.*

/** Shared application schema from Web e2ee/protocol.ts. Never fork the MLS group namespace or types. */
object PayloadRules {
    fun validate(payload: JsonObject, task: String, channel: String, id: String) {
        MessageContext.validatePayload(payload, task, channel, id)
        fun text(name: String, max: Int): String {
            val value = payload[name]?.jsonPrimitive ?: error("Missing $name")
            require(value.isString && value.content.toByteArray(Charsets.UTF_8).size <= max); return value.content
        }
        when (text("type", 64)) {
            "message.receipt" -> {
                MessageContext.aad(task, channel, text("targetMessageId", 36))
                for (field in listOf("targetSenderDevice", "recipientDevice", "recipientUser")) MessageContext.aad(task, channel, text(field, 36))
            }
            "task.details" -> { require(channel == "WORK" && text("title", 1024).isNotBlank()); text("description", 64000) }
            "task.decision" -> { require(channel == "WORK" && payload["phase"]!!.jsonPrimitive.int in 0..5); text("reason", 16000) }
            "obstacle.details" -> {
                require(channel == "WORK" && text("obstacleId", 36) == id && text("description", 64000).isNotBlank())
                require(payload["severity"]!!.jsonPrimitive.int in 1..4)
                val follow = payload.getValue("followUpAt"); if (follow !is JsonNull) java.time.Instant.parse(follow.jsonPrimitive.content)
                val responsible = payload.getValue("responsibleId"); if (responsible !is JsonNull) MessageContext.aad(task, channel, responsible.jsonPrimitive.content)
            }
            "obstacle.resolution" -> {
                require(channel == "WORK"); MessageContext.aad(task, channel, text("obstacleId", 36))
                require(payload["expectedRevision"]!!.jsonPrimitive.long >= 0 && text("resolution", 16000).isNotBlank())
            }
            "chat.message" -> {
                require(channel == "CHAT")
                require(text("text", 16000).isNotBlank() || payload["attachment"] != null)
                val reply = payload["replyTo"] ?: error("replyTo must be explicit null or UUID")
                if (reply !is JsonNull) MessageContext.aad(task, channel, reply.jsonPrimitive.content)
                payload["attachment"]?.let { attachment(it.jsonObject, task, channel) }
                payload["mentions"]?.let { list -> val ids = list.jsonArray.map { it.jsonPrimitive.content }; require(ids.size <= 20 && ids.toSet().size == ids.size); ids.forEach { MessageContext.aad(task, channel, it) } }
            }
            "chat.edit", "chat.delete", "chat.pin", "chat.read" -> {
                require(channel == "CHAT"); val target = text("targetMessageId", 36); require(target != id); MessageContext.aad(task, channel, target)
                when (payload.getValue("type").jsonPrimitive.content) {
                    "chat.edit" -> require(text("text", 16000).isNotBlank())
                    "chat.pin" -> require(payload["pinned"]?.jsonPrimitive?.booleanOrNull != null)
                }
            }
            "expense.details" -> {
                require(channel == "FINANCE"); MessageContext.aad(task, channel, text("expenseId", 36))
                FinanceRules.amount(text("amount", 104), allowZero = true); FinanceRules.currency(text("currency", 3)); text("beneficiary", 1024)
            }
            "expense.invoice" -> { require(channel == "FINANCE"); MessageContext.aad(task, channel, text("expenseId", 36)); attachment(payload.getValue("attachment").jsonObject, task, channel) }
            "expense.decision" -> { require(channel == "FINANCE"); MessageContext.aad(task, channel, text("expenseId", 36)); require(payload["expectedRevision"]!!.jsonPrimitive.long >= 0)
                require(text("state", 32) in setOf("submitted", "approved", "rejected", "paid", "cancelled")); text("reason", 16000) }
            else -> error("Unsupported shared payload type; do not publish a private protocol fork.")
        }
    }
    private fun attachment(value: JsonObject, task: String, channel: String) {
        MessageContext.fileAad(task, channel, value["id"]!!.jsonPrimitive.content)
        require(value["name"]!!.jsonPrimitive.isString && value["name"]!!.jsonPrimitive.content.toByteArray().size <= 512)
        require(value["mime"]!!.jsonPrimitive.content in setOf("image/png", "image/jpeg", "application/pdf", "audio/wav", "audio/ogg", "audio/mpeg"))
        require(value["size"]!!.jsonPrimitive.long in 1..Tma2.MAX_PLAINTEXT.toLong())
        require(java.util.Base64.getDecoder().decode(value["key"]!!.jsonPrimitive.content).size == 32)
    }
}
