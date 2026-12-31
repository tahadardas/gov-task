package gov.taskmgmt.app.core.crypto

import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.int

/** Operational path uses current Rust's authenticated TMA2 JSON API only. No JCA/TMA1 downgrade.
 * Until the coordinated JNI handover, an old binary must fail this capability check. */
object NativeAttachments {
    val maximumPlaintext: Int get() = Tma2.MAX_PLAINTEXT
    fun seal(plaintext: ByteArray, aad: ByteArray): Tma2.Sealed {
        require(plaintext.size <= maximumPlaintext) { "File exceeds the proven safe whole-file JNI memory budget." }
        require(aad.isNotEmpty() && aad.size <= 4096)
        val result = CryptoCore.binary("attachment.seal", plaintext, aad)
        val key = result.metadata.bytes("key")
        try {
            val data = result.data
            require(result.metadata["version"]?.jsonPrimitive?.int == 2 && key.size == 32 && data.size <= Tma2.MAX_ENVELOPE &&
                data.size >= 35 && data.copyOfRange(0, 4).contentEquals("TMA2".toByteArray())) { "Current Rust TMA2 JNI is required; legacy output is blocked." }
            return Tma2.Sealed(key, data)
        } catch (error: Exception) { key.fill(0); throw error }
    }
    fun open(key: ByteArray, envelope: ByteArray, aad: ByteArray): ByteArray {
        require(key.size == 32 && envelope.size in 35..Tma2.MAX_ENVELOPE &&
            envelope.copyOfRange(0, 4).contentEquals("TMA2".toByteArray()) && aad.isNotEmpty() && aad.size <= 4096)
        require(java.nio.ByteBuffer.wrap(envelope, 11, 8).long in 0..maximumPlaintext.toLong()) { "File exceeds the proven safe whole-file JNI memory budget." }
        return CryptoCore.binary("attachment.open", envelope, aad, key).data
    }
}
