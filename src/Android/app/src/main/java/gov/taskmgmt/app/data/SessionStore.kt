package gov.taskmgmt.app.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.time.Instant
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

@Serializable
data class Session(val server: String, val token: String, val expiresAt: String)

/** Only AES-GCM ciphertext is persisted; the non-exportable key lives in Android Keystore. */
class SessionStore(context: Context) {
    private val preferences = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    private val alias = "gov.taskmgmt.session.v1"
    fun hasSession(): Boolean = preferences.contains("ciphertext")

    var server: String
        get() = preferences.getString("server", "") ?: ""
        set(value) { check(preferences.edit().putString("server", value).commit()) }

    val deviceId: String
        get() = preferences.getString("deviceId", null) ?: UUID.randomUUID().toString().also {
            check(preferences.edit().putString("deviceId", it).commit())
        }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true).build())
        }.generateKey()
    }

    fun save(session: Session) {
        require(Instant.parse(session.expiresAt).isAfter(Instant.now())) { "Server returned an expired session." }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        cipher.updateAAD(alias.toByteArray())
        val encrypted = cipher.doFinal(Json.encodeToString(session).toByteArray(Charsets.UTF_8))
        check(preferences.edit().putString("ciphertext", Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP)).commit())
    }

    fun load(): Session? {
        val stored = preferences.getString("ciphertext", null) ?: return null
        return try {
            val bytes = Base64.decode(stored, Base64.NO_WRAP)
            require(bytes.size > 28)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
                updateAAD(alias.toByteArray())
            }
            Json.decodeFromString<Session>(cipher.doFinal(bytes.copyOfRange(12, bytes.size)).toString(Charsets.UTF_8))
                .takeIf { Instant.parse(it.expiresAt).isAfter(Instant.now()) }
                .also { if (it == null) clear() }
        } catch (_: Exception) {
            clear()
            null
        }
    }

    fun clear() { check(preferences.edit().remove("ciphertext").commit()) }
}
