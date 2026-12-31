package gov.taskmgmt.app

import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.core.crypto.*
import gov.taskmgmt.app.data.EncryptedVault
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.security.SecureRandom
import java.time.Instant
import java.util.UUID

/** Genuine expiring certificate/real clock. No clock override, raw-state forgery or server mock. */
class NativeRenewalTest {
    @Test fun expiredOwnerPureRenewalStagesAtomicallyAndPeerDecrypts() {
        val vault = EncryptedVault(InstrumentationRegistry.getInstrumentation().targetContext)
        val scope = vault.scope("https://test.example", UUID.randomUUID().toString(), UUID.randomUUID().toString())
        val root = CryptoCore.call("authority.generate"); val secret = root.bytes("secret")
        val one = ByteArray(32).also(SecureRandom()::nextBytes); val two = ByteArray(32).also(SecureRandom()::nextBytes)
        val managerId = UUID.randomUUID().toString(); val phoneId = UUID.randomUUID().toString(); val task = UUID.randomUUID().toString(); val gid = MessageContext.group(task, "CHAT")
        try {
            val expires = Instant.now().plusSeconds(4).epochSecond
            fun identity(key: ByteArray, device: String, admin: Boolean, expiry: Long): Pair<JsonObject, JsonObject> {
                val created = CryptoCore.call("identity.create", "key" to key)
                val cert = buildJsonObject { put("device_id", device); put("user_id", UUID.randomUUID().toString()); put("username", "test-original"); put("admin", admin); put("managed", false)
                    put("mls_key", created.string("mls_key")); put("auth_key", ""); put("issued_at", Instant.now().minusSeconds(1).epochSecond); put("expires_at", expiry) }
                val signed = CryptoCore.call("authority.sign_cert", "secret" to secret, "cert" to cert)
                return CryptoCore.call("identity.enroll", "key" to key, "identity" to created.bytes("identity"), "credential" to signed.bytes("credential"), "authority" to root.bytes("public")) to cert
            }
            val manager = identity(one, managerId, true, expires)
            val phone = identity(two, phoneId, false, Instant.now().plusSeconds(3600).epochSecond)
            val packages = CryptoCore.call("identity.key_packages", "key" to two, "identity" to phone.first.bytes("identity"), "count" to 1)
            val initial = CryptoCore.call("group.create", "key" to one, "identity" to manager.first.bytes("identity"), "group_id" to gid)
            val add = CryptoCore.call("group.commit", "key" to one, "identity" to manager.first.bytes("identity"), "group_id" to gid, "group" to initial.bytes("group"), "add" to packages["key_packages"]!!.jsonArray, "remove" to emptyList<String>())
            val group = CryptoCore.call("group.merge", "key" to one, "identity" to manager.first.bytes("identity"), "group_id" to gid, "group" to add.bytes("group"))
            val peer = CryptoCore.call("group.join", "key" to two, "identity" to packages.bytes("identity"), "group_id" to gid, "welcome" to add.bytes("welcome"))
            val cert = JsonObject(manager.second + mapOf("username" to JsonPrimitive("test-renewed"), "issued_at" to JsonPrimitive(Instant.now().minusSeconds(1).epochSecond), "expires_at" to JsonPrimitive(Instant.now().plusSeconds(3600).epochSecond)))
            fun signed(value: JsonObject) = CryptoCore.call("authority.sign_cert", "secret" to secret, "cert" to value).bytes("credential")
            fun renew(credential: ByteArray, identity: ByteArray = manager.first.bytes("identity")) = CryptoCore.call("group.renew_credential", "key" to one, "identity" to identity, "group_id" to gid, "group" to group.bytes("group"), "credential" to credential)
            for ((field, value) in listOf("device_id" to JsonPrimitive(UUID.randomUUID().toString()), "user_id" to JsonPrimitive(UUID.randomUUID().toString()), "mls_key" to phone.second.getValue("mls_key")))
                assertThrows("Reject identity/signing-key switch: $field", CryptoException::class.java) { renew(signed(JsonObject(cert + (field to value)))) }
            // Authority-signed pure role downgrades are a Rust policy capability, not membership smuggling.
            // The Android authenticated-role binding rejects this certificate for the unchanged manager actor.
            val downgrade = JsonObject(cert + ("admin" to JsonPrimitive(false)))
            assertTrue(renew(signed(downgrade))["welcome"] is JsonNull)
            val actor = gov.taskmgmt.app.network.Identity(cert["user_id"]!!.jsonPrimitive.content, managerId, "test", "manager")
            assertThrows(IllegalArgumentException::class.java) { RenewalRules.self(actor, downgrade, cert["mls_key"]!!.jsonPrimitive.content, "") }
            val revoked = CryptoCore.call("authority.sign_revocations", "secret" to secret, "seq" to 1, "revoked" to listOf(managerId))
            val revokedIdentity = CryptoCore.call("identity.revocations", "key" to one, "identity" to manager.first.bytes("identity"), "signed" to revoked.bytes("signed"))
            assertThrows(CryptoException::class.java) { renew(signed(cert), revokedIdentity.bytes("identity")) }
            val wait = (expires * 1000 - System.currentTimeMillis()).coerceAtLeast(0) + 1200
            Thread.sleep(wait) // Bounded wait for a genuinely expired leaf; no fake clock.
            assertThrows(CryptoException::class.java) { CryptoCore.call("group.encrypt", "key" to one, "identity" to manager.first.bytes("identity"), "group_id" to gid, "group" to group.bytes("group"), "plaintext" to "expired".toByteArray(), "aad" to byteArrayOf()) }
            val renewal = renew(signed(cert))
            assertTrue(renewal["welcome"] is JsonNull); assertEquals(1, renewal["base_epoch"]!!.jsonPrimitive.int)
            vault.save(scope, buildJsonObject { put("identity", renewal.getValue("identity")); put("group", renewal.getValue("group")); put("commit", renewal.getValue("commit")) })
            val durable = vault.load(scope)!!
            assertEquals(renewal.getValue("identity"), durable["identity"]); assertEquals(renewal.getValue("group"), durable["group"])
            assertThrows(CryptoException::class.java) { CryptoCore.call("group.encrypt", "key" to one, "identity" to renewal.bytes("identity"), "group_id" to gid, "group" to renewal.bytes("group"), "plaintext" to "pending".toByteArray(), "aad" to byteArrayOf()) }
            val merged = CryptoCore.call("group.merge", "key" to one, "identity" to renewal.bytes("identity"), "group_id" to gid, "group" to renewal.bytes("group"))
            val accepted = CryptoCore.call("group.process", "key" to two, "identity" to peer.bytes("identity"), "group_id" to gid, "group" to peer.bytes("group"), "message" to renewal.bytes("commit"))
            assertEquals("commit", accepted.string("kind")); assertEquals(2, accepted["epoch"]!!.jsonPrimitive.int)
            val id = UUID.randomUUID().toString(); val aad = MessageContext.aad(task, "CHAT", id)
            val payload = buildJsonObject { put("type", "chat.message"); put("taskId", task); put("channel", "CHAT"); put("messageId", id); put("text", "after genuine expired-leaf renewal"); put("replyTo", JsonNull) }
            val encrypted = CryptoCore.call("group.encrypt", "key" to one, "identity" to renewal.bytes("identity"), "group_id" to gid, "group" to merged.bytes("group"), "plaintext" to payload.toString().toByteArray(), "aad" to aad)
            val processed = CryptoCore.call("group.process", "key" to two, "identity" to peer.bytes("identity"), "group_id" to gid, "group" to accepted.bytes("group"), "message" to encrypted.bytes("message"), "expected_aad" to aad)
            assertEquals(payload, AuthenticatedPacket.payload(processed, task, "CHAT", id, 2, managerId, phoneId, encrypted.string("message"), null))
        } finally { secret.fill(0); one.fill(0); two.fill(0); vault.writableDatabase.delete("vault", "scope=?", arrayOf(scope)); vault.close() }
    }
}
