package gov.taskmgmt.app.data

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** One AES-GCM snapshot/transaction contains native state, cursors, inbox, outbox and own-message cache.
 * Database, WAL and journals are private and excluded from backup; no plaintext SQL columns or raw keys.
 * Call only on a worker dispatcher. Never recover corrupted state by resetting MLS ratchets. */
class EncryptedVault(context: Context) : SQLiteOpenHelper(context,
    java.io.File(context.noBackupFilesDir, "operational-vault.db").absolutePath, null, 1) {
    private val alias = "gov.taskmgmt.operational.v1"
    override fun onCreate(db: SQLiteDatabase) { db.execSQL("CREATE TABLE vault (scope TEXT PRIMARY KEY, sealed BLOB NOT NULL)") }
    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = error("Unsupported vault migration")
    override fun onConfigure(db: SQLiteDatabase) { db.execSQL("PRAGMA synchronous=FULL") }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(alias, null) as? SecretKey)?.let { return it }
        // Do not replace a missing key while encrypted state exists.
        readableDatabase.rawQuery("SELECT 1 FROM vault LIMIT 1", null).use { require(!it.moveToFirst()) { "Vault key unavailable; administrator recovery required." } }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true).build())
        }.generateKey()
    }
    fun scope(server: String, user: String, device: String): String = MessageDigest.getInstance("SHA-256")
        .digest("$server\u0000$user\u0000$device".toByteArray()).joinToString("") { "%02x".format(it) }

    fun load(scope: String): JsonObject? {
        val sealed = readableDatabase.rawQuery("SELECT length(sealed),sealed FROM vault WHERE scope=?", arrayOf(scope)).use {
            if (!it.moveToFirst()) return null
            require(it.getLong(0) <= 8 * 1024 * 1024 + 28) { "Vault exceeds the safe client memory budget." }
            it.getBlob(1)
        }
        require(sealed.size > 28) { "Corrupt encrypted vault." }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, sealed.copyOfRange(0, 12)))
            updateAAD(scope.toByteArray())
        }
        val bytes = cipher.doFinal(sealed.copyOfRange(12, sealed.size))
        try { return Json.parseToJsonElement(bytes.toString(Charsets.UTF_8)) as JsonObject }
        finally { bytes.fill(0) }
    }
    fun save(scope: String, snapshot: JsonObject) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()); updateAAD(scope.toByteArray()) }
        val plain = snapshot.toString().toByteArray(Charsets.UTF_8)
        require(plain.size <= 8 * 1024 * 1024) { "Vault full; explicitly remove read-only local history without discarding MLS state or pending outbox." }
        val blob = try { cipher.iv + cipher.doFinal(plain) } finally { plain.fill(0) }
        val db = writableDatabase
        db.beginTransaction()
        try {
            val values = android.content.ContentValues().apply { put("scope", scope); put("sealed", blob) }
            check(db.insertWithOnConflict("vault", null, values, SQLiteDatabase.CONFLICT_REPLACE) != -1L)
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
    }
}
