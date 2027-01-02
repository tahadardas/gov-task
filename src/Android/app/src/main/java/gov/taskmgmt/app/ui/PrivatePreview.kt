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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.ui.Alignment
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** App-private, bounded image/PdfRenderer preview. No external viewer or file-sharing intent. */
@Composable
fun PrivatePreview(file: File, mime: String, close: () -> Unit) {
    if (mime.startsWith("audio/")) { VoicePreview(file, close); return }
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

/** Plays a decrypted voice note from app-private storage: play/pause, seek, and 1×/1.5×/2× speed. */
@Composable
fun VoicePreview(file: File, close: () -> Unit) {
    val player = remember(file) { android.media.MediaPlayer() }
    var playing by remember(file) { mutableStateOf(false) }
    var position by remember(file) { mutableIntStateOf(0) }
    var duration by remember(file) { mutableIntStateOf(0) }
    var speed by remember(file) { mutableFloatStateOf(1f) }
    var error by remember(file) { mutableStateOf(false) }
    DisposableEffect(file) {
        try {
            player.setDataSource(file.absolutePath); player.prepare(); duration = player.duration
            player.setOnCompletionListener { playing = false; position = 0; player.seekTo(0) }
        } catch (_: Exception) { error = true }
        onDispose { runCatching { player.stop() }; player.release() }
    }
    LaunchedEffect(playing) { while (playing) { position = player.currentPosition; delay(200) } }
    fun format(ms: Int) = "${ms / 60000}:${(ms / 1000 % 60).toString().padStart(2, '0')}"
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(onClick = { runCatching { player.stop() }; close() }) { Text("إغلاق الرسالة الصوتية") }
        if (error) Text("تعذر تشغيل الرسالة الصوتية بأمان.")
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(enabled = !error, onClick = {
                if (playing) { player.pause(); playing = false }
                else { player.start(); playing = true }
            }) { Icon(if (playing) Icons.Outlined.Pause else Icons.Outlined.PlayArrow, contentDescription = if (playing) "إيقاف مؤقت" else "تشغيل") }
            Slider(value = position.toFloat(), onValueChange = { position = it.toInt() }, onValueChangeFinished = { player.seekTo(position) },
                valueRange = 0f..maxOf(1, duration).toFloat(), modifier = Modifier.weight(1f))
            Text("${format(position)} / ${format(duration)}")
        }
        OutlinedButton(onClick = {
            speed = when (speed) { 1f -> 1.5f; 1.5f -> 2f; else -> 1f }
            runCatching { player.playbackParams = android.media.PlaybackParams().setSpeed(speed) }
        }) { Text("سرعة التشغيل ${if (speed % 1f == 0f) speed.toInt() else speed}×") }
    }
}
