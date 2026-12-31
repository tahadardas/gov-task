package gov.taskmgmt.app.data

import android.content.Context
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import androidx.core.content.res.ResourcesCompat
import gov.taskmgmt.app.R
import gov.taskmgmt.app.network.ReportMetadata
import java.io.File
import java.io.OutputStream
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import java.io.ByteArrayOutputStream
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec
import java.security.KeyStore
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile

data class ReportArtifact(val file: File, val format: String, val scope: String)

/** Native PDF/standard OOXML. All documents stay private; no server financial math or share/gallery intent. */
object ReportExport {
    fun rows(report: ReportMetadata): List<Pair<String, String>> = listOf("Period" to report.period, "Start (server/Damascus bounds)" to report.start,
        "End" to report.end, "Opening" to report.opening.toString(), "New" to report.newTasks.toString(), "Closed" to report.closed.toString(),
        "Cancelled" to report.cancelled.toString(), "Closing" to report.closing.toString(), "Due" to report.due.toString(), "Overdue" to report.overdue.toString(),
        "Unacknowledged" to report.unacknowledged.toString(), "Open obstacles" to report.openObstacles.toString())
    fun create(context: Context, report: ReportMetadata, format: String, scope: String): ReportArtifact {
        require(format in setOf("pdf", "xlsx"))
        val dir = File(context.noBackupFilesDir, "encrypted-reports").apply { mkdirs() }
        require((dir.listFiles()?.size ?: 0) < 100) { "Private report archive is full; delete a selected report before generating more." }
        val file = File(dir, "report-${UUID.randomUUID()}.$format.sealed")
        val plain = ByteArrayOutputStream().also { if (format == "pdf") pdf(context, rows(report), it) else xlsx(rows(report), it) }.toByteArray()
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, reportKey(context)); updateAAD("$scope:${file.name}".toByteArray()) }
            val blob = cipher.iv + cipher.doFinal(plain)
            val atomic = AtomicFile(file); val output = atomic.startWrite()
            try { output.write(blob); atomic.finishWrite(output) } catch (error: Exception) { atomic.failWrite(output); throw error }
            return ReportArtifact(file, format, scope)
        } catch (error: Exception) { file.delete(); throw error }
        finally { plain.fill(0) }
    }
    private fun reportKey(context: Context): SecretKey {
        val alias = "gov.taskmgmt.reports.v1"
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keys.getKey(alias, null) as? SecretKey)?.let { return it }
        require(File(context.noBackupFilesDir, "encrypted-reports").listFiles().isNullOrEmpty()) { "Report archive key unavailable." }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    fun preview(context: Context, artifact: ReportArtifact, scope: String): File {
        require(artifact.scope == scope)
        val blob = artifact.file.readBytes(); require(blob.size in 29..4 * 1024 * 1024)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, reportKey(context), GCMParameterSpec(128, blob.copyOfRange(0, 12))); updateAAD("$scope:${artifact.file.name}".toByteArray())
        }
        val plain = cipher.doFinal(blob.copyOfRange(12, blob.size))
        val dir = File(context.cacheDir, "private-reports").apply { mkdirs() }
        val file = File(dir, artifact.file.name.removeSuffix(".sealed"))
        try { file.writeBytes(plain); return file } finally { plain.fill(0) }
    }
    fun restore(context: Context, filename: String, format: String, scope: String): ReportArtifact {
        require(format in setOf("pdf", "xlsx") && filename.matches(Regex("report-[a-f0-9-]{36}\\.$format\\.sealed")))
        return ReportArtifact(File(context.noBackupFilesDir, "encrypted-reports/$filename"), format, scope)
    }
    fun clear(context: Context) { File(context.cacheDir, "private-reports").listFiles()?.filter { it.name.matches(Regex("report-[a-f0-9-]{36}\\.(pdf|xlsx)")) }?.forEach { it.delete() } }
    private fun pdf(context: Context, rows: List<Pair<String, String>>, output: OutputStream) {
        val pdf = PdfDocument()
        try {
            val page = pdf.startPage(PdfDocument.PageInfo.Builder(595, 842, 1).create())
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 13f; typeface = ResourcesCompat.getFont(context, R.font.noto_sans_arabic) }
            page.canvas.drawText("تقرير خاص — بيانات وصفية مصرح بها", 40f, 50f, paint)
            rows.forEachIndexed { index, row -> page.canvas.drawText("${row.first}: ${row.second}", 40f, 90f + index * 34f, paint) }
            page.canvas.drawText("No financial totals inferred; no proof of printing.", 40f, 800f, paint)
            pdf.finishPage(page); pdf.writeTo(output)
        } finally { pdf.close() }
    }
    private fun xml(value: String): String = value.filter { it == '\n' || it == '\t' || it >= ' ' }.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&apos;")
    fun xlsx(rows: List<Pair<String, String>>, output: OutputStream) {
        ZipOutputStream(output).use { zip ->
            fun entry(name: String, value: String) { zip.putNextEntry(ZipEntry(name)); zip.write(value.toByteArray(Charsets.UTF_8)); zip.closeEntry() }
            entry("[Content_Types].xml", """<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>""")
            entry("_rels/.rels", """<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>""")
            entry("xl/workbook.xml", """<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>""")
            entry("xl/_rels/workbook.xml.rels", """<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>""")
            val data = rows.mapIndexed { index, row -> """<row r="${index + 1}"><c r="A${index + 1}" t="inlineStr"><is><t xml:space="preserve">${xml(row.first)}</t></is></c><c r="B${index + 1}" t="inlineStr"><is><t xml:space="preserve">${xml(row.second)}</t></is></c></row>""" }.joinToString("")
            // Inline strings preserve exact Long/decimal text and prevent spreadsheet formula injection.
            entry("xl/worksheets/sheet1.xml", """<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><sheetData>$data</sheetData></worksheet>""")
        }
    }
}
