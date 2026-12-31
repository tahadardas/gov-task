package gov.taskmgmt.app.core.crypto

import kotlinx.serialization.json.*
import java.io.OutputStream
import java.nio.ByteBuffer
import java.util.Base64

/** Standard JSON/base64 codec, not cryptography. Avoids whole-file UTF-16 strings/copies. */
object NativeJsonBinary {
    const val METADATA_LIMIT = 16 * 1024
    fun encodedLength(size: Int): Int = ((size.toLong() + 2) / 3 * 4).toInt()
    fun decodedLimit(op: String): Int = when (op) {
        "attachment.seal" -> Tma2.MAX_ENVELOPE
        "attachment.open" -> Tma2.MAX_PLAINTEXT
        "local.seal" -> Tma2.MAX_ENVELOPE + 32
        "local.open" -> Tma2.MAX_ENVELOPE
        else -> error("Unsupported binary operation")
    }
    fun outputLimit(op: String) = encodedLength(decodedLimit(op)) + METADATA_LIMIT
    fun input(op: String, data: ByteArray, key: ByteArray?, aad: ByteArray): ByteArray {
        require(aad.isNotEmpty() && aad.size <= 4096)
        val max = when (op) { "attachment.seal" -> Tma2.MAX_PLAINTEXT; "attachment.open" -> Tma2.MAX_ENVELOPE
            "local.seal" -> Tma2.MAX_ENVELOPE; "local.open" -> Tma2.MAX_ENVELOPE + 32; else -> error("Unsupported binary operation") }
        require(data.size <= max)
        if (op.endsWith("open") || op.startsWith("local.")) require(key?.size == 32)
        val prefix = "{\"op\":\"$op\",\"data\":\"".toByteArray(Charsets.US_ASCII)
        val extra = buildJsonObject {
            if (key != null) put("key", Base64.getEncoder().encodeToString(key))
            if (op.startsWith("local.")) put("aad", aad.toString(Charsets.UTF_8)) else put("aad", Base64.getEncoder().encodeToString(aad))
            if (op == "attachment.open") put("allow_legacy", false)
        }.toString().removePrefix("{")
        val suffix = ("\"," + extra).toByteArray(Charsets.UTF_8)
        val out = ByteArray(prefix.size + encodedLength(data.size) + suffix.size)
        prefix.copyInto(out)
        var position = prefix.size
        val sink = object : OutputStream() {
            override fun write(value: Int) { out[position++] = value.toByte() }
            override fun write(bytes: ByteArray, offset: Int, length: Int) { bytes.copyInto(out, position, offset, offset + length); position += length }
        }
        Base64.getEncoder().wrap(sink).use { it.write(data) }
        check(position == prefix.size + encodedLength(data.size))
        suffix.copyInto(out, position)
        require(out.size <= encodedLength(max) + METADATA_LIMIT)
        return out
    }
    class Result(val metadata: JsonObject, val data: ByteArray)
    fun decode(op: String, output: ByteArray): Result {
        require(output.size <= outputLimit(op))
        val needle = "\"data\":\"".toByteArray(Charsets.US_ASCII)
        var start = -1
        outer@ for (i in 0..output.size - needle.size) {
            for (j in needle.indices) if (output[i + j] != needle[j]) continue@outer
            start = i + needle.size; break
        }
        if (start < 0) {
            require(output.size <= METADATA_LIMIT)
            val error = Json.parseToJsonElement(output.toString(Charsets.UTF_8)).jsonObject
            throw CryptoException(error["error"]?.jsonPrimitive?.content ?: "internal", "Native binary operation failed")
        }
        var end = start
        while (end < output.size && output[end] != '"'.code.toByte()) end++
        require(end < output.size && end - start <= encodedLength(decodedLimit(op)))
        require(start + output.size - end <= METADATA_LIMIT)
        val small = ByteArray(start + output.size - end)
        output.copyInto(small, 0, 0, start); output.copyInto(small, start, end, output.size)
        val metadata = Json.parseToJsonElement(small.toString(Charsets.UTF_8)).jsonObject
        require(metadata["ok"]?.jsonPrimitive?.booleanOrNull == true)
        val data = Base64.getDecoder().decode(ByteBuffer.wrap(output, start, end - start)).array()
        require(data.size <= decodedLimit(op))
        return Result(metadata, data)
    }
}
