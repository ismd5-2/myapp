package com.ismd5.notifyvn

import org.junit.Assert.*
import org.junit.Test

class NotificationFiltersTest {
    @Test fun exactAndAccentInsensitive() {
        val words = NotificationFilters.keywords(
            "đang hiện trên các ứng dụng khác\nGIAO DIEN DANG HOAT DONG")
        assertTrue(NotificationFilters.matches(words,
            "Messenger đang hiện trên các ứng dụng khác", "Lời nhắn"))
        assertTrue(NotificationFilters.matches(words,"Giao diện đang hoạt động"))
        assertFalse(NotificationFilters.matches(words,"Minh", "Xin chào bạn"))
    }
    @Test fun matchTitleOrSubtitle() {
        assertTrue(NotificationFilters.matches(listOf("đang hiện trên các ứng dụng khác"),
            "Messager đang hiện trên các ứng dụng khác",null))
        assertTrue(NotificationFilters.matches(listOf("Messenger đang hiện"),
            "Tin mới","nội dung","Messenger đang hiện trên các ứng dụng khác"))
    }
    @Test fun filterNoiseInTickerSummaryAndInfotext() {
        val words=NotificationFilters.keywords(
            "đang hiển thị trên các ứng dụng khác\ndisplaying over other apps")
        assertTrue(NotificationFilters.matches(words,null,null,
            "Messenger đang hiển thị trên các ứng dụng khác"))
        assertTrue(NotificationFilters.matches(words,null,
            "Messenger displaying over other apps"))
        assertFalse(NotificationFilters.matches(words,"Tài khoản của bạn","Tin nhắn quan trọng"))
    }
    @Test fun filterPersistentServiceButKeepRealMessageNotifications() {
        val flags=android.app.Notification.FLAG_ONGOING_EVENT
        assertTrue(NotificationFilters.isSystemNoise(
            android.app.Notification.CATEGORY_SERVICE,flags))
        assertFalse(NotificationFilters.isSystemNoise(
            android.app.Notification.CATEGORY_MESSAGE,flags))
        assertFalse(NotificationFilters.isSystemNoise(
            android.app.Notification.CATEGORY_SERVICE,0))
    }
    @Test fun emptyKeywordsDoNotReject() {
        assertFalse(NotificationFilters.matches(emptyList(),"Xin chào"))
        assertFalse(NotificationFilters.matches(listOf(""),"Xin chào"))
    }
    @Test fun delimitersAndUnicode() {
        assertEquals(listOf("A","b","C"),NotificationFilters.keywords("A,b;C\n a"))
    }
}
