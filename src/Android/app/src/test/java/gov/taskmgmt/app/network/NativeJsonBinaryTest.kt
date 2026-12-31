package gov.taskmgmt.app.network

import gov.taskmgmt.app.core.crypto.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.util.Base64

class NativeJsonBinaryTest {
    @Test fun binaryJsonIsExactAndOperationBounded() {
        for (size in listOf(0, 1, 2, 3, 65537)) {
            val data = ByteArray(size) { (it % 251).toByte() }
            val request = Json.parseToJsonElement(NativeJsonBinary.input("attachment.seal", data, null, "context".toByteArray()).toString(Charsets.UTF_8)).jsonObject
            assertEquals("attachment.seal", request["op"]!!.jsonPrimitive.content)
            assertArrayEquals(data, Base64.getDecoder().decode(request["data"]!!.jsonPrimitive.content))
            val output = buildJsonObject { put("ok", true); put("version", 2); put("key", Base64.getEncoder().encodeToString(ByteArray(32))); put("data", Base64.getEncoder().encodeToString(data)) }.toString().toByteArray()
            assertArrayEquals(data, NativeJsonBinary.decode("attachment.seal", output).data)
        }
        assertEquals(34_952_536, NativeJsonBinary.encodedLength(Tma2.MAX_ENVELOPE))
        assertTrue(NativeJsonBinary.outputLimit("attachment.seal") < 36 * 1024 * 1024)
        assertThrows(Exception::class.java) { NativeJsonBinary.input("unknown", byteArrayOf(), null, byteArrayOf(1)) }
    }
}
