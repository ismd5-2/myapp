package com.ismd5.notifyvn

import android.content.Context
import android.media.AudioManager
import android.os.Looper
import android.speech.tts.Voice
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@LooperMode(LooperMode.Mode.PAUSED)
class ReaderRecoveryTest {
    private class Fake : SpeechEngine {
        override val voices = emptyList<Voice>()
        override val packageName = "fake"
        lateinit var initDone: (Boolean) -> Unit
        lateinit var finish: (String, Outcome) -> Unit
        val played = mutableListOf<Pair<String, String>>()
        var stopped = 0
        var closed = false
        override fun start(ready: (Boolean) -> Unit, finished: (String, Outcome) -> Unit) {
            initDone = ready
            finish = finished
        }
        override fun speak(id: String, text: String, options: VoiceOptions) { played.add(id to text) }
        override fun stop() { stopped++ }
        override fun close() { closed = true }
        fun end(outcome: Outcome) = finish(played.last().first, outcome)
    }

    private lateinit var app: Context
    private lateinit var reader: SpeechReader
    private val engines = mutableListOf<Fake>()
    private val current get() = engines.last()
    private fun advance(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

    @Before fun prepare() {
        app = RuntimeEnvironment.getApplication()
        AppSettings.setEnabled(app, AppSettings.HEADPHONES_ONLY, false)
        AppSettings.setEnabled(app, AppSettings.AUDIO_DUCK, false)
        reader = SpeechReader(app) { Fake().also { engines.add(it) } }
    }

    @Test fun missingCompletionRecoversAndPreservesBothQueuesWithoutReplay() {
        reader.enqueue("first")
        val old = current
        old.initDone(true)
        repeat(20) { assertTrue(reader.enqueue("remote$it", remote = true)) }
        assertFalse(reader.enqueue("full", remote = true))
        repeat(100) { reader.enqueue("local$it") }
        assertEquals(40, reader.status.waiting)
        advance(15000)
        assertTrue(old.closed)
        advance(1000)
        current.initDone(true)
        old.end(Outcome.DONE)
        assertEquals("remote0", current.played.single().second)
        assertTrue(reader.enqueue("remote20", remote = true))
        repeat(41) { current.end(Outcome.DONE) }
        assertEquals("local80", current.played[20].second)
        assertEquals("remote20", current.played.last().second)
        assertEquals(ReaderStatus(ReaderState.READY, 0), reader.status)
        advance(240000)
        assertEquals(2, engines.size)
    }

    @Test fun boundedRetriesIgnoreStaleInitAndAllowNewNotifications() {
        var calls = 0
        reader.voices { calls++ }
        reader.enqueue("waiting")
        val old = current
        advance(SpeechReader.INIT_MS + 1000)
        old.initDone(true)
        assertTrue(current.played.isEmpty())
        current.initDone(false)
        advance(4000)
        current.initDone(false)
        advance(12000)
        current.initDone(false)
        advance(300000)
        assertEquals(4, engines.size)
        assertEquals(1, calls)
        assertEquals(ReaderStatus(ReaderState.FAILED, 0), reader.status)
        reader.enqueue("fresh")
        current.initDone(true)
        assertEquals("fresh", current.played.single().second)
    }

    @Test fun lateCallbacksCannotFinishPreviewOrNewSession() {
        reader.enqueue("before")
        current.initDone(true)
        val first = current.played.single().first
        reader.enqueue("preview", preview = true)
        reader.enqueue("after")
        current.finish(first, Outcome.ERROR)
        current.finish(first, Outcome.STOPPED)
        assertEquals(2, current.played.size)
        current.end(Outcome.STOPPED)
        assertEquals("after", current.played.last().second)
        val old = current
        reader.enqueue("next")
        reader.restart()
        old.end(Outcome.ERROR)
        current.initDone(true)
        assertEquals("next", current.played.single().second)
        assertEquals(ReaderState.SPEAKING, reader.status.state)
    }

    @Test fun rejectsRetryOnceButErrorsNeverReplayPossiblySpokenText() {
        reader.enqueue("reject")
        reader.enqueue("error")
        reader.enqueue("next")
        current.initDone(true)
        current.end(Outcome.REJECTED)
        advance(1000)
        current.initDone(true)
        assertEquals("reject", current.played.single().second)
        current.end(Outcome.REJECTED)
        advance(4000)
        current.initDone(true)
        assertEquals("error", current.played.single().second)
        current.end(Outcome.ERROR)
        advance(12000)
        current.initDone(true)
        assertEquals("next", current.played.single().second)
    }

    @Test fun focusLossAndRemovalCancelPendingWithoutLeavingStuckTimer() {
        reader.enqueue("private")
        current.initDone(true)
        for (reason in listOf(ReaderEvent.FOCUS, ReaderEvent.ROUTE, ReaderEvent.CALL)) {
            reader.enqueue("pending")
            reader.interrupt(reason)
            assertEquals(ReaderStatus(ReaderState.READY, 0), reader.status)
            advance(200000)
            reader.enqueue("fresh")
        }
        assertEquals(3, current.stopped)
        assertEquals(1, engines.size)
        val log = app.getSharedPreferences("reader_events", Context.MODE_PRIVATE).all.toString()
        assertFalse(log.contains("private") || log.contains("pending") || log.contains("fresh"))
        repeat(35) { ReaderHealth.record(app, ReaderEvent.ERROR) }
        assertEquals(24, ReaderHealth.events(app).size)
        ReaderHealth.clear(app)
        assertTrue(ReaderHealth.events(app).isEmpty())
    }

    @Test fun checksCallHeadphonesAndMasterAgainAfterInit() {
        val audio = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        reader.enqueue("not now")
        assertTrue(engines.isEmpty())
        audio.mode = AudioManager.MODE_NORMAL
        reader.enqueue("pending")
        AppSettings.setEnabled(app, AppSettings.HEADPHONES_ONLY, true)
        current.initDone(true)
        assertTrue(current.played.isEmpty())
        AppSettings.setEnabled(app, AppSettings.HEADPHONES_ONLY, false)
        reader.restart()
        reader.enqueue("disabled")
        AppSettings.setEnabled(app, AppSettings.ENABLED, false)
        current.initDone(true)
        assertTrue(current.played.isEmpty())
    }

    @Test fun retryRechecksPermissionCancelsOnReconnectAndIgnoresOldOwner() {
        var allowed = true
        var attempts = 0
        val recovery = ListenerRecovery(app, { allowed }) { attempts++ }
        val a = Any()
        val b = Any()
        recovery.attached(a)
        recovery.detached(a)
        recovery.checkConnection()
        advance(1500)
        assertEquals(1, attempts)
        recovery.attached(b)
        recovery.detached(a)
        advance(100000)
        assertTrue(recovery.connected)
        assertEquals(1, attempts)
        recovery.detached(b)
        allowed = false
        advance(100000)
        assertFalse(recovery.reconnecting)
        assertEquals(1, attempts)
        allowed = true
        recovery.checkConnection(manual = true)
        advance(300000)
        assertEquals(5, attempts)
        assertFalse(recovery.reconnecting)
    }

    @Test fun legacyHistoryChangesOnlyGeneratedLabelsAndCrashReportsExcludeText() {
        val saved = ReadHistory(1, "QuangIT", "QuangIT. Tiêu đề. Nội dung")
        assertEquals("Máy chủ. Tiêu đề. Nội dung", saved.forDisplay().text)
        assertEquals("QuangIT", saved.app)
        assertEquals("Máy chủ", saved.forDisplay().app)
        assertEquals("QuangIT. Tiêu đề. Nội dung", saved.copy(app = "User").forDisplay().text)
        CrashReporter.record(app, "notification-listener", IllegalArgumentException("private"))
        assertFalse(CrashReporter.latest(app).contains("private"))
    }

    @Test fun simulatedDayWithIdlePeriodsAndRepeatedStalls() {
        reader.enqueue("start")
        current.initDone(true)
        current.end(Outcome.DONE)
        repeat(24) { hour ->
            advance(3600000L)
            reader.enqueue("start$hour")
            if (hour % 4 == 0) {
                reader.enqueue("resume$hour")
                advance(16000)
                current.initDone(true)
                assertEquals("resume$hour", current.played.last().second)
            }
            current.end(Outcome.DONE)
            assertEquals(ReaderStatus(ReaderState.READY, 0), reader.status)
        }
        assertEquals(7, engines.size)
        assertTrue(engines.dropLast(1).all { it.closed })
    }

    @Test fun nextNotificationAfterDeepSleepNoticesExpiredUtterance() {
        var now = 0L
        val sleeping = SpeechReader(app, { now }) { Fake().also { engines.add(it) } }
        sleeping.enqueue("interrupted")
        current.initDone(true)
        now = 3600000L
        sleeping.enqueue("new")
        assertTrue(current.closed)
        advance(1000)
        current.initDone(true)
        assertEquals("new", current.played.single().second)
    }

    @Test fun timeoutScalesWithLengthAndSpeed() {
        assertTrue(SpeechReader.deadline(500, 0.5f) > SpeechReader.deadline(500, 2f))
        assertTrue(SpeechReader.deadline(500, 1f) > SpeechReader.deadline(50, 1f))
    }
}
