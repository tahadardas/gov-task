package gov.taskmgmt.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.core.crypto.CryptoCore
import gov.taskmgmt.app.core.crypto.CryptoException
import gov.taskmgmt.app.core.crypto.b64
import gov.taskmgmt.app.core.crypto.bytes
import gov.taskmgmt.app.core.crypto.string
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Android side of the Windows/Android E2EE proof. Steps run one per process
 * (see tests/EndToEndTests/Test-CryptoInterop.ps1), so every step also proves
 * that MLS state survives a process restart. The state key is a throwaway test
 * key; the application wraps the real one with Android Keystore.
 */
@RunWith(AndroidJUnit4::class)
class InteropTest {
    private val dir = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "interop")
        .apply { mkdirs() }
    private val group = "task:interop:CHAT"

    private fun read(name: String) = File(dir, name).readBytes()
    private fun write(name: String, data: ByteArray) = File(dir, name).writeBytes(data)
    private fun input(): JsonObject = Json.parseToJsonElement(read("in.json").toString(Charsets.UTF_8)).jsonObject
    private fun output(vararg pairs: Pair<String, String>) =
        write("out.json", JsonObject(pairs.associate { it.first to JsonPrimitive(it.second) }).toString().toByteArray())

    private val key: ByteArray get() = read("state.key")
    private fun sha(data: ByteArray) = MessageDigest.getInstance("SHA-256").digest(data).b64()

    private fun process(message: ByteArray): JsonObject {
        val result = CryptoCore.call(
            "group.process", "key" to key, "identity" to read("identity.bin"),
            "group_id" to group, "group" to read("group.bin"), "message" to message,
        )
        write("group.bin", result.bytes("group"))
        return result
    }

    private fun plaintext(result: JsonObject) = result.bytes("plaintext").toString(Charsets.UTF_8)

    @Test
    fun step1_createIdentity() {
        dir.listFiles()?.filter { it.name != "in.json" }?.forEach { it.delete() }
        write("state.key", ByteArray(32).also { SecureRandom().nextBytes(it) })
        val created = CryptoCore.call("identity.create", "key" to key)
        write("identity.bin", created.bytes("identity"))
        output("mls_key" to created.string("mls_key"))
    }

    @Test
    fun step2_enroll() {
        val request = input()
        val enrolled = CryptoCore.call(
            "identity.enroll", "key" to key, "identity" to read("identity.bin"),
            "credential" to request.bytes("credential"), "authority" to request.bytes("authority"),
        )
        val packages = CryptoCore.call(
            "identity.key_packages", "key" to key, "identity" to enrolled.bytes("identity"), "count" to 1,
        )
        write("identity.bin", packages.bytes("identity"))
        output("key_package" to packages["key_packages"]!!.jsonArray[0].let { (it as JsonPrimitive).content })
    }

    @Test
    fun step3_joinReadReply() {
        val request = input()
        val joined = CryptoCore.call(
            "group.join", "key" to key, "identity" to read("identity.bin"),
            "group_id" to group, "welcome" to request.bytes("welcome"),
        )
        write("identity.bin", joined.bytes("identity"))
        write("group.bin", joined.bytes("group"))

        val result = process(request.bytes("message"))
        assertEquals("application", result.string("kind"))
        assertEquals("manager-pc", result["sender"]!!.jsonObject.string("device_id"))
        val body = Json.parseToJsonElement(plaintext(result)).jsonObject
        assertEquals("رسالة سرية تجريبية من الحاسوب", body.string("text"))

        // Image, PDF and voice attachments produced on Windows.
        for (name in listOf("image", "pdf", "voice")) {
            val info = body[name]!!.jsonObject
            val opened = CryptoCore.openAttachment(info.bytes("key"), request.bytes(name))
            assertEquals(name, info.string("sha256"), sha(opened))
        }

        val pdf = "%PDF-1.7 synthetic android document".toByteArray() + ByteArray(150_000) { it.toByte() }
        val (fileKey, sealed) = CryptoCore.sealAttachment(pdf)
        val reply = """{"text":"تم الاستلام من الهاتف","key":"${fileKey.b64()}","sha256":"${sha(pdf)}"}"""
        val encrypted = CryptoCore.call(
            "group.encrypt", "key" to key, "identity" to read("identity.bin"), "group_id" to group,
            "group" to read("group.bin"), "plaintext" to reply.toByteArray(), "aad" to "m2".toByteArray(),
        )
        // Persist before the message leaves the device.
        write("group.bin", encrypted.bytes("group"))
        output("message" to encrypted.string("message"), "attachment" to sealed.b64())
    }

    @Test
    fun step4_afterRestart() {
        val result = process(input().bytes("message"))
        assertEquals("رسالة بعد إعادة التشغيل", plaintext(result))
        output("text" to plaintext(result))
    }

    @Test
    fun step5_removed() {
        val request = input()
        val commit = process(request.bytes("commit"))
        assertTrue(commit["self_removed"].toString() == "true")
        var code = "decrypted"
        try {
            process(request.bytes("message"))
        } catch (e: CryptoException) {
            code = e.code
        }
        assertEquals("decrypt_failed", code)
        output("result" to code)
    }
}
