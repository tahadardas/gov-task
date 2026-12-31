package gov.taskmgmt.app

import androidx.test.platform.app.InstrumentationRegistry
import gov.taskmgmt.app.data.*
import gov.taskmgmt.app.network.ReportMetadata
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID
import java.io.ByteArrayOutputStream

class PrivateArtifactTest {
    @Test fun reportIsEncryptedAtRestAndPreviewPurgesOnLock() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val scope = UUID.randomUUID().toString()
        val report = ReportMetadata("daily", "2027-01-01T00:00:00Z", "2027-01-02T00:00:00Z", 1, 2, 3, 4, 5, 6, 7, 8, 9)
        val artifact = ReportExport.create(context, report, "pdf", scope)
        try {
            assertFalse(artifact.file.readBytes().take(5).toByteArray().contentEquals("%PDF-".toByteArray()))
            assertThrows(IllegalArgumentException::class.java) { ReportExport.preview(context, artifact, "wrong-scope") }
            val preview = ReportExport.preview(context, artifact, scope)
            android.os.ParcelFileDescriptor.open(preview, android.os.ParcelFileDescriptor.MODE_READ_ONLY).use { fd -> android.graphics.pdf.PdfRenderer(fd).use { assertEquals(1, it.pageCount) } }
            ReportExport.clear(context)
            assertFalse(preview.exists()); assertTrue(artifact.file.exists())
        } finally { artifact.file.delete(); ReportExport.clear(context) }
    }
    @Test fun privateImageMagicAndPreviewCleanup() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val files = PrivateFiles(context)
        val bitmap = android.graphics.Bitmap.createBitmap(16, 16, android.graphics.Bitmap.Config.ARGB_8888)
        val bytes = ByteArrayOutputStream().also { assertTrue(bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)) }.toByteArray()
        bitmap.recycle()
        assertEquals("image/png", files.mime(bytes))
        assertThrows(Exception::class.java) { files.mime("MZ executable".toByteArray()) }
        val preview = files.preview("test-scope", UUID.randomUUID().toString(), bytes, "image/png")
        assertTrue(preview.exists()); files.clearPreviews(); assertFalse(preview.exists())
    }
}
