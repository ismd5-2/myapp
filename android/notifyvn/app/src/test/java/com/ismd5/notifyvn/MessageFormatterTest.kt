package com.ismd5.notifyvn

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MessageFormatterTest {
    @Test fun zaloText() {
        assertEquals(
            "Minh vừa nhắn tin cho bạn qua Zalo: Mai đi ăn không?",
            MessageFormatter.format("com.zing.zalo", "Minh", "Mai đi ăn không?")
        )
    }
    @Test fun facebookLikeEnglish() {
        assertEquals(
            "Minh vừa thích bài viết của bạn trên Facebook.",
            MessageFormatter.format("com.facebook.katana", "Facebook", "Minh liked your post.")
        )
    }
    @Test fun messengerText() {
        assertEquals(
            "Lan vừa nhắn tin cho bạn qua Messenger: Xin chào!",
            MessageFormatter.format("com.facebook.orca", "Lan", "Xin chào!")
        )
    }
    @Test fun skipSensitive() {
        assertNull(MessageFormatter.format("com.zing.zalo", "Minh", "Mã OTP: 123456"))
        assertNull(MessageFormatter.format("com.zing.zalo", "Minh", "Nội dung đã ẩn"))
    }
    @Test fun selectedGenericAppHasAnnouncement() {
        assertEquals("Thông báo từ Telegram: Xin chào!",
            MessageFormatter.format("org.telegram.messenger", "Lan", "Xin chào!", "Telegram"))
    }
    @Test fun hiddenContentNeverRevealed() {
        assertEquals("Bạn có thông báo mới qua Zalo.",
            MessageFormatter.format("com.zing.zalo", "Lan", "Tin riêng tư",
                readContent = false))
    }
    @Test fun skipOtherApps() {
        assertNull(MessageFormatter.format("com.unknown.app", "Minh", "Mai đi ăn không?"))
    }
    @Test fun quangItPrivacyAndReplay() {
        val item = QuangItNotice("a".repeat(24), 500000, "Báo cáo", "Hoàn tất")
        assertEquals("QuangIT. Báo cáo. Hoàn tất", item.speech(true, true))
        assertEquals("Thông báo từ QuangIT: Hoàn tất", item.speech(false, true))
        assertEquals("Bạn có thông báo mới qua QuangIT.", item.speech(true, false))
        assertNull(item.copy(title = "OTP 123456").speech(true, true))
        assertNull(item.copy(message = "Mật khẩu").speech(true, true))
        assertEquals(true, item.fresh(499999, 500000, emptySet()))
        assertEquals(false, item.fresh(500000, 500001, emptySet()))
        assertEquals(false, item.fresh(0, 800001, emptySet()))
        assertEquals(false, item.fresh(0, 500000, setOf(item.id)))
    }
    @Test fun quangItOnlyAllowsHttpsOrigins() {
        assertEquals("https://example.org", QuangItFeed.parseOrigin("https://example.org/"))
        for (url in listOf("http://example.org", "https://a@b", "https://a/b", "https://a?token=x"))
            assertNull(QuangItFeed.parseOrigin(url))
    }
    @Test fun sseAndFcmShareDeliveryIdsInEitherOrder() {
        val first = QuangItNotice("a".repeat(24), 500001, "A", "Alpha")
        val second = first.copy(id = "b".repeat(24), at = 500002)
        val sse = listOf(first, first)
        val push = listOf(first, second)
        for ((a, b) in listOf(sse to push, push to sse)) {
            val seen = mutableSetOf<String>()
            val delivered = unseenNotices(a, 500000, 500004, seen) +
                unseenNotices(b, 500000, 500007, seen)
            assertEquals(listOf(first, second), delivered)
            assertEquals(emptyList<QuangItNotice>(), unseenNotices(push, 500000, 500008, seen.toMutableSet()))
        }
    }
}
