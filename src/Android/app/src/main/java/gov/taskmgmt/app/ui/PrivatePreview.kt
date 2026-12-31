package gov.taskmgmt.app.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** App-private, bounded image/PdfRenderer preview. No external viewer or file-sharing intent. */
@Composable
fun PrivatePreview(file: File, mime: String, close: () -> Unit) {
    var bitmap by remember(file) { mutableStateOf<Bitmap?>(null) }
    var page by remember(file) { mutableIntStateOf(0) }
    var count by remember(file) { mutableIntStateOf(1) }
    var error by remember(file) { mutableStateOf(false) }
    LaunchedEffect(file, page) {
        try {
            val rendered = withContext(Dispatchers.Default) {
                if (mime == "application/pdf") ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                    PdfRenderer(fd).use { renderer ->
                        require(renderer.pageCount in 1..1000 && page in 0 until renderer.pageCount)
                        renderer.openPage(page).use { pdf ->
                            require(pdf.width > 0 && pdf.height > 0)
                            val scale = minOf(1280.0 / pdf.width, 2048.0 / pdf.height)
                            val result = Bitmap.createBitmap(maxOf(1, (pdf.width * scale).toInt()), maxOf(1, (pdf.height * scale).toInt()), Bitmap.Config.ARGB_8888)
                            result.eraseColor(android.graphics.Color.WHITE)
                            pdf.render(result, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                            result to renderer.pageCount
                        }
                    }
                } else {
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeFile(file.absolutePath, bounds)
                    require(bounds.outWidth in 1..8192 && bounds.outHeight in 1..8192 && bounds.outWidth.toLong() * bounds.outHeight <= 16_000_000L)
                    var sample = 1
                    while (bounds.outWidth / sample > 1280 || bounds.outHeight / sample > 2048) sample *= 2
                    (BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample }) ?: error("Invalid image")) to 1
                }
            }
            bitmap = rendered.first; count = rendered.second
        } catch (_: Exception) { error = true }
    }
    DisposableEffect(bitmap) { val current = bitmap; onDispose { current?.recycle() } }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(onClick = close) { Text("إغلاق الملف الخاص") }
        if (error) Text("تعذر عرض الملف بأمان.")
        bitmap?.let { Image(it.asImageBitmap(), "معاينة خاصة", Modifier.fillMaxWidth().heightIn(max = 640.dp)) }
        if (mime == "application/pdf") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { page-- }, enabled = page > 0) { Text("السابق") }
            Text("${page + 1} / $count")
            OutlinedButton(onClick = { page++ }, enabled = page + 1 < count) { Text("التالي") }
        }
    }
}
