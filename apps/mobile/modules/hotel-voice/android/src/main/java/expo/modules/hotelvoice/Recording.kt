package expo.modules.hotelvoice

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AudioEffect
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.SystemClock
import android.util.Base64
import java.io.File

/** 持续采音：16kHz 单声道，每 40 毫秒交出一段 */
internal class PcmMic {
  private var record: AudioRecord? = null
  private var thread: Thread? = null
  private var effects: List<AudioEffect> = emptyList()

  @Volatile
  private var running = false

  // 权限由 JS 侧先申请；没有权限时 AudioRecord 初始化失败，会走下面的报错
  @SuppressLint("MissingPermission")
  fun start(onChunk: (String) -> Unit) {
    stop()
    val minBytes = AudioRecord.getMinBufferSize(
      SAMPLE_RATE,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    )
    // 通话音源自带回声消除，播报时不容易把自己的声音当成客人说话
    val next = AudioRecord(
      MediaRecorder.AudioSource.VOICE_COMMUNICATION,
      SAMPLE_RATE,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
      maxOf(minBytes, CHUNK_BYTES * 8),
    )
    if (next.state != AudioRecord.STATE_INITIALIZED) {
      next.release()
      throw IllegalStateException("Microphone unavailable")
    }
    effects = listOfNotNull(
      if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(next.audioSessionId) else null,
      if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(next.audioSessionId) else null,
    ).onEach { it.enabled = true }
    next.startRecording()
    if (next.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
      releaseEffects()
      next.release()
      throw IllegalStateException("Microphone is in use")
    }
    record = next
    running = true
    thread = Thread({ readLoop(next, onChunk) }, "hotel-voice-mic").apply {
      priority = Thread.MAX_PRIORITY
      start()
    }
  }

  private fun readLoop(source: AudioRecord, onChunk: (String) -> Unit) {
    val buffer = ByteArray(CHUNK_BYTES)
    while (running) {
      var filled = 0
      while (running && filled < buffer.size) {
        val count = source.read(buffer, filled, buffer.size - filled)
        if (count < 0) return
        filled += count
      }
      if (running) onChunk(Base64.encodeToString(buffer, 0, filled, Base64.NO_WRAP))
    }
  }

  fun stop() {
    val current = record ?: return
    running = false
    record = null
    try {
      current.stop()
    } catch (_: IllegalStateException) {
      // 已经停了
    }
    thread?.join(500)
    thread = null
    releaseEffects()
    current.release()
  }

  private fun releaseEffects() {
    effects.forEach { it.release() }
    effects = emptyList()
  }

  private companion object {
    const val SAMPLE_RATE = 16_000
    const val CHUNK_BYTES = 1_280
  }
}

/** 按住说话：录成 AAC（m4a），一分钟约 180KB */
internal class ClipRecorder {
  private var recorder: MediaRecorder? = null
  private var file: File? = null
  private var startedAt = 0L

  fun start(context: Context) {
    cancel()
    val target = File.createTempFile("voice-", ".m4a", context.cacheDir)
    @Suppress("DEPRECATION")
    val next = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) MediaRecorder(context) else MediaRecorder()
    try {
      next.setAudioSource(MediaRecorder.AudioSource.MIC)
      next.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
      next.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
      next.setAudioChannels(1)
      next.setAudioSamplingRate(16_000)
      next.setAudioEncodingBitRate(24_000)
      next.setOutputFile(target.absolutePath)
      next.prepare()
      next.start()
    } catch (error: Throwable) {
      next.release()
      target.delete()
      throw error
    }
    recorder = next
    file = target
    startedAt = SystemClock.elapsedRealtime()
  }

  /** 没录到有效内容时返回 null */
  fun stop(): Map<String, Any>? {
    val current = recorder ?: return null
    val target = file
    val durationMs = SystemClock.elapsedRealtime() - startedAt
    recorder = null
    file = null
    try {
      current.stop()
    } catch (_: RuntimeException) {
      // 刚开始就停，系统还没写出任何一帧
      target?.delete()
      return null
    } finally {
      current.release()
    }
    val bytes = target?.readBytes() ?: return null
    target.delete()
    if (bytes.isEmpty()) return null
    return mapOf(
      "mime" to "audio/mp4",
      "dataBase64" to Base64.encodeToString(bytes, Base64.NO_WRAP),
      "durationMs" to durationMs.toDouble(),
    )
  }

  fun cancel() {
    val current = recorder ?: return
    recorder = null
    try {
      current.stop()
    } catch (_: RuntimeException) {
      // 内容本来就要丢
    }
    current.release()
    file?.delete()
    file = null
  }
}
