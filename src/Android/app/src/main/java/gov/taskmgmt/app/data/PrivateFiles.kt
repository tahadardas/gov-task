package gov.taskmgmt.app.data

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.AtomicFile
import gov.taskmgmt.app.core.crypto.Tma2
import java.io.File
import java.security.MessageDigest

/** No public storage, gallery, sharing intents, or caller-controlled filesystem paths. */
class PrivateFiles(private val context: Context) {
    private val encrypted = File(context.noBackupFilesDir, "sealed-files").apply { mkdirs() }
    private val previews = File(context.cacheDir, "verified-preview").apply { mkdirs() }
    private fun name(scope: String, id: String) = MessageDigest.getInstance("SHA-256").digest("$scope:$id".toByteArray()).joinToString("") { "%02x".format(it) }
    fun sealed(scope: String, id: String) = File(encrypted, name(scope, id) + ".tma2")
    fun writeSealed(scope: String, id: String, data: ByteArray) { atomic(sealed(scope, id), data) }
    private fun atomic(file: File, data: ByteArray) {
        val atomic = AtomicFile(file); val output = atomic.startWrite()
        try { output.write(data); atomic.finishWrite(output) } catch (error: Exception) { atomic.failWrite(output); throw error }
    }
    fun read(uri: Uri): Pair<String, ByteArray> {
        require(uri.scheme == "content") { "Import an explicitly selected document." }
        val displayName = context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else "document"
        } ?: "document"
        val name = displayName.replace(Regex("[\\\\/\\p{Cntrl}]"), "_").take(128)
        val bytes = context.contentResolver.openInputStream(uri)?.use { input -> java.io.ByteArrayOutputStream().use { output ->
            val buffer = ByteArray(65536)
            while (true) { val n = input.read(buffer); if (n < 0) break
                require(output.size() + n <= gov.taskmgmt.app.core.crypto.NativeAttachments.maximumPlaintext) { "File exceeds the safe native JSON/JNA memory budget (also bounded by the complete 25 MiB envelope)." }; output.write(buffer, 0, n)
            }
            output.toByteArray()
        } } ?: error("Cannot read the selected document.")
        return name to bytes
    }
    fun mime(bytes: ByteArray): String {
        require(bytes.isNotEmpty())
        fun starts(signature: ByteArray) = bytes.size >= signature.size && bytes.copyOfRange(0, signature.size).contentEquals(signature)
        val mime = when {
            starts(byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) -> "image/png"
            starts(byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte())) -> "image/jpeg"
            bytes.size >= 16 && bytes.copyOfRange(0, 4).toString(Charsets.US_ASCII) == "RIFF" && bytes.copyOfRange(8, 12).toString(Charsets.US_ASCII) == "WEBP" -> {
                require(bytes.copyOfRange(12, 16).toString(Charsets.US_ASCII) != "VP8X" || (bytes.size > 20 && bytes[20].toInt() and 2 == 0)) { "Animated WebP is not accepted." }
                "image/webp"
            }
            starts("%PDF-".toByteArray()) -> "application/pdf"
            // Only the exact PCM layout this app records: RIFF/WAVE, fmt=PCM, mono, 16-bit.
            bytes.size >= 44 && bytes.copyOfRange(0, 4).toString(Charsets.US_ASCII) == "RIFF" && bytes.copyOfRange(8, 16).toString(Charsets.US_ASCII) == "WAVEfmt " &&
                bytes[20].toInt() == 1 && bytes[21].toInt() == 0 && bytes[22].toInt() == 1 && bytes[23].toInt() == 0 && bytes[34].toInt() == 16 && bytes[35].toInt() == 0 -> "audio/wav"
            else -> error("Only validated PNG/JPEG/static WebP, PDF and PCM WAV files are supported.")
        }
        if (mime.startsWith("image/")) {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            require(bounds.outWidth in 1..8192 && bounds.outHeight in 1..8192 && bounds.outWidth.toLong() * bounds.outHeight <= 16_000_000L) { "Unsafe/invalid image dimensions." }
        }
        return mime
    }
    fun preview(scope: String, id: String, bytes: ByteArray, expectedMime: String): File {
        require(mime(bytes) == expectedMime) { "Decrypted file magic does not match its encrypted metadata." }
        val file = File(previews, name(scope, id) + ".preview")
        atomic(file, bytes)
        if (expectedMime == "application/pdf") {
            try { android.os.ParcelFileDescriptor.open(file, android.os.ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                android.graphics.pdf.PdfRenderer(fd).use { require(it.pageCount in 1..1000) { "Invalid/oversized PDF." } }
            } } catch (error: Exception) { file.delete(); throw error }
        }
        return file
    }
    fun clearPreviews() { previews.listFiles()?.filter { it.name.matches(Regex("[0-9a-f]{64}\\.preview(\\.bak|\\.new)?")) }?.forEach { it.delete() } }
}
