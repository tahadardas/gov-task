package gov.taskmgmt.app.core.crypto

import java.nio.ByteBuffer
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** RustCrypto aead-stream StreamBE32 using standard JCA AES-256-GCM, not an invented cipher.
 * Exact TMA2 wire format from seal.rs. Never accepts TMA1 or exposes partially verified plaintext. */
object Tma2 {
    const val MAX_ENVELOPE = 25 * 1024 * 1024
    const val CHUNK = 64 * 1024
    const val MAX_CHUNKS = 400
    const val MAX_PLAINTEXT = MAX_ENVELOPE - 19 - MAX_CHUNKS * 16
    class Sealed(val key: ByteArray, val envelope: ByteArray)

    private fun chunks(size: Int) = maxOf(1, (size + CHUNK - 1) / CHUNK)
    private fun aad(header: ByteArray, context: ByteArray): ByteArray {
        require(context.isNotEmpty() && context.size <= 4096) { "TMA2 context must contain 1..4096 bytes." }
        return header + ByteBuffer.allocate(4).putInt(context.size).array() + context
    }
    private fun cipher(mode: Int, key: ByteArray, prefix: ByteArray, position: Int, last: Boolean, aad: ByteArray): Cipher {
        require(key.size == 32 && prefix.size == 7 && position in 0 until MAX_CHUNKS)
        // Upstream StreamBE32::aead_nonce: seven-byte prefix || u32 BE counter || final-byte flag.
        val nonce = ByteBuffer.allocate(12).put(prefix).putInt(position).put(if (last) 1.toByte() else 0.toByte()).array()
        return Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce)); updateAAD(aad)
        }
    }
    fun seal(plaintext: ByteArray, context: ByteArray): Sealed {
        require(plaintext.size <= MAX_PLAINTEXT) { "Entire encrypted envelope must fit 25 MiB." }
        require(context.isNotEmpty() && context.size <= 4096)
        val key = ByteArray(32).also(SecureRandom()::nextBytes)
        val prefix = ByteArray(7).also(SecureRandom()::nextBytes)
        val header = ByteBuffer.allocate(19).put("TMA2".toByteArray(Charsets.US_ASCII)).put(prefix).putLong(plaintext.size.toLong()).array()
        val aad = aad(header, context); val count = chunks(plaintext.size)
        val out = ByteBuffer.allocate(19 + plaintext.size + count * 16).put(header)
        try {
            for (i in 0 until count) {
                val start = i * CHUNK; val size = minOf(CHUNK, plaintext.size - start)
                out.put(cipher(Cipher.ENCRYPT_MODE, key, prefix, i, i == count - 1, aad).doFinal(plaintext, start, size))
            }
            return Sealed(key, out.array())
        } catch (error: Exception) { key.fill(0); throw error }
    }
    fun open(key: ByteArray, envelope: ByteArray, context: ByteArray): ByteArray {
        require(key.size == 32 && envelope.size in 35..MAX_ENVELOPE)
        require(envelope.copyOfRange(0, 4).contentEquals("TMA2".toByteArray(Charsets.US_ASCII))) { "TMA2 required; no legacy fallback." }
        val declared = ByteBuffer.wrap(envelope, 11, 8).long
        require(declared in 0..MAX_PLAINTEXT.toLong())
        val size = declared.toInt(); val count = chunks(size)
        require(count <= MAX_CHUNKS && envelope.size == 19 + size + count * 16) { "Truncated or malformed TMA2 envelope." }
        val aad = aad(envelope.copyOfRange(0, 19), context); val prefix = envelope.copyOfRange(4, 11)
        val out = ByteArray(size)
        try {
            for (i in 0 until count) {
                val start = i * CHUNK; val length = minOf(CHUNK, size - start)
                val plain = cipher(Cipher.DECRYPT_MODE, key, prefix, i, i == count - 1, aad)
                    .doFinal(envelope, 19 + i * (CHUNK + 16), length + 16)
                try { plain.copyInto(out, start) } finally { plain.fill(0) }
            }
            return out
        } catch (error: Exception) { out.fill(0); throw error }
    }
}
