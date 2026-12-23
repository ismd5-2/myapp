package com.ismd5.notifyvn

import android.content.Context
import android.media.AudioFocusRequest
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import java.util.ArrayDeque
import java.util.Locale

object SpeechController {
    private val main = Handler(Looper.getMainLooper())
    private data class Utterance(val text: String, val remote: Boolean = false)
    private val queue = ArrayDeque<Utterance>()
    private val voiceCallbacks = mutableListOf<(List<Voice>) -> Unit>()
    private var engine: TextToSpeech? = null
    private var ready = false
    private var speaking = false
    private var previewVoiceName: String? = null
    private var counter = 0L
    private var audioCallback: AudioDeviceCallback? = null
    private var focusRequest: AudioFocusRequest? = null
    private var focusManager: AudioManager? = null
    private var focusHeld = false
    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change == AudioManager.AUDIOFOCUS_LOSS ||
            change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            main.post {
                queue.clear()
                engine?.stop()
                speaking = false
                releaseFocus()
            }
        }
    }

    private fun acquireFocus(context: Context) {
        if (focusHeld || !AppSettings.enabled(context, AppSettings.AUDIO_DUCK)) return
        val mgr = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attrs).setAcceptsDelayedFocusGain(false)
            .setOnAudioFocusChangeListener(focusListener, main).build()
        focusManager = mgr
        focusRequest = request
        focusHeld = try {
            mgr.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        } catch (error: Exception) {
            // Android 15+ may reject audio focus while no activity/foreground service is active.
            // Ducking is optional; never crash the listener or prevent TTS if rejected.
            android.util.Log.w("NotifyVN-TTS", "Audio focus unavailable: " + error.message)
            false
        }
    }

    private fun releaseFocus() {
        if (focusHeld) {
            try {
                focusRequest?.let { focusManager?.abandonAudioFocusRequest(it) }
            } catch (error: Exception) {
                android.util.Log.w("NotifyVN-TTS", "Audio focus release: " + error.message)
            }
        }
        focusHeld = false
        focusRequest = null
        focusManager = null
    }

    fun say(context: Context, text: String) {
        val app = context.applicationContext
        main.post {
            if (!AppSettings.enabled(app, AppSettings.ENABLED) || !AudioOutputs.canSpeak(app)) return@post
            previewVoiceName = null
            if (queue.count { !it.remote } >= 20) queue.remove(queue.first { !it.remote })
            queue.addLast(Utterance(text.take(500)))
            ensureEngine(app)
            speakNext(app)
        }
    }

    // The feed retries on its worker instead of evicting unspoken messages.
    internal fun tryRemote(app: Context, text: String): Boolean {
        check(Looper.myLooper() == Looper.getMainLooper())
        if (queue.count { it.remote } >= 20) return false
        previewVoiceName = null
        queue.addLast(Utterance(text.take(500), remote = true))
        ensureEngine(app)
        speakNext(app)
        return true
    }

    /** Apply a newly saved exclusion/filter immediately to pending speech. */
    fun clearPending() {
        main.post {
            queue.clear()
            engine?.stop()
            speaking = false
            releaseFocus()
        }
    }

    fun availableVietnameseVoices(context: Context, callback: (List<Voice>) -> Unit) {
        val app = context.applicationContext
        main.post {
            if (ready) {
                callback(viVoices(engine))
            } else {
                voiceCallbacks.add(callback)
                ensureEngine(app)
            }
        }
    }

    private fun viVoices(tts: TextToSpeech?): List<Voice> = try {
        tts?.voices.orEmpty().filter { it.locale.language.equals("vi", true) }
            .sortedWith(compareBy<Voice> { it.isNetworkConnectionRequired }.thenBy { it.name })
    } catch (_: Exception) { emptyList() }

    private fun notifyVoiceCallbacks() {
        val voices = if (ready) viVoices(engine) else emptyList()
        val callbacks = voiceCallbacks.toList()
        voiceCallbacks.clear()
        callbacks.forEach { it(voices) }
    }

    fun preview(context: Context, text: String, voiceName: String? = null) {
        val app = context.applicationContext
        main.post {
            if (!AudioOutputs.canSpeak(app)) return@post
            queue.clear()
            engine?.stop()
            speaking = false
            releaseFocus()
            previewVoiceName = voiceName
            queue.add(Utterance(text))
            ensureEngine(app)
            speakNext(app)
        }
    }

    /** The user may have installed voice data through an external TTS installer. */
    fun refreshVoices(context: Context, callback: (List<Voice>) -> Unit) {
        val app = context.applicationContext
        main.post {
            voiceCallbacks.add(callback)
            queue.clear()
            engine?.stop()
            releaseFocus()
            engine?.shutdown()
            engine = null
            ready = false
            speaking = false
            previewVoiceName = null
            ensureEngine(app)
        }
    }

    fun enginePackage(): String? = try {
        engine?.defaultEngine
    } catch (_: Exception) { null }

    private fun ensureEngine(context: Context) {
        if (audioCallback == null) {
            val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val callback = object : AudioDeviceCallback() {
                override fun onAudioDevicesRemoved(removedDevices: Array<AudioDeviceInfo>) {
                    main.post {
                        if (AppSettings.enabled(context, AppSettings.HEADPHONES_ONLY) &&
                            !AudioOutputs.isExternalAudioConnected(context)) {
                            queue.clear()
                            engine?.stop()
                            speaking = false
                            releaseFocus()
                        }
                    }
                }
            }
            manager.registerAudioDeviceCallback(callback, main)
            audioCallback = callback
        }
        if (engine != null) return
        ready = false
        engine = TextToSpeech(context) { status ->
            main.post {
                val tts = engine ?: return@post
                if (status != TextToSpeech.SUCCESS) {
                    queue.clear()
                    ready = false
                    releaseFocus()
                    notifyVoiceCallbacks()
                    return@post
                }
                val result = tts.setLanguage(Locale.forLanguageTag("vi-VN"))
                if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
                    ready = false
                    queue.clear()
                    releaseFocus()
                    notifyVoiceCallbacks()
                    return@post
                }
                tts.setAudioAttributes(
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
                )
                tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String) {}
                    override fun onDone(utteranceId: String) { finish(context) }
                    @Deprecated("Android TTS compatibility")
                    override fun onError(utteranceId: String) { finish(context) }
                    override fun onError(utteranceId: String, errorCode: Int) { finish(context) }
                })
                ready = true
                notifyVoiceCallbacks()
                speakNext(context)
            }
        }
    }

    private fun finish(context: Context) {
        main.post {
            speaking = false
            if (queue.isEmpty()) releaseFocus()
            speakNext(context)
        }
    }

    private fun speakNext(context: Context) {
        if (!ready || speaking || queue.isEmpty()) {
            if (!speaking && queue.isEmpty()) releaseFocus()
            return
        }
        if (!AudioOutputs.canSpeak(context)) {
            queue.clear()
            releaseFocus()
            return
        }
        acquireFocus(context)
        val tts = engine ?: return
        val female = AppSettings.enabled(context, AppSettings.FEMALE)
        val voices = try {
            tts.voices.orEmpty().filter { it.locale.language == "vi" }
        } catch (_: Exception) { emptyList() }
        val selected = previewVoiceName ?: AppSettings.voice(context)
        val selectedVoice = voices.firstOrNull { it.name == selected }
        if (selectedVoice != null) {
            tts.voice = selectedVoice
        } else if (female) {
            val preferred = voices.firstOrNull { voice ->
                voice.name.contains("female", true) ||
                voice.name.contains("vif", true) ||
                voice.name.contains("nu-", true)
            }
            if (preferred != null) tts.voice = preferred
        } else {
            tts.setLanguage(Locale.forLanguageTag("vi-VN"))
        }
        tts.setSpeechRate(AppSettings.speed(context))
        tts.setPitch(AppSettings.number(context, AppSettings.PITCH, 1.0f).coerceIn(0.5f, 2f))
        val options = Bundle().apply {
            putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME,
                AppSettings.number(context, AppSettings.VOLUME, 1.0f).coerceIn(0f, 1f))
        }
        speaking = true
        counter += 1
        val result = tts.speak(queue.removeFirst().text, TextToSpeech.QUEUE_FLUSH, options, "nv-" + counter)
        previewVoiceName = null
        if (result == TextToSpeech.ERROR) {
            speaking = false
            if (queue.isEmpty()) releaseFocus()
            speakNext(context)
        }
    }
}
