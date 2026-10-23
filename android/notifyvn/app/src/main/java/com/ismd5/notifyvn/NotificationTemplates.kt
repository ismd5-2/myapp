package com.ismd5.notifyvn

/** String-only renderer: no evaluation, script execution or network calls. */
object NotificationTemplates {
    val variables = linkedMapOf(
        "{{seeder}}" to "Người gửi (tương thích mẫu đã nhập)",
        "{{sender}}" to "Người gửi",
        "{{name_application}}" to "Tên ứng dụng",
        "{{title_notification}}" to "Tiêu đề thông báo",
        "{{nội dung}}" to "Nội dung thông báo",
        "{{content}}" to "Nội dung thông báo"
    )
    const val ZALO = "{{seeder}} đã gửi tin nhắn cho bạn qua {{name_application}}: {{nội dung}}"
    const val CHATGPT = "Thông báo từ {{name_application}}: {{title_notification}} với nội dung: {{nội dung}}"
    const val GENERIC = "Thông báo từ {{name_application}}: {{title_notification}}. {{nội dung}}"

    fun defaultFor(packageName: String): String? = when (packageName) {
        "com.zing.zalo" -> ZALO
        "com.openai.chatgpt" -> CHATGPT
        else -> null
    }

    fun render(template: String, sender: String, appName: String,
               title: String, content: String): String {
        val value = mapOf(
            "{{seeder}}" to sender,
            "{{sender}}" to sender,
            "{{name_application}}" to appName,
            "{{title_notification}}" to title,
            "{{nội dung}}" to content,
            "{{content}}" to content
        )
        // Single pass is important: replacement text may itself contain "{{...}}".
        return Regex("""\{\{[^{}]{1,60}\}\}""").replace(template.take(1000)) {
            value[it.value] ?: it.value
        }.replace(Regex("""\s+"""), " ").trim().take(1000)
    }
}
