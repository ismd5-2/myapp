package com.ismd5.notifyvn

import android.app.Notification
import android.app.Person
import android.content.Context
import android.os.Process
import android.service.notification.StatusBarNotification
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@LooperMode(LooperMode.Mode.PAUSED)
class NotificationDeliveryTest {
    private lateinit var app: Context
    private lateinit var listener: NotificationReaderService
    private val longBody = "The report is ready. ".repeat(6)

    private fun service() = Robolectric.buildService(NotificationReaderService::class.java).create().get()

    @Before fun setUp() {
        app = RuntimeEnvironment.getApplication()
        AppSettings.setReadAll(app, true)
        AppSettings.setEnabled(app, AppSettings.HEADPHONES_ONLY, false)
        AppSettings.setEnabled(app, AppSettings.HISTORY_ENABLED, true)
        SpeechController.clearPending()
        listener = service()
    }

    @Suppress("DEPRECATION")
    private fun post(id: Int, body: String, title: String = "News", pkg: String = "example.news",
                     sent: Long? = null, shortcut: String? = null) {
        val builder = Notification.Builder(app, "alerts").setContentTitle(title).setContentText(body)
        if (shortcut != null) builder.setShortcutId(shortcut)
        if (sent != null) {
            val user = Person.Builder().setName("Me").build()
            val sender = Person.Builder().setName(title).build()
            builder.setStyle(Notification.MessagingStyle(user).addMessage(body, sent, sender))
        }
        listener.onNotificationPosted(StatusBarNotification(pkg, pkg, id, null, 10000, 1, 0,
            builder.build(), Process.myUserHandle(), System.currentTimeMillis()))
    }

    private fun advance(ms: Long) = ShadowSystemClock.advanceBy(Duration.ofMillis(ms))

    // Keep the main looper paused before TTS initialization. Every accepted item is still pending.
    private fun deliveries(count: Int) {
        assertEquals("history", count, NotificationHistory.entries(app).size)
        assertEquals("queued for speech", count, SpeechController.reader(app).status.waiting)
    }

    @Test fun rapidRepostUnderAnotherAndroidId() {
        post(1, "Weather update")
        advance(1000)
        post(2, "Weather update")
        deliveries(1)
    }

    @Test fun longRepostAfter42SecondsWithUnrelatedEventBetween() {
        post(10, longBody)
        advance(9000)
        post(11, "Another event", pkg = "example.other")
        advance(33000)
        post(10, longBody)
        post(12, longBody)
        deliveries(2)
    }

    @Test fun recreatedListenerDoesNotReplayRecentNotification() {
        post(20, "Same event")
        listener = service()
        post(20, "Same event")
        deliveries(1)
    }

    @Test fun sameSecondChatRepostAndAnotherRealMessage() {
        post(30, "OK", "A", "com.zing.zalo", sent = 12000)
        post(31, "OK", "A", "com.zing.zalo", sent = 12000)
        deliveries(1)
        post(31, "OK", "A", "com.zing.zalo", sent = 12001)
        deliveries(2)
    }

    @Test fun differentMessagesAreNotMergedWhenSpokenTextIsGeneric() {
        AppSettings.setEnabled(app, AppSettings.READ_CONTENT, false)
        post(40, "First")
        post(40, "Second")
        deliveries(2)
    }

    @Test fun distinctConversationsSendersAppsAndTruncatedBodies() {
        post(50, longBody, shortcut = "one")
        post(51, longBody, shortcut = "two")
        post(52, longBody, title = "Another sender", shortcut = "two")
        post(53, longBody, pkg = "example.other", shortcut = "one")
        post(54, longBody.repeat(4) + "1")
        post(54, longBody.repeat(4) + "2")
        deliveries(6)
    }

    @Test fun typographyChangesAreIgnoredButAccentsAndNumbersMatter() {
        post(61, "Cà phê 12")
        post(62, " Ca\u0300\u00a0phê\u200B   12 ")
        deliveries(1)
        post(63, "Ca phê 12")
        post(64, "Cà phê 13")
        deliveries(3)
    }

    @Test fun shortDifferentIdsCanRepeatAfterTheBurst() {
        post(71, "OK", "B", "com.zing.zalo")
        advance(2000)
        post(72, "OK", "B", "com.zing.zalo")
        deliveries(2)
    }

    @Test fun replaysDoNotExtendTheWindowAndHistoryCanBeOff() {
        AppSettings.setEnabled(app, AppSettings.HISTORY_ENABLED, false)
        post(81, longBody, "Silent history")
        advance(42000)
        post(82, longBody, "Silent history")
        assertEquals(1, SpeechController.reader(app).status.waiting)
        advance(18000)
        post(83, longBody, "Silent history")
        assertEquals(2, SpeechController.reader(app).status.waiting)
        assertEquals(0, NotificationHistory.entries(app).size)
    }

    @Test fun filteredEventsDoNotReserveTheNextDelivery() {
        AppSettings.setExcludedApp(app, "example.news", true)
        post(90, "Available")
        AppSettings.setExcludedApp(app, "example.news", false)
        post(90, "Available")
        post(90, "Available")
        deliveries(1)
    }

    @Suppress("DEPRECATION")
    @Test fun configuredWindowAndOldestOnlyEviction() {
        var now = 0L
        val gate = NotificationDeduplicator { now }
        val event = StatusBarNotification("example.news", "example.news", 1, null, 10000, 1, 0,
            Notification.Builder(app, "alerts").build(), Process.myUserHandle(), 1)
        fun accept(i: Int) = gate.accept(event, "News", longBody + i, null, 15)
        for (i in 0..200) assertTrue(accept(i))
        assertFalse(accept(200))
        assertFalse(accept(1))
        assertTrue(accept(0))
        now = 14999
        assertFalse(accept(200))
        now = 15000
        assertTrue(accept(200))
    }
}
