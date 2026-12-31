package gov.taskmgmt.app.core.crypto

import kotlinx.serialization.json.*
import java.security.MessageDigest

/** Validate on the returned copy before callers replace/persist any MLS state or cursor. */
object AuthenticatedPacket {
    fun payload(result: JsonObject, task: String, channel: String, messageId: String, epoch: Long, senderDevice: String,
        ownDevice: String, ciphertext: String, own: JsonObject?): JsonObject {
        val payload = when (result["kind"]?.jsonPrimitive?.content) {
            "application" -> {
                require(MessageDigest.isEqual(result.bytes("aad"), MessageContext.aad(task, channel, messageId))) { "Authenticated AAD mismatch." }
                require(result["epoch"]!!.jsonPrimitive.long == epoch && result["sender"]!!.jsonObject["device_id"]!!.jsonPrimitive.content == senderDevice) { "Authenticated sender/epoch mismatch." }
                val plain = result.bytes("plaintext")
                try {
                    require(plain.size <= 128 * 1024)
                    val text = Charsets.UTF_8.newDecoder().onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
                        .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT).decode(java.nio.ByteBuffer.wrap(plain)).toString()
                    Json.parseToJsonElement(text).jsonObject
                } finally { plain.fill(0) }
            }
            "own_message" -> {
                require(own != null && own["ciphertext"]?.jsonPrimitive?.content == ciphertext && senderDevice == ownDevice && own["epoch"]!!.jsonPrimitive.long == epoch) { "Missing/mismatched own-message cache." }
                own["payload"]!!.jsonObject
            }
            else -> error("Membership commits are forbidden in application packets.")
        }
        PayloadRules.validate(payload, task, channel, messageId)
        return payload
    }
}
