package gov.taskmgmt.app.network

import gov.taskmgmt.app.data.AuditVerification
import gov.taskmgmt.app.data.ReportExport
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.ByteArrayInputStream
import java.util.zip.ZipInputStream
import java.security.MessageDigest
import java.util.Base64

class ReportSafetyTest {
    @Test fun xlsxIsStandardArchiveAndStringsCannotBecomeFormulas() {
        val bytes = ByteArrayOutputStream().also { ReportExport.xlsx(listOf("Label & <tag>" to "=SUM(A1:A2)", "Exact" to "999999999999.99"), it) }.toByteArray()
        val entries = mutableMapOf<String, String>()
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip -> while (true) { val entry = zip.nextEntry ?: break; entries[entry.name] = zip.readBytes().toString(Charsets.UTF_8) } }
        assertTrue(entries.containsKey("[Content_Types].xml")); assertTrue(entries.containsKey("xl/workbook.xml"))
        val sheet = entries.getValue("xl/worksheets/sheet1.xml")
        assertTrue(sheet.contains("Label &amp; &lt;tag&gt;")); assertTrue(sheet.contains("t=\"inlineStr\"")); assertFalse(sheet.contains("<f>"))
        assertTrue(sheet.contains("999999999999.99"))
    }
    @Test fun auditSegmentChecksContinuityButNeverClaimsExternalTrust() {
        val previous = ByteArray(32); val payload = "{\"action\":\"test\"}"
        val hash = MessageDigest.getInstance("SHA-256").digest(previous + payload.toByteArray())
        val row = AuditItem(1, null, "test", "task", null, "2027-01-01T00:00:00Z", Base64.getEncoder().encodeToString(previous), Base64.getEncoder().encodeToString(hash), payload)
        assertTrue(AuditVerification.segment(listOf(row)))
        assertFalse(AuditVerification.segment(listOf(row.copy(canonicalPayload = payload + " "))))
        assertFalse(AuditVerification.segment(listOf(row.copy(previousHash = null))))
        assertFalse(AuditVerification.segment(emptyList()))
    }
}
