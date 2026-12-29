package expo.modules.hotelvoice

import android.content.Context
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

private class VoiceException(cause: Throwable) :
  CodedException("ERR_HOTEL_VOICE", cause.message ?: cause.javaClass.simpleName, cause)

/**
 * 录音与播放的系统能力。识别、打断、自动发送等流程都在 client-core，这里不放业务。
 * 音频用 base64 过桥；PCM 为 16bit 小端单声道。
 */
class HotelVoiceModule : Module() {
  /** 开关麦、起停录音按调用顺序执行，松手太快也不会先停后起 */
  private val recordQueue = Executors.newSingleThreadExecutor()
  private val workers = Executors.newCachedThreadPool()

  private val mic = PcmMic()
  private val recorder = ClipRecorder()
  private val streams = ConcurrentHashMap<Int, PcmStreamPlayer>()
  private val clips = ConcurrentHashMap<Int, ClipPlayer>()

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("HotelVoice")

    Events("onPcm", "onAudible")

    AsyncFunction("startPcm") { promise: Promise ->
      recordQueue.run(promise) {
        mic.start { data -> sendEvent("onPcm", mapOf("data" to data)) }
        null
      }
    }

    AsyncFunction("stopPcm") { promise: Promise ->
      recordQueue.run(promise) {
        mic.stop()
        null
      }
    }

    AsyncFunction("startClip") { promise: Promise ->
      recordQueue.run(promise) {
        recorder.start(context)
        null
      }
    }

    AsyncFunction("stopClip") { promise: Promise ->
      recordQueue.run(promise) { recorder.stop() }
    }

    AsyncFunction("cancelClip") { promise: Promise ->
      recordQueue.run(promise) {
        recorder.cancel()
        null
      }
    }

    Function("streamOpen") { id: Int, sampleRate: Int ->
      streams[id] = PcmStreamPlayer(sampleRate) { sendEvent("onAudible", mapOf("id" to id)) }
    }

    Function("streamPush") { id: Int, data: String ->
      streams[id]?.push(Base64.decode(data, Base64.DEFAULT))
    }

    AsyncFunction("streamEnd") { id: Int, promise: Promise ->
      val player = streams[id]
      if (player == null) {
        promise.resolve(null)
      } else {
        player.end {
          streams.remove(id)
          promise.resolve(null)
        }
      }
    }

    Function("streamAbort") { id: Int ->
      streams.remove(id)?.abort()
    }

    AsyncFunction("playClip") { id: Int, mime: String, data: String, promise: Promise ->
      val player = ClipPlayer { error ->
        clips.remove(id)
        if (error == null) promise.resolve(null) else promise.reject(VoiceException(error))
      }
      clips[id] = player
      workers.execute { player.start(context, mime, data) }
    }

    Function("stopPlayingClip") { id: Int ->
      clips[id]?.stop()
    }

    AsyncFunction("decodeToPcm16k") { mime: String, data: String, promise: Promise ->
      workers.run(promise) { ClipDecoder.decode(context, mime, data) }
    }

    OnDestroy {
      streams.values.forEach { it.abort() }
      streams.clear()
      clips.values.forEach { it.stop() }
      recordQueue.execute {
        mic.stop()
        recorder.cancel()
      }
      recordQueue.shutdown()
      workers.shutdown()
    }
  }

  private fun java.util.concurrent.ExecutorService.run(promise: Promise, block: () -> Any?) {
    execute {
      try {
        promise.resolve(block())
      } catch (error: Throwable) {
        promise.reject(VoiceException(error))
      }
    }
  }
}
