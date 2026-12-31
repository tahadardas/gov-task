package gov.taskmgmt.app

import gov.taskmgmt.app.core.crypto.CryptoCore
import gov.taskmgmt.app.core.crypto.CryptoException
import gov.taskmgmt.app.core.crypto.bytes
import org.junit.Assert.*
import org.junit.Test

/** Standalone real Rust/JNA tests; unlike InteropTest these need no Windows fixtures. */
class NativeCryptoSmokeTest {
    @Test fun attachmentRoundTripAndTamperRejection() {
        val plaintext = ByteArray(4096).also { java.security.SecureRandom().nextBytes(it) }
        val (key, sealed) = CryptoCore.sealAttachment(plaintext)
        assertEquals(32, key.size)
        assertArrayEquals(plaintext, CryptoCore.openAttachment(key, sealed))
        sealed[sealed.lastIndex] = (sealed.last().toInt() xor 1).toByte()
        assertThrows(CryptoException::class.java) { CryptoCore.openAttachment(key, sealed) }
    }

    @Test fun nativeIdentityCreationProducesSealedState() {
        val key = ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }
        val response = CryptoCore.call("identity.create", "key" to key)
        assertTrue(response.bytes("identity").isNotEmpty())
        assertTrue(response.bytes("mls_key").isNotEmpty())
    }
}
