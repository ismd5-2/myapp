package com.ismd5.notifyvn

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.Voice
import java.util.ArrayDeque

internal enum class ReaderState { IDLE, STARTING, READY, SPEAKING, RECOVERING, FAILED }
internal data class ReaderStatus(val state: ReaderState, val waiting: Int)

/** Only the main looper owns the queue, active utterance, timers and session identity. */
internal class SpeechReader(
    private val app: Context,
    private val elapsed: () -> Long = SystemClock::elapsedRealtime,
    private val create: () -> SpeechEngine = { AndroidSpeechEngine(app) }
) {
    private data class Item(val text: String, val remote: Boolean, val preview: Boolean,
                            val voice: String?, val retried: Boolean = false)
    private val main = Handler(Looper.getMainLooper())
    private val queue = ArrayDeque<Item>()
    private val callbacks = mutableListOf<(List<Voice>) -> Unit>()
    private val audio = SpeechAudio(app, ::interrupt)
    private var engine: SpeechEngine? = null
    private var active: Item? = null
    private var activeId: String? = null
    private var sequence = 0L
    private var state = ReaderState.IDLE
    private var failures = 0
    private var timer: Runnable? = null
    private var expires = 0L
    val status get() = ReaderStatus(state, queue.size)
    val packageName get() = engine?.packageName

    companion object {
        const val INIT_MS = 12000L
        private val retryDelays = longArrayOf(1000, 4000, 12000)
        fun deadline(length: Int, rate: Float): Long =
            (10000L + (length * 180L / rate.coerceIn(0.5f, 2f)).toLong()).coerceIn(15000L, 190000L)
    }

    private fun cancelTimer() {
        timer?.let { main.removeCallbacks(it) }
        timer = null
    }

    private fun after(delay: Long, action: () -> Unit) {
        cancelTimer()
        val task = Runnable { timer = null; action() }
        expires = elapsed() + delay
        timer = task
        main.postDelayed(task, delay)
    }

    // Handler delays exclude deep sleep. Check again when a notification wakes the device.
    fun onWake() {
        val task = timer ?: return
        if (elapsed() >= expires) {
            main.removeCallbacks(task)
            task.run()
        }
    }

    fun enqueue(text: String, remote: Boolean = false, preview: Boolean = false, voice: String? = null): Boolean {
        if (text.isBlank() || !AudioOutputs.canSpeak(app)) return true
        if (preview) clear() else onWake()
        if (queue.count { it.remote == remote } >= 20) {
            if (remote) return false // The feed worker retains its cursor and retries.
            queue.remove(queue.first { !it.remote })
        }
        queue.addLast(Item(text.take(500), remote, preview, voice))
        ensure()
        advance()
        ReaderHealth.changed()
        return true
    }

    fun voices(callback: (List<Voice>) -> Unit) {
        if (state == ReaderState.READY || state == ReaderState.SPEAKING)
            callback(engine?.voices.orEmpty())
        else {
            callbacks.add(callback)
            ensure()
        }
    }

    private fun reportVoices() {
        val voices = engine?.voices.orEmpty()
        val pending = callbacks.toList()
        callbacks.clear()
        pending.forEach { it(voices) }
    }

    private fun ensure() {
        if (engine != null || state == ReaderState.RECOVERING) return
        state = ReaderState.STARTING
        val session = create()
        engine = session
        after(INIT_MS) { recover(ReaderEvent.INIT_TIMEOUT) }
        ReaderHealth.changed()
        session.start({ ok ->
            if (engine === session && state == ReaderState.STARTING) {
                cancelTimer()
                if (!ok) recover(ReaderEvent.INIT_FAILED)
                else {
                    state = ReaderState.READY
                    if (queue.isEmpty()) recovered()
                    reportVoices()
                    advance()
                    ReaderHealth.changed()
                }
            }
        }, { id, outcome ->
            if (engine === session && id == activeId) finish(outcome)
        })
    }

    private fun advance() {
        if (state != ReaderState.READY) return
        val session = engine ?: return
        if (!AudioOutputs.canSpeak(app)) {
            queue.clear()
            audio.release()
            return
        }
        while (queue.isNotEmpty()) {
            val item = queue.removeFirst()
            if (!item.preview && (!AppSettings.enabled(app, AppSettings.ENABLED) ||
                    AppSettings.withinQuietHours(app))) continue
            val options = VoiceOptions.read(app, item.voice)
            val id = "nv-" + ++sequence
            active = item
            activeId = id
            state = ReaderState.SPEAKING
            audio.acquire()
            after(deadline(item.text.length, options.rate)) { recover(ReaderEvent.TIMEOUT) }
            session.speak(id, item.text, options)
            return
        }
        audio.release()
    }

    private fun finish(outcome: Outcome) {
        when (outcome) {
            Outcome.REJECTED -> {
                // Only a synchronous rejection guarantees that playback never started.
                active?.takeUnless { it.retried }?.let { queue.addFirst(it.copy(retried = true)) }
                recover(ReaderEvent.REJECTED)
            }
            Outcome.ERROR -> recover(ReaderEvent.ERROR)
            Outcome.DONE, Outcome.STOPPED -> {
                if (outcome == Outcome.STOPPED) ReaderHealth.record(app, ReaderEvent.STOPPED)
                else recovered()
                cancelTimer()
                active = null
                activeId = null
                state = ReaderState.READY
                advance()
                ReaderHealth.changed()
            }
        }
    }

    private fun recovered() {
        if (failures > 0) ReaderHealth.record(app, ReaderEvent.RECOVERED)
        failures = 0
    }

    private fun retire() {
        cancelTimer()
        activeId = null
        active = null
        audio.release()
        val previous = engine
        engine = null
        state = ReaderState.IDLE
        previous?.close()
    }

    private fun recover(reason: ReaderEvent) {
        retire()
        ReaderHealth.record(app, reason)
        if (failures < retryDelays.size) {
            state = ReaderState.RECOVERING
            after(retryDelays[failures++]) {
                state = ReaderState.IDLE
                ensure()
            }
        } else {
            // Do not loop forever or replay stale notifications when voice data is missing.
            state = ReaderState.FAILED
            failures = 0
            queue.clear()
            reportVoices()
        }
        ReaderHealth.changed()
    }

    fun interrupt(reason: ReaderEvent) {
        if (active == null && queue.isEmpty()) return
        ReaderHealth.record(app, reason)
        clear()
    }

    fun clear() {
        queue.clear()
        if (active != null) {
            cancelTimer()
            active = null
            activeId = null
            state = ReaderState.READY
            engine?.stop()
        } else if (callbacks.isEmpty() && state == ReaderState.RECOVERING) {
            cancelTimer()
            state = ReaderState.IDLE
        }
        failures = 0
        audio.release()
        ReaderHealth.changed()
    }

    fun restart() {
        retire()
        failures = 0
        ensure()
    }
}

object SpeechController {
    private val main = Handler(Looper.getMainLooper())
    private var instance: SpeechReader? = null
    internal fun reader(context: Context) =
        instance ?: SpeechReader(context.applicationContext).also { instance = it }

    fun say(context: Context, text: String) {
        val app = context.applicationContext
        val submit = Runnable {
            if (AppSettings.enabled(app, AppSettings.ENABLED)) reader(app).enqueue(text)
        }
        if (Looper.myLooper() == Looper.getMainLooper()) submit.run() else main.post(submit)
    }

    internal fun tryRemote(app: Context, text: String): Boolean {
        check(Looper.myLooper() == Looper.getMainLooper())
        return reader(app).enqueue(text, remote = true)
    }

    fun clearPending() {
        if (Looper.myLooper() == Looper.getMainLooper()) instance?.clear()
        else main.post { instance?.clear() }
    }

    fun availableVietnameseVoices(context: Context, callback: (List<Voice>) -> Unit) {
        main.post { reader(context).voices(callback) }
    }

    fun preview(context: Context, text: String, voiceName: String? = null) {
        main.post { reader(context).enqueue(text, preview = true, voice = voiceName) }
    }

    fun refreshVoices(context: Context, callback: (List<Voice>) -> Unit) {
        main.post { reader(context).apply { restart(); voices(callback) } }
    }

    fun enginePackage(): String? = instance?.packageName
}
