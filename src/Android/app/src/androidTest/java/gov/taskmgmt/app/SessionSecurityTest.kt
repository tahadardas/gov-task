package gov.taskmgmt.app

import android.util.Base64
import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.data.DeviceSigningKey
import gov.taskmgmt.app.data.Session
import gov.taskmgmt.app.data.SessionStore
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class SessionSecurityTest {
    @Test fun tokenIsCiphertextAndTamperingFailsClosed() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val store = SessionStore(context)
        val preferences = context.getSharedPreferences("session", android.content.Context.MODE_PRIVATE)
        val session = Session("https://tasks.example/api/v1", "sensitive-test-token", Instant.now().plusSeconds(900).toString())
        try {
            store.save(session)
            assertEquals(session, SessionStore(context).load())
            val encrypted = preferences.getString("ciphertext", null)!!
            assertFalse(encrypted.contains(session.token))
            val bytes = Base64.decode(encrypted, Base64.NO_WRAP)
            bytes[bytes.lastIndex] = (bytes.last().toInt() xor 1).toByte()
            preferences.edit().putString("ciphertext", Base64.encodeToString(bytes, Base64.NO_WRAP)).commit()
            assertNull(store.load())
            assertFalse(preferences.contains("ciphertext"))
            assertThrows(IllegalArgumentException::class.java) { store.save(session.copy(expiresAt = Instant.now().minusSeconds(1).toString())) }
        } finally { store.clear() }
    }

    @Test fun deviceProofVerifiesAgainstExportedSpki() {
        val signingKey = DeviceSigningKey()
        val challenge = ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }
        val publicKey = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.decode(signingKey.publicKeySpki(), Base64.NO_WRAP)))
        val proof = Base64.decode(signingKey.signChallenge(Base64.encodeToString(challenge, Base64.NO_WRAP)), Base64.NO_WRAP)
        assertTrue(Signature.getInstance("SHA256withECDSA").apply { initVerify(publicKey); update(challenge) }.verify(proof))
        challenge[0] = (challenge[0].toInt() xor 1).toByte()
        assertFalse(Signature.getInstance("SHA256withECDSA").apply { initVerify(publicKey); update(challenge) }.verify(proof))
        assertThrows(IllegalArgumentException::class.java) { signingKey.signChallenge("AA==") }
    }
}
