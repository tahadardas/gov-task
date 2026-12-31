package gov.taskmgmt.app

import android.util.Base64
import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.core.crypto.Tma2
import gov.taskmgmt.app.core.crypto.NativeAttachments
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File

/** Explicit test-only private fixtures; contains disposable test keys, never production state. */
class Tma2InteropTest {
    @Test fun wasmToJcaAndJcaToWasm() {
        Tma2InteropHarness.run(false)
    }
}

class NativeTma2InteropTest {
    @Test fun wasmToRustJniAndRustJniToWasm() {
        Tma2InteropHarness.run(true)
    }
}

private object Tma2InteropHarness {
    fun run(native: Boolean) {
        val dir = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "tma2-test")
        val fixtures = Json.parseToJsonElement(File(dir, "in.json").readText()).jsonObject["items"]!!.jsonArray
        val outputs = fixtures.mapIndexed { index, fixture ->
            val f = fixture.jsonObject
            verifyInput(dir, index, f, native)
            createReply(dir, index, f, native)
        }
        val aad = "boundary-negative".toByteArray()
        assertThrows(Exception::class.java) { if (native) NativeAttachments.seal(ByteArray(Tma2.MAX_PLAINTEXT + 1), aad) else Tma2.seal(ByteArray(Tma2.MAX_PLAINTEXT + 1), aad) }
        assertThrows(Exception::class.java) { if (native) NativeAttachments.open(ByteArray(32), ByteArray(Tma2.MAX_ENVELOPE + 1), aad) else Tma2.open(ByteArray(32), ByteArray(Tma2.MAX_ENVELOPE + 1), aad) }
        File(dir, "out.json").writeText(buildJsonObject { put("engine", if (native) "Rust JNI" else "JCA reference"); put("oversizeRejected", true); put("items", JsonArray(outputs)) }.toString())
    }
    private fun verifyInput(dir: File, index: Int, f: JsonObject, native: Boolean) {
            fun binary(name: String) = Base64.decode(f[name]!!.jsonPrimitive.content, Base64.NO_WRAP)
            val size = f["size"]!!.jsonPrimitive.int; val aad = binary("aad"); val key = binary("key")
            val name = f["sealedFile"]!!.jsonPrimitive.content
            require(name == "case-$index-wasm.bin")
            val sealed = File(dir, name).readBytes()
            fun open(k: ByteArray, data: ByteArray, context: ByteArray) = if (native) NativeAttachments.open(k, data, context) else Tma2.open(k, data, context)
            val opened = open(key, sealed, aad)
            try { assertEquals(size, opened.size); for (i in opened.indices) check(opened[i] == (i % 251).toByte()) { "Decoded fixture mismatch" } } finally { opened.fill(0) }
            assertThrows(Exception::class.java) { open(key, sealed, aad + 0) }
            assertThrows(Exception::class.java) { open(ByteArray(32), sealed, aad) }
            assertThrows(Exception::class.java) { open(key, sealed.copyOf(sealed.size - 1), aad) }
            for (index in listOf(0, 4, 11, 18, 19, sealed.lastIndex)) {
                val bad = sealed.clone(); bad[index] = (bad[index].toInt() xor 1).toByte()
                assertThrows(Exception::class.java) { open(key, bad, aad) }
            }
            if (size > Tma2.CHUNK * 2) {
                val bad = sealed.clone(); val stride = Tma2.CHUNK + 16
                sealed.copyInto(bad, 19, 19 + stride, 19 + stride * 2)
                sealed.copyInto(bad, 19 + stride, 19, 19 + stride)
                assertThrows(Exception::class.java) { open(key, bad, aad) }
            }
            key.fill(0)
    }
    private fun createReply(dir: File, index: Int, f: JsonObject, native: Boolean): JsonObject {
            val plain = ByteArray(f["size"]!!.jsonPrimitive.int) { (it % 251).toByte() }
            val aad = Base64.decode(f["aad"]!!.jsonPrimitive.content, Base64.NO_WRAP)
            val reply = if (native) NativeAttachments.seal(plain, aad) else Tma2.seal(plain, aad)
            File(dir, "case-$index-jca.bin").writeBytes(reply.envelope)
            return try { buildJsonObject {
                put("key", Base64.encodeToString(reply.key, Base64.NO_WRAP))
            } } finally { reply.key.fill(0); reply.envelope.fill(0); plain.fill(0) }
    }
}
