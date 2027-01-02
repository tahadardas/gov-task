package gov.taskmgmt.app.core.audio

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers

/**
 * Mono 16-bit PCM capture held in memory only. Nothing touches external storage; the PCM buffer is
 * wiped when the recording ends, and the WAV returned to the caller is wiped after it is sealed.
 */
class VoiceRecorder {
    private var record: AudioRecord? = null
    private var job: Job? = null
    private val samples = ShortArray(MAX_SAMPLES)
    @Volatile private var count = 0

    val elapsedSeconds: Int get() = count / SAMPLE_RATE
    val isRecording: Boolean get() = record != null

    /** Returns false when no usable microphone path exists; the caller must not fake a recording. */
    @SuppressLint("MissingPermission")
    fun start(scope: CoroutineScope): Boolean {
        if (record != null) return true
        val minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (minimum <= 0) return false
        val audio = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, minimum * 2)
        if (audio.state != AudioRecord.STATE_INITIALIZED) { audio.release(); return false }
        count = 0
        record = audio
        audio.startRecording()
        job = scope.launch(Dispatchers.IO) {
            val buffer = ShortArray(1024)
            while (isActive && count < MAX_SAMPLES) {
                val read = audio.read(buffer, 0, buffer.size)
                if (read <= 0) break
                val take = minOf(read, MAX_SAMPLES - count)
                System.arraycopy(buffer, 0, samples, count, take)
                count += take
            }
            buffer.fill(0)
        }
        return true
    }

    /** Stops capture and returns the WAV, or null when the take is shorter than half a second. */
    suspend fun stop(): ByteArray? {
        val audio = record ?: return null
        job?.cancelAndJoin()
        job = null
        runCatching { audio.stop() }
        audio.release()
        record = null
        val captured = count
        val wav = if (captured >= SAMPLE_RATE / 2) wav(captured) else null
        samples.fill(0)
        count = 0
        return wav
    }

    /** Discards the current recording synchronously (used when leaving the screen or locking the app). */
    fun abandon() {
        job?.cancel(); job = null
        record?.let { runCatching { it.stop() }; it.release() }
        record = null
        samples.fill(0); count = 0
    }

    /** Standard 44-byte RIFF/WAVE header for mono 16-bit PCM at [SAMPLE_RATE]. */
    private fun wav(sampleCount: Int): ByteArray {
        val dataSize = sampleCount * 2
        val out = ByteBuffer.allocate(44 + dataSize).order(ByteOrder.LITTLE_ENDIAN)
        out.put("RIFF".toByteArray(Charsets.US_ASCII)); out.putInt(36 + dataSize); out.put("WAVE".toByteArray(Charsets.US_ASCII))
        out.put("fmt ".toByteArray(Charsets.US_ASCII)); out.putInt(16); out.putShort(1); out.putShort(1)
        out.putInt(SAMPLE_RATE); out.putInt(SAMPLE_RATE * 2); out.putShort(2); out.putShort(16)
        out.put("data".toByteArray(Charsets.US_ASCII)); out.putInt(dataSize)
        for (i in 0 until sampleCount) out.putShort(samples[i])
        return out.array()
    }

    companion object {
        const val SAMPLE_RATE = 16_000
        const val MAX_SECONDS = 60
        private const val MAX_SAMPLES = SAMPLE_RATE * MAX_SECONDS
    }
}
