package gov.taskmgmt.app.data

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/** Device approval is out of band: exposing the public key never approves a device. */
class DeviceSigningKey {
    private val alias = "gov.taskmgmt.device.signing.v1"

    private fun store(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply {
        load(null)
        if (!containsAlias(alias)) {
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply {
                initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256).build())
            }.generateKeyPair()
        }
    }

    fun publicKeySpki(): String = Base64.encodeToString(store().getCertificate(alias).publicKey.encoded, Base64.NO_WRAP)

    fun signChallenge(challenge: String): String {
        val bytes = Base64.decode(challenge, Base64.NO_WRAP)
        require(bytes.size == 32) { "Invalid server device challenge." }
        val key = store().getKey(alias, null) as java.security.PrivateKey
        val signature = Signature.getInstance("SHA256withECDSA").apply { initSign(key); update(bytes) }.sign()
        // JCA ECDSA signatures are ASN.1 DER, not IEEE P1363.
        return Base64.encodeToString(signature, Base64.NO_WRAP)
    }
}
