package gov.taskmgmt.app.network

import gov.taskmgmt.app.core.crypto.PayloadRules
import kotlinx.serialization.json.*
import org.junit.Assert.assertThrows
import org.junit.Test

class SharedPayloadTest {
    private val task = "f7fbb89f-76f7-4e95-bb59-9ef7d23f3d16"
    private val id = "2ef49680-52e6-4e49-8d15-22fc945c2a7f"
    @Test fun work019TypesMatchSharedSchemaAndIds() {
        val details = buildJsonObject { put("type", "obstacle.details"); put("taskId", task); put("channel", "WORK"); put("messageId", id)
            put("obstacleId", id); put("description", "Encrypted issue"); put("severity", 2); put("followUpAt", JsonNull); put("responsibleId", JsonNull) }
        PayloadRules.validate(details, task, "WORK", id)
        val resolved = buildJsonObject { put("type", "obstacle.resolution"); put("taskId", task); put("channel", "WORK"); put("messageId", id)
            put("obstacleId", id); put("expectedRevision", 1); put("resolution", "Encrypted resolution") }
        PayloadRules.validate(resolved, task, "WORK", id)
        assertThrows(Exception::class.java) { PayloadRules.validate(JsonObject(details + ("obstacleId" to JsonPrimitive(task))), task, "WORK", id) }
        assertThrows(Exception::class.java) { PayloadRules.validate(JsonObject(details + ("type" to JsonPrimitive("obstacle.created"))), task, "WORK", id) }
    }
    @Test fun chatRequiresExplicitReplyAndNamespaceContext() {
        val chat = buildJsonObject { put("type", "chat.message"); put("taskId", task); put("channel", "CHAT"); put("messageId", id); put("text", "hello"); put("replyTo", JsonNull) }
        PayloadRules.validate(chat, task, "CHAT", id)
        assertThrows(Exception::class.java) { PayloadRules.validate(JsonObject(chat.filterKeys { it != "replyTo" }), task, "CHAT", id) }
        assertThrows(Exception::class.java) { PayloadRules.validate(chat, task, "WORK", id) }
    }
    @Test fun conversationEventsMatchWebSchema() {
        val target = "9b2f1f0e-3c3b-4d7e-8c39-1f7a2b6a0c11"
        fun event(type: String, extra: JsonObjectBuilder.() -> Unit = {}) = buildJsonObject { put("type", type); put("taskId", task); put("channel", "CHAT"); put("messageId", id); put("targetMessageId", target); extra() }
        PayloadRules.validate(event("chat.edit") { put("text", "معدل") }, task, "CHAT", id)
        PayloadRules.validate(event("chat.delete"), task, "CHAT", id)
        PayloadRules.validate(event("chat.pin") { put("pinned", true) }, task, "CHAT", id)
        PayloadRules.validate(event("chat.read"), task, "CHAT", id)
        assertThrows(Exception::class.java) { PayloadRules.validate(event("chat.edit") { put("text", " ") }, task, "CHAT", id) }
        assertThrows(Exception::class.java) { PayloadRules.validate(event("chat.pin"), task, "CHAT", id) }
        assertThrows(Exception::class.java) { PayloadRules.validate(event("chat.read"), task, "WORK", id) }
        assertThrows(Exception::class.java) { PayloadRules.validate(JsonObject(event("chat.delete") + ("targetMessageId" to JsonPrimitive(id))), task, "CHAT", id) }
        val mention = buildJsonObject { put("type", "chat.message"); put("taskId", task); put("channel", "CHAT"); put("messageId", id); put("text", "@سارة"); put("replyTo", JsonNull); put("mentions", buildJsonArray { add(target) }) }
        PayloadRules.validate(mention, task, "CHAT", id)
        assertThrows(Exception::class.java) { PayloadRules.validate(JsonObject(mention + ("mentions" to buildJsonArray { add("x") })), task, "CHAT", id) }
    }
}
