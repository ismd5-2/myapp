package com.ismd5.notifyvn

import android.content.Context
import android.media.AudioAttributes
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.Semaphore

internal data class VoiceOptions(
    val name: String, val female: Boolean, val rate: Float, val pitch: Float, val volume: Float
) {
    companion object {
        fun read(app: Context, preview: String?) = VoiceOptions(
            preview ?: AppSettings.voice(app), AppSettings.enabled(app, AppSettings.FEMALE),
            AppSettings.speed(app), AppSettings.number(app, AppSettings.PITCH, 1f).coerceIn(0.5f, 2f),
            AppSettings.number(app, AppSettings.VOLUME, 1f).coerceIn(0f, 1f))
    }
}

internal enum class Outcome { DONE, STOPPED, ERROR, REJECTED }

internal interface SpeechEngine {
    val voices: List<Voice>
    val packageName: String?
    fun start(ready: (Boolean) -> Unit, finished: (String, Outcome) -> Unit)
    fun speak(id: String, text: String, options: VoiceOptions)
    fun stop()
    fun close()
}

/**
 * Android can call OnInit even before the constructor returns. Serialize all engine
 * work off the main looper, including shutdown, so a stalled binder cannot block
 * the watchdog. At most two workers may enter Android TTS, including retiring ones.
 */
internal class AndroidSpeechEngine(private val app: Context) : SpeechEngine {
    private companion object {
        val slots = Semaphore(2)
        val vietnamese = Locale.forLanguageTag("vi-VN")
    }

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "NotifyVN-speech") }
    private var tts: TextToSpeech? = null
    private var acquired = false
    @Volatile private var closed = false
    @Volatile private var current: String? = null
    override var voices = emptyList<Voice>()
        private set
    override var packageName: String? = null
        private set
    private lateinit var complete: (String, Outcome) -> Unit

    private fun post(task: () -> Unit) {
        main.post { if (!closed) task() }
    }

    override fun start(ready: (Boolean) -> Unit, finished: (String, Outcome) -> Unit) {
        complete = finished
        worker.execute {
            acquired = slots.tryAcquire()
            if (!acquired) {
                post { ready(false) }
                return@execute
            }
            try {
                tts = TextToSpeech(app) { status ->
                    post {
                        worker.execute {
                            val ok = status == TextToSpeech.SUCCESS &&
                                runCatching { configure(checkNotNull(tts)) }.getOrDefault(false)
                            post { ready(ok) }
                        }
                    }
                }
            } catch (_: RuntimeException) {
                post { ready(false) }
            }
        }
    }

    private fun configure(engine: TextToSpeech): Boolean {
        if (engine.setLanguage(vietnamese) < TextToSpeech.LANG_AVAILABLE) return false
        engine.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        packageName = runCatching { engine.defaultEngine }.getOrNull()
        voices = runCatching {
            engine.voices.orEmpty().filter { it.locale.language.equals("vi", true) }
                .sortedWith(compareBy<Voice> { it.isNetworkConnectionRequired }.thenBy { it.name })
        }.getOrDefault(emptyList())
        return engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String) = Unit
            override fun onDone(utteranceId: String) = finish(utteranceId, Outcome.DONE)
            override fun onStop(utteranceId: String, interrupted: Boolean) =
                finish(utteranceId, Outcome.STOPPED)
            @Deprecated("Android TTS compatibility")
            override fun onError(utteranceId: String) = finish(utteranceId, Outcome.ERROR)
            override fun onError(utteranceId: String, errorCode: Int) = finish(utteranceId, Outcome.ERROR)
        }) == TextToSpeech.SUCCESS
    }

    private fun finish(id: String, result: Outcome) = post { complete(id, result) }

    override fun speak(id: String, text: String, options: VoiceOptions) {
        current = id
        worker.execute {
            if (current != id) return@execute
            val accepted = runCatching {
                val engine = checkNotNull(tts)
                val voice = voices.find { it.name == options.name } ?: voices.find {
                    options.female && (it.name.contains("female", true) ||
                        it.name.contains("vif", true) || it.name.contains("nu-", true))
                }
                if (voice == null) engine.setLanguage(vietnamese) else engine.voice = voice
                engine.setSpeechRate(options.rate)
                engine.setPitch(options.pitch)
                val params = Bundle().apply {
                    putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, options.volume)
                }
                if (current != id) return@execute
                engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, id) == TextToSpeech.SUCCESS
            }.getOrDefault(false)
            if (!accepted) finish(id, Outcome.REJECTED)
        }
    }

    override fun stop() {
        current = null
        worker.execute { runCatching { tts?.stop() } }
    }

    override fun close() {
        closed = true
        current = null
        worker.execute {
            try {
                runCatching { tts?.stop() }
                runCatching { tts?.shutdown() }
            } finally {
                tts = null
                if (acquired) slots.release()
            }
        }
        worker.shutdown()
    }
}
