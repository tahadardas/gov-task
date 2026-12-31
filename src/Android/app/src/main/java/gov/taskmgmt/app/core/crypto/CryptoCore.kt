package gov.taskmgmt.app.core.crypto

import android.util.Base64
import com.sun.jna.Library
import com.sun.jna.Native
import com.sun.jna.Pointer
import com.sun.jna.ptr.LongByReference
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Error reported by the native crypto core; [code] is stable. */
class CryptoException(val code: String, detail: String) : Exception("$code: $detail")

fun ByteArray.b64(): String = Base64.encodeToString(this, Base64.NO_WRAP)

fun JsonObject.string(name: String): String =
    this[name]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content
        ?: throw CryptoException("internal", "missing $name")

fun JsonObject.bytes(name: String): ByteArray = Base64.decode(string(name), Base64.NO_WRAP)

/** 64-bit targets only, so size_t maps to Long. */
private interface NativeCrypto : Library {
    fun tm_call(request: ByteArray, len: Long, outLen: LongByReference): Pointer?
    fun tm_attachment_seal(data: ByteArray, len: Long, outLen: LongByReference): Pointer?
    fun tm_attachment_open(key: ByteArray, data: ByteArray, len: Long, outLen: LongByReference): Pointer?
    fun tm_free(ptr: Pointer, len: Long)
}

/** Thin binding over libtm_crypto (Rust, OpenMLS). No cryptography in Kotlin. */
object CryptoCore {
    private val native: NativeCrypto by lazy { Native.load("tm_crypto", NativeCrypto::class.java) }

    private fun take(ptr: Pointer, len: Long, maximum: Int): ByteArray =
        try {
            require(len in 1..maximum.toLong()) { "Native output exceeds the operation-specific bound." }
            ptr.getByteArray(0, Math.toIntExact(len))
        } finally {
            native.tm_free(ptr, len)
        }

    fun call(request: JsonObject): JsonObject {
        val op = request["op"]?.jsonPrimitive?.content ?: error("Missing native operation")
        val maximum = if (op in setOf("attachment.seal", "attachment.open", "local.seal", "local.open")) NativeJsonBinary.outputLimit(op) else 4 * 1024 * 1024
        val input = request.toString().toByteArray(Charsets.UTF_8)
        require(input.size <= maximum + NativeJsonBinary.METADATA_LIMIT)
        val length = LongByReference()
        val ptr = try { native.tm_call(input, input.size.toLong(), length) } finally { input.fill(0) }
            ?: throw CryptoException("internal", "no response")
        val output = take(ptr, length.value, maximum)
        val response = try { Json.parseToJsonElement(output.toString(Charsets.UTF_8)).jsonObject } finally { output.fill(0) }
        if (response["ok"]?.jsonPrimitive?.booleanOrNull != true) {
            throw CryptoException(
                response["error"]?.jsonPrimitive?.content ?: "internal",
                response["detail"]?.jsonPrimitive?.content ?: "",
            )
        }
        return response
    }
    fun binary(op: String, data: ByteArray, aad: ByteArray, key: ByteArray? = null): NativeJsonBinary.Result {
        val input = NativeJsonBinary.input(op, data, key, aad)
        val length = LongByReference()
        val pointer = try { native.tm_call(input, input.size.toLong(), length) } finally { input.fill(0) }
            ?: throw CryptoException("internal", "No native binary response")
        val output = take(pointer, length.value, NativeJsonBinary.outputLimit(op))
        try { return NativeJsonBinary.decode(op, output) } finally { output.fill(0) }
    }

    fun call(op: String, vararg args: Pair<String, Any?>): JsonObject {
        val request = buildMap<String, JsonElement> {
            put("op", JsonPrimitive(op))
            for ((name, value) in args) put(name, toJson(value))
        }
        return call(JsonObject(request))
    }

    private fun toJson(value: Any?): JsonElement = when (value) {
        null -> JsonNull
        is ByteArray -> JsonPrimitive(value.b64())
        is String -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        is Boolean -> JsonPrimitive(value)
        is JsonElement -> value
        is List<*> -> JsonArray(value.map { toJson(it) })
        else -> throw IllegalArgumentException("unsupported argument type")
    }

    /** Returns (key, sealed). */
    fun sealAttachment(plaintext: ByteArray): Pair<ByteArray, ByteArray> {
        val length = LongByReference()
        val input = if (plaintext.isEmpty()) ByteArray(1) else plaintext
        val ptr = native.tm_attachment_seal(input, plaintext.size.toLong(), length)
            ?: throw CryptoException("seal", "attachment encryption failed")
        val blob = take(ptr, length.value, Tma2.MAX_ENVELOPE + 32)
        return blob.copyOfRange(0, 32) to blob.copyOfRange(32, blob.size)
    }

    fun openAttachment(key: ByteArray, sealed: ByteArray): ByteArray {
        if (key.size != 32 || sealed.isEmpty()) throw CryptoException("bad_key", "invalid input")
        val length = LongByReference()
        val ptr = native.tm_attachment_open(key, sealed, sealed.size.toLong(), length)
            ?: throw CryptoException("auth_failed", "attachment was modified or key is wrong")
        return take(ptr, length.value, Tma2.MAX_PLAINTEXT)
    }
}
