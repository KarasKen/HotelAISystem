package expo.modules.hotelvoice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaPlayer
import android.os.SystemClock
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

private val SPEECH: AudioAttributes = AudioAttributes.Builder()
  .setUsage(AudioAttributes.USAGE_MEDIA)
  .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
  .build()

private fun writeTemp(context: Context, mime: String, dataBase64: String): File {
  val suffix = when {
    mime.contains("webm") -> ".webm"
    mime.contains("ogg") -> ".ogg"
    mime.contains("mpeg") || mime.contains("mp3") -> ".mp3"
    mime.contains("wav") -> ".wav"
    else -> ".m4a"
  }
  val file = File.createTempFile("clip-", suffix, context.cacheDir)
  file.writeBytes(Base64.decode(dataBase64, Base64.DEFAULT))
  return file
}

/** 流式播报：数据边到边播。只有自己的线程碰 AudioTrack 的写入和释放。 */
internal class PcmStreamPlayer(private val sampleRate: Int, private val onAudible: () -> Unit) {
  private val queue = LinkedBlockingQueue<ByteArray>()
  private val bufferBytes = maxOf(
    AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT),
    sampleRate * 2 * BUFFER_MS / 1000,
  )
  private val track: AudioTrack = AudioTrack.Builder()
    .setAudioAttributes(SPEECH)
    .setAudioFormat(
      AudioFormat.Builder()
        .setSampleRate(sampleRate)
        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .build(),
    )
    .setTransferMode(AudioTrack.MODE_STREAM)
    .setBufferSizeInBytes(bufferBytes)
    .build()

  private val lock = Any()
  private var released = false
  private var finished = false
  private var onDone: (() -> Unit)? = null

  @Volatile
  private var aborted = false

  @Volatile
  private var ended = false

  private var audible = false
  private var carry: Byte? = null
  private var writtenFrames = 0L

  init {
    Thread({ writeLoop() }, "hotel-voice-play").start()
  }

  fun push(bytes: ByteArray) {
    if (!aborted && !ended && bytes.isNotEmpty()) queue.put(bytes)
  }

  /** 播完或被中止后回调一次 */
  fun end(done: () -> Unit) {
    val already = synchronized(lock) {
      if (!finished) onDone = done
      finished
    }
    ended = true
    if (already) done()
  }

  fun abort() {
    aborted = true
    synchronized(lock) {
      if (released) return
      try {
        // 暂停会让阻塞中的写入立刻返回，声音当场停
        track.pause()
        track.flush()
      } catch (_: IllegalStateException) {
        // 还没开始播
      }
    }
  }

  private fun writeLoop() {
    try {
      while (!aborted) {
        val chunk = queue.poll(20, TimeUnit.MILLISECONDS)
        if (chunk != null) {
          write(aligned(chunk))
        } else if (ended && queue.isEmpty()) {
          drain()
          break
        }
        checkAudible()
      }
    } catch (_: IllegalStateException) {
      // 输出设备中途失效，按播完处理，不让对话卡住
    } finally {
      val done = synchronized(lock) {
        released = true
        track.release()
        finished = true
        onDone.also { onDone = null }
      }
      done?.invoke()
    }
  }

  /** 网络分片可能切在半个采样上，凑齐再写，否则后面全是噪声 */
  private fun aligned(chunk: ByteArray): ByteArray {
    val head = carry
    val joined = if (head == null) chunk else byteArrayOf(head) + chunk
    val even = joined.size - joined.size % 2
    carry = if (even < joined.size) joined[even] else null
    return if (even == joined.size) joined else joined.copyOf(even)
  }

  private fun write(bytes: ByteArray) {
    if (track.playState != AudioTrack.PLAYSTATE_PLAYING && !aborted) track.play()
    writtenFrames += writeFully(bytes) / 2
  }

  private fun writeFully(bytes: ByteArray): Int {
    var offset = 0
    while (offset < bytes.size && !aborted) {
      // 每次写一小段，好及时发现已经出声
      val count = track.write(bytes, offset, minOf(bytes.size - offset, bufferBytes / 4 and 1.inv()))
      if (count < 0) throw IllegalStateException("AudioTrack write failed: $count")
      offset += count
      checkAudible()
    }
    return offset
  }

  /** 系统要等缓冲区填满才起播，太短的话会一直不出声；末尾补静音把它推出去 */
  private fun drain() {
    if (writtenFrames == 0L) return
    writeFully(ByteArray(bufferBytes + bufferBytes % 2))
    val deadline = SystemClock.elapsedRealtime() + 2_000 + bufferBytes * 1000L / (sampleRate * 2)
    while (!aborted && playedFrames() < writtenFrames && SystemClock.elapsedRealtime() < deadline) {
      checkAudible()
      Thread.sleep(15)
    }
  }

  private fun playedFrames(): Long = track.playbackHeadPosition.toLong() and 0xffffffffL

  private fun checkAudible() {
    if (audible || aborted || playedFrames() == 0L) return
    audible = true
    onAudible()
  }

  private companion object {
    const val BUFFER_MS = 240
  }
}

/** 播放一段完整语音。结束、停止或出错都只回调一次。 */
internal class ClipPlayer(private val onDone: (Throwable?) -> Unit) {
  private val lock = Any()
  private var player: MediaPlayer? = null
  private var file: File? = null
  private var done = false

  fun start(context: Context, mime: String, dataBase64: String) {
    try {
      val source = writeTemp(context, mime, dataBase64)
      synchronized(lock) {
        if (done) {
          source.delete()
          return
        }
        file = source
        val next = MediaPlayer()
        player = next
        next.setAudioAttributes(SPEECH)
        next.setOnPreparedListener { synchronized(lock) { if (!done) it.start() } }
        next.setOnCompletionListener { finish(null) }
        next.setOnErrorListener { _, what, extra ->
          finish(IllegalStateException("MediaPlayer error $what/$extra"))
          true
        }
        next.setDataSource(source.absolutePath)
        next.prepareAsync()
      }
    } catch (error: Throwable) {
      finish(error)
    }
  }

  fun stop() = finish(null)

  private fun finish(error: Throwable?) {
    synchronized(lock) {
      if (done) return
      done = true
      player?.release()
      player = null
      file?.delete()
      file = null
    }
    onDone(error)
  }
}

/** 把一段压缩语音解成 16kHz 单声道 PCM */
internal object ClipDecoder {
  private const val TARGET_RATE = 16_000
  private const val TIMEOUT_US = 10_000L

  fun decode(context: Context, mime: String, dataBase64: String): String {
    val source = writeTemp(context, mime, dataBase64)
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(source.absolutePath)
      val index = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      } ?: throw IllegalStateException("No audio track")
      extractor.selectTrack(index)
      val format = extractor.getTrackFormat(index)
      val codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
      try {
        codec.configure(format, null, null, 0)
        codec.start()
        return Base64.encodeToString(drain(extractor, codec, format), Base64.NO_WRAP)
      } finally {
        codec.release()
      }
    } finally {
      extractor.release()
      source.delete()
    }
  }

  private fun drain(extractor: MediaExtractor, codec: MediaCodec, input: MediaFormat): ByteArray {
    var rate = input.getInteger(MediaFormat.KEY_SAMPLE_RATE)
    var channels = input.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
    val mono = ShortCollector()
    val info = MediaCodec.BufferInfo()
    var inputDone = false
    while (true) {
      if (!inputDone) {
        val slot = codec.dequeueInputBuffer(TIMEOUT_US)
        if (slot >= 0) {
          val size = extractor.readSampleData(codec.getInputBuffer(slot)!!, 0)
          if (size < 0) {
            codec.queueInputBuffer(slot, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            inputDone = true
          } else {
            codec.queueInputBuffer(slot, 0, size, extractor.sampleTime, 0)
            extractor.advance()
          }
        }
      }
      val out = codec.dequeueOutputBuffer(info, TIMEOUT_US)
      if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
        rate = codec.outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        channels = codec.outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      } else if (out >= 0) {
        val buffer = codec.getOutputBuffer(out)!!
        buffer.position(info.offset)
        buffer.limit(info.offset + info.size)
        val samples = buffer.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        while (samples.remaining() >= channels) {
          var sum = 0
          repeat(channels) { sum += samples.get() }
          mono.add((sum / channels).toShort())
        }
        codec.releaseOutputBuffer(out, false)
        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
      }
    }
    return resample(mono, rate)
  }

  /** 降采样时取区间平均，免得高频折叠成杂音 */
  private fun resample(mono: ShortCollector, rate: Int): ByteArray {
    val ratio = rate.toDouble() / TARGET_RATE
    val count = (mono.size / ratio).toInt()
    val out = ByteArrayOutputStream(count * 2)
    for (i in 0 until count) {
      val from = (i * ratio).toInt()
      val to = maxOf(from + 1, ((i + 1) * ratio).toInt()).coerceAtMost(mono.size)
      var sum = 0L
      for (j in from until to) sum += mono[j]
      val value = (sum / maxOf(1, to - from)).toInt()
      out.write(value and 0xff)
      out.write(value shr 8 and 0xff)
    }
    return out.toByteArray()
  }

  private class ShortCollector {
    private var data = ShortArray(TARGET_RATE * 4)
    var size = 0
      private set

    fun add(value: Short) {
      if (size == data.size) data = data.copyOf(size * 2)
      data[size++] = value
    }

    operator fun get(index: Int): Short = data[index]
  }
}
