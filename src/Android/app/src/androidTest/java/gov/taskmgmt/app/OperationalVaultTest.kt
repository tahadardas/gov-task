package gov.taskmgmt.app

import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.data.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.util.UUID

class OperationalVaultTest {
    @Test fun snapshotIsEncryptedAtomicAndBoundToAccount() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = EncryptedVault(context)
        val scope = vault.scope("https://test.example/api/v1", UUID.randomUUID().toString(), UUID.randomUUID().toString())
        val wrong = vault.scope("https://other.example/api/v1", UUID.randomUUID().toString(), UUID.randomUUID().toString())
        val secret = "private-native-state-and-own-message-" + UUID.randomUUID()
        val state = buildJsonObject { put("identity", secret); put("cursor", 7); put("outbox", JsonArray(listOf(JsonPrimitive(secret)))) }
        try {
            vault.save(scope, state)
            assertEquals(state, vault.load(scope))
            val blob = vault.readableDatabase.rawQuery("SELECT sealed FROM vault WHERE scope=?", arrayOf(scope)).use { assertTrue(it.moveToFirst()); it.getBlob(0) }
            assertFalse(blob.toString(Charsets.ISO_8859_1).contains(secret))
            val values = android.content.ContentValues().apply { put("scope", wrong); put("sealed", blob) }
            vault.writableDatabase.insertOrThrow("vault", null, values)
            assertThrows(Exception::class.java) { vault.load(wrong) }
            vault.save(scope, buildJsonObject { put("identity", secret); put("cursor", 8); put("outbox", JsonArray(emptyList())) })
            assertEquals(8, vault.load(scope)!!["cursor"]!!.jsonPrimitive.int)
        } finally {
            vault.writableDatabase.delete("vault", "scope IN (?,?)", arrayOf(scope, wrong)); vault.close()
        }
    }
    @Test fun uncertainRefreshIsNeverRestoredAndBothTokensAreCiphertext() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val store = SessionStore(context)
        val session = Session("https://test.example/api/v1", "test-access-token", Instant.now().plusSeconds(900).toString(),
            refreshToken = "test-single-use-refresh-token", refreshExpiresAt = Instant.now().plusSeconds(3600).toString())
        try {
            store.save(session)
            val blob = context.getSharedPreferences("session", 0).getString("ciphertext", null)!!
            assertFalse(blob.contains(session.token)); assertFalse(blob.contains(session.refreshToken!!))
            assertEquals(session, store.load())
            store.save(session.copy(refreshInFlight = true))
            assertNull(SessionStore(context).load())
            assertFalse(store.hasSession())
        } finally { store.clear() }
    }
}
