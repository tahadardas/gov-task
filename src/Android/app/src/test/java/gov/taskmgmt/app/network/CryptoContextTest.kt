package gov.taskmgmt.app.network

import gov.taskmgmt.app.core.crypto.MessageContext
import gov.taskmgmt.app.core.crypto.Tma2
import org.junit.Assert.*
import org.junit.Test

class CryptoContextTest {
    private val task = "f7fbb89f-76f7-4e95-bb59-9ef7d23f3d16"
    private val id = "2ef49680-52e6-4e49-8d15-22fc945c2a7f"
    @Test fun exactJsonContextAndNoRestricted() {
        assertEquals("$task:CHAT", MessageContext.group(task, "CHAT"))
        assertEquals("[1,\"$task\",\"CHAT\",\"$id\"]", MessageContext.aad(task, "CHAT", id).toString(Charsets.UTF_8))
        assertEquals("[2,\"$task\",\"WORK\",\"$id\"]", MessageContext.fileAad(task, "WORK", id).toString(Charsets.UTF_8))
        assertThrows(IllegalArgumentException::class.java) { MessageContext.group(task, "RESTRICTED") }
    }
    @Test fun tma2BoundariesAndAuthentication() {
        val aad = MessageContext.fileAad(task, "CHAT", id)
        for (size in listOf(0, 1, 65536, 65537, 131073)) {
            val plain = ByteArray(size) { (it % 251).toByte() }
            val sealed = Tma2.seal(plain, aad)
            assertArrayEquals(plain, Tma2.open(sealed.key, sealed.envelope, aad))
            assertThrows(Exception::class.java) { Tma2.open(sealed.key, sealed.envelope, aad + 0) }
            assertThrows(Exception::class.java) { Tma2.open(ByteArray(32), sealed.envelope, aad) }
            assertThrows(Exception::class.java) { Tma2.open(sealed.key, sealed.envelope.dropLast(1).toByteArray(), aad) }
            for (index in listOf(0, 4, 11, 18, 19, sealed.envelope.lastIndex)) {
                val mutated = sealed.envelope.clone(); mutated[index] = (mutated[index].toInt() xor 1).toByte()
                assertThrows(Exception::class.java) { Tma2.open(sealed.key, mutated, aad) }
            }
            sealed.key.fill(0)
        }
        assertEquals(26_207_981, Tma2.MAX_PLAINTEXT)
    }
}
