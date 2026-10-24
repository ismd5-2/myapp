package com.ismd5.notifyvn

object MessageFormatter {
    private val otp = Regex("(?i)(?:\\botp\\b|mã xác thực|mã đăng nhập|verification code|login code|one.time password|mật khẩu|password)")
    private val masked = Regex("(?i)^(?:nội dung (?:đã )?ẩn|hidden content|new notification|thông báo mới|you have a new message|bạn có tin nhắn mới|\\*{3,}|•{3,})[.! ]*$")
    private val likeEn = Regex("(?i)^(.+?) (?:liked|likes|reacted to) your post[.!]?$")
    private val commentEn = Regex("(?i)^(.+?) commented on your post[.!]?$")
    private val friendEn = Regex("(?i)^(.+?) sent you a friend request[.!]?$")
    private val pictureEn = Regex("(?i)^(.+?) sent (?:a|you a) (?:photo|picture)[.!]?$")

    fun format(packageName: String, title: String?, body: String?,
               appLabel: String? = null, readSender: Boolean = true,
               readContent: Boolean = true): String? {
        val source = AppSettings.appKey(packageName)
        if (source == null && appLabel == null) return null
        val name = clean(title).take(80)
        val message = clean(body).take(350)
        if (message.isBlank() || masked.matches(message) || otp.containsMatchIn(message)) return null
        if (!readContent) {
            val appName = appLabel ?: when (source) {
                AppSettings.ZALO -> "Zalo"
                AppSettings.FACEBOOK -> "Facebook"
                AppSettings.MESSENGER -> "Messenger"
                else -> "ứng dụng"
            }
            return "Bạn có thông báo mới qua " + appName + "."
        }
        if (source == null) return "Thông báo từ " +
            (appLabel ?: "ứng dụng") + ": " + message
        val sender = name.takeIf { readSender }?.takeUnless { it.isBlank() ||
            it.equals("zalo", true) || it.equals("facebook", true) ||
            it.equals("messenger", true) || it.equals("tin nhắn mới", true) ||
            it.equals("new message", true) }

        if (source == AppSettings.FACEBOOK) {
            likeEn.matchEntire(message)?.let {
                return (if (readSender) it.groupValues[1] else "Có người") + " vừa thích bài viết của bạn trên Facebook."
            }
            commentEn.matchEntire(message)?.let {
                return (if (readSender) it.groupValues[1] else "Có người") + " vừa bình luận bài viết của bạn trên Facebook."
            }
            friendEn.matchEntire(message)?.let {
                return (if (readSender) it.groupValues[1] else "Có người") + " vừa gửi lời mời kết bạn trên Facebook."
            }
            return "Facebook: " + message
        }

        if (source == AppSettings.MESSENGER) {
            pictureEn.matchEntire(message)?.let {
                return (if (readSender) it.groupValues[1] else "Có người") + " vừa gửi cho bạn một bức ảnh qua Messenger."
            }
        }
        val app = if (source == AppSettings.ZALO) "Zalo" else "Messenger"
        return if (sender != null) {
            sender + " vừa nhắn tin cho bạn qua " + app + ": " + message
        } else {
            "Bạn có tin nhắn qua " + app + ": " + message
        }
    }

    private fun clean(value: String?): String = value.orEmpty()
        .replace(Regex("[\\r\\n\\t]+"), " ")
        .replace(Regex("\\s{2,}"), " ")
        .trim()
}
