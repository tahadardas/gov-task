package gov.taskmgmt.app.core.crypto

import kotlinx.serialization.json.*
import java.util.UUID

object MessageContext {
    fun group(task: String, channel: String): String {
        require(task.matches(Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")) && UUID.fromString(task) != UUID(0, 0))
        require(channel in setOf("WORK", "CHAT", "FINANCE")) { "Personal phones cannot use RESTRICTED." }
        return "$task:$channel"
    }
    fun aad(task: String, channel: String, message: String): ByteArray {
        group(task, channel); UUID.fromString(message)
        return JsonArray(listOf(JsonPrimitive(1), JsonPrimitive(task), JsonPrimitive(channel), JsonPrimitive(message))).toString().toByteArray()
    }
    fun fileAad(task: String, channel: String, file: String): ByteArray {
        group(task, channel); UUID.fromString(file)
        return JsonArray(listOf(JsonPrimitive(2), JsonPrimitive(task), JsonPrimitive(channel), JsonPrimitive(file))).toString().toByteArray()
    }
    fun validatePayload(payload: JsonObject, task: String, channel: String, message: String) {
        require(payload["taskId"]?.jsonPrimitive?.content == task && payload["channel"]?.jsonPrimitive?.content == channel &&
            payload["messageId"]?.jsonPrimitive?.content == message) { "Authenticated payload context mismatch." }
    }
}
