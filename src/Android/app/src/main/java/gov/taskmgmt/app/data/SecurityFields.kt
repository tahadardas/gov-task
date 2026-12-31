package gov.taskmgmt.app.data

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

object SecurityFields {
    fun fingerprint(spki: String) = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(Base64.getDecoder().decode(spki)))
    fun seed(): String {
        val bytes = ByteArray(20).also(SecureRandom()::nextBytes); val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        var bits = 0; var value = 0; val out = StringBuilder()
        try { for (byte in bytes) { value = (value shl 8) or (byte.toInt() and 255); bits += 8
            while (bits >= 5) { bits -= 5; out.append(alphabet[(value ushr bits) and 31]) }
            value = value and ((1 shl bits) - 1)
        }; return out.toString() } finally { bytes.fill(0) }
    }
}
