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

/** Real retained Rust/JNA MLS, not a mock API. Test-only authority secret never persisted or logged. */
class NativeOperationalTest {
    @Test fun currentAuthorityCertificateAndSignedRevocationRemoval() {
        val managerKey = ByteArray(32).also(SecureRandom()::nextBytes); val phoneKey = ByteArray(32).also(SecureRandom()::nextBytes)
        val authority = CryptoCore.call("authority.generate"); val secret = authority.bytes("secret")
        val managerDevice = UUID.randomUUID().toString(); val phoneDevice = UUID.randomUUID().toString()
        val gid = MessageContext.group(UUID.randomUUID().toString(), "CHAT")
        try {
            fun enroll(key: ByteArray, device: String, admin: Boolean): JsonObject {
                val created = CryptoCore.call("identity.create", "key" to key)
                val cert = buildJsonObject { put("device_id", device); put("user_id", UUID.randomUUID().toString()); put("username", "test-device"); put("admin", admin); put("managed", false)
                    put("mls_key", created.string("mls_key")); put("auth_key", ""); put("issued_at", Instant.now().epochSecond); put("expires_at", Instant.now().plusSeconds(3600).epochSecond) }
                val signed = CryptoCore.call("authority.sign_cert", "secret" to secret, "cert" to cert)
                assertEquals(cert, CryptoCore.call("cert.verify", "authority" to authority.bytes("public"), "credential" to signed.bytes("credential"))["cert"])
                assertThrows(CryptoException::class.java) { CryptoCore.call("cert.verify", "authority" to ByteArray(32), "credential" to signed.bytes("credential")) }
                return CryptoCore.call("identity.enroll", "key" to key, "identity" to created.bytes("identity"), "authority" to authority.bytes("public"), "credential" to signed.bytes("credential"))
            }
            var manager = enroll(managerKey, managerDevice, true)
            val phone = enroll(phoneKey, phoneDevice, false)
            val packages = CryptoCore.call("identity.key_packages", "key" to phoneKey, "identity" to phone.bytes("identity"), "count" to 1)
            val initial = CryptoCore.call("group.create", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid)
            val add = CryptoCore.call("group.commit", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid, "group" to initial.bytes("group"), "add" to packages["key_packages"]!!.jsonArray, "remove" to emptyList<String>())
            val group = CryptoCore.call("group.merge", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid, "group" to add.bytes("group"))
            val joined = CryptoCore.call("group.join", "key" to phoneKey, "identity" to packages.bytes("identity"), "group_id" to gid, "welcome" to add.bytes("welcome"))
            val revocations = CryptoCore.call("authority.sign_revocations", "secret" to secret, "seq" to 1, "revoked" to listOf(phoneDevice))
            manager = CryptoCore.call("identity.revocations", "key" to managerKey, "identity" to manager.bytes("identity"), "signed" to revocations.bytes("signed"))
            assertEquals(1, manager["seq"]!!.jsonPrimitive.int)
            val rollback = CryptoCore.call("authority.sign_revocations", "secret" to secret, "seq" to 0, "revoked" to emptyList<String>())
            assertThrows(CryptoException::class.java) { CryptoCore.call("identity.revocations", "key" to managerKey, "identity" to manager.bytes("identity"), "signed" to rollback.bytes("signed")) }
            val removal = CryptoCore.call("group.commit", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid, "group" to group.bytes("group"), "add" to emptyList<String>(), "remove" to listOf(phoneDevice))
            val merged = CryptoCore.call("group.merge", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid, "group" to removal.bytes("group"))
            val removed = CryptoCore.call("group.process", "key" to phoneKey, "identity" to joined.bytes("identity"), "group_id" to gid, "group" to joined.bytes("group"), "message" to removal.bytes("commit"))
            assertTrue(removed["self_removed"]!!.jsonPrimitive.boolean)
            val encrypted = CryptoCore.call("group.encrypt", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid, "group" to merged.bytes("group"), "plaintext" to "after removal".toByteArray(), "aad" to "test-only".toByteArray())
            assertThrows(CryptoException::class.java) { CryptoCore.call("group.process", "key" to phoneKey, "identity" to joined.bytes("identity"), "group_id" to gid, "group" to removed.bytes("group"), "message" to encrypted.bytes("message")) }
        } finally { managerKey.fill(0); phoneKey.fill(0); secret.fill(0) }
    }

    @Test fun durableStateBeforeTransmitAndCommitPacketRejection() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = EncryptedVault(context); val scope = vault.scope("https://test.example", UUID.randomUUID().toString(), UUID.randomUUID().toString())
        val managerKey = ByteArray(32).also(SecureRandom()::nextBytes); val phoneKey = ByteArray(32).also(SecureRandom()::nextBytes)
        val authority = CryptoCore.call("authority.generate"); val secret = authority.bytes("secret")
        val task = UUID.randomUUID().toString(); val gid = MessageContext.group(task, "CHAT"); val id = UUID.randomUUID().toString()
        try {
            fun identity(key: ByteArray, device: String, admin: Boolean): JsonObject {
                val created = CryptoCore.call("identity.create", "key" to key)
                val cert = buildJsonObject { put("device_id", device); put("user_id", "user-$device"); put("username", device); put("admin", admin); put("managed", false)
                    put("mls_key", created.string("mls_key")); put("auth_key", ""); put("issued_at", Instant.now().epochSecond); put("expires_at", Instant.now().plusSeconds(3600).epochSecond) }
                val signed = CryptoCore.call("authority.sign_cert", "secret" to secret, "cert" to cert)
                return CryptoCore.call("identity.enroll", "key" to key, "identity" to created.bytes("identity"), "authority" to authority.bytes("public"), "credential" to signed.bytes("credential"))
            }
            val manager = identity(managerKey, "manager-pc", true)
            var phone = identity(phoneKey, "android-phone", false)
            val packages = CryptoCore.call("identity.key_packages", "key" to phoneKey, "identity" to phone.bytes("identity"), "count" to 1)
            phone = packages
            var group = CryptoCore.call("group.create", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid)
            val add = CryptoCore.call("group.commit", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid, "group" to group.bytes("group"), "add" to packages["key_packages"]!!.jsonArray, "remove" to emptyList<String>())
            group = CryptoCore.call("group.merge", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid, "group" to add.bytes("group"))
            val joined = CryptoCore.call("group.join", "key" to phoneKey, "identity" to phone.bytes("identity"), "group_id" to gid, "welcome" to add.bytes("welcome"))
            val payload = buildJsonObject { put("type", "chat.message"); put("taskId", task); put("channel", "CHAT"); put("messageId", id); put("text", "private operational proof"); put("replyTo", JsonNull) }
            val encrypted = CryptoCore.call("group.encrypt", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid, "group" to group.bytes("group"), "plaintext" to payload.toString().toByteArray(), "aad" to MessageContext.aad(task, "CHAT", id))
            vault.save(scope, buildJsonObject { put("group", encrypted.getValue("group")); put("ciphertext", encrypted.getValue("message")); put("ownPayload", payload); put("cursor", 0) })
            assertEquals(encrypted.getValue("group"), vault.load(scope)!!["group"])
            val received = CryptoCore.call("group.process", "key" to phoneKey, "identity" to joined.bytes("identity"), "group_id" to gid, "group" to joined.bytes("group"), "message" to encrypted.bytes("message"))
            assertEquals(payload, AuthenticatedPacket.payload(received, task, "CHAT", id, 1, "manager-pc", "android-phone", encrypted.string("message"), null))
            val original = received.string("group")
            val commit = CryptoCore.call("group.commit", "key" to managerKey, "identity" to manager.bytes("identity"), "group_id" to gid, "group" to encrypted.bytes("group"), "add" to emptyList<String>(), "remove" to emptyList<String>())
            val processedCommit = CryptoCore.call("group.process", "key" to phoneKey, "identity" to joined.bytes("identity"), "group_id" to gid, "group" to received.bytes("group"), "message" to commit.bytes("commit"))
            assertEquals("commit", processedCommit.string("kind"))
            assertThrows(Exception::class.java) { AuthenticatedPacket.payload(processedCommit, task, "CHAT", id, 2, "manager-pc", "android-phone", commit.string("commit"), null) }
            assertEquals(original, received.string("group")) // Caller still owns the untouched sealed state copy.
            assertEquals(0, vault.load(scope)!!["cursor"]!!.jsonPrimitive.int)
        } finally { managerKey.fill(0); phoneKey.fill(0); secret.fill(0); vault.writableDatabase.delete("vault", "scope=?", arrayOf(scope)); vault.close() }
    }
}
