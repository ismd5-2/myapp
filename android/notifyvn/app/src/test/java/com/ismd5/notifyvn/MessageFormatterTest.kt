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
}
