package com.ismd5.notifyvn

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NotificationTemplatesTest {
    @Test fun zaloUserSyntax() {
        assertEquals(
            "Minh đã gửi tin nhắn cho bạn qua Zalo: Mai đi ăn không?",
            NotificationTemplates.render(NotificationTemplates.ZALO,
                "Minh", "Zalo", "Minh", "Mai đi ăn không?")
        )
    }
    @Test fun chatGptCustom() {
        assertEquals(
            "Thông báo từ ChatGPT: Đã hoàn tất với nội dung: Bản tóm tắt sẵn sàng",
            NotificationTemplates.render(NotificationTemplates.CHATGPT, "ChatGPT", "ChatGPT",
                "Đã hoàn tất", "Bản tóm tắt sẵn sàng")
        )
    }
    @Test fun bothSenderAliasesAndRepeatedContent() {
        assertEquals("Lan - Lan - Xin chào - Xin chào",
            NotificationTemplates.render(
                "{{sender}} - {{seeder}} - {{content}} - {{nội dung}}",
                "Lan", "Zalo", "Tin nhắn", "Xin chào"
            )
        )
    }
    @Test fun noRecursiveInterpolation() {
        assertEquals("{{sender}} vừa nhắn từ Zalo",
            NotificationTemplates.render("{{sender}} vừa nhắn từ {{name_application}}",
                "{{sender}}", "Zalo", "", "")
        )
    }
    @Test fun defaultsOnlyWhereCustomized() {
        assertEquals(NotificationTemplates.ZALO,
            NotificationTemplates.defaultFor("com.zing.zalo"))
        assertEquals(NotificationTemplates.CHATGPT,
            NotificationTemplates.defaultFor("com.openai.chatgpt"))
        assertNull(NotificationTemplates.defaultFor("com.facebook.orca"))
    }
}
