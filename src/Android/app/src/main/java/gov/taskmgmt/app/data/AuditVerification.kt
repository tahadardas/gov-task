package gov.taskmgmt.app.data

import gov.taskmgmt.app.network.AuditItem
import java.security.MessageDigest
import java.util.Base64

object AuditVerification {
    /** Segment integrity only. A server-supplied/null anchor never establishes external trust. */
    fun segment(items: List<AuditItem>): Boolean = runCatching {
        require(items.isNotEmpty())
        var last: ByteArray? = null; var id = -1L
        items.forEach { row ->
            require(row.id > id); id = row.id
            val previous = Base64.getDecoder().decode(row.previousHash ?: error("Legacy unchained row"))
            val hash = Base64.getDecoder().decode(row.eventHash ?: error("Legacy unchained row"))
            require(previous.size == 32 && hash.size == 32)
            last?.let { require(MessageDigest.isEqual(it, previous)) }
            require(MessageDigest.isEqual(hash, MessageDigest.getInstance("SHA-256").digest(previous + (row.canonicalPayload ?: error("No canonical payload")).toByteArray(Charsets.UTF_8))))
            last = hash
        }
    }.isSuccess
}
