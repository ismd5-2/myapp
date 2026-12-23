package com.ismd5.notifyvn

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.BufferedReader
import java.net.URI
import java.net.URL
import java.security.KeyStore
import java.util.concurrent.FutureTask
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread

/** A source explicitly paired by the reader. It never receives local notifications. */
internal object QuangItFeed {
    private const val ALIAS = "notifyvn.quangit.v1"
    private val main by lazy { Handler(Looper.getMainLooper()) }
    fun prefs(c: Context) = c.getSharedPreferences("quangit_feed", Context.MODE_PRIVATE)
    fun origin(c: Context) = prefs(c).getString("origin", "").orEmpty()
    private var listener: NotificationReaderService? = null
    private var connection: Connection? = null
    var onStatus: (() -> Unit)? = null
    var status = "Cần cấp quyền đọc thông báo để kết nối"
        private set

    fun parseOrigin(value: String): String? = runCatching {
        val url = URI(value.trim())
        require(url.scheme.equals("https", true) && !url.host.isNullOrBlank())
        require(url.rawUserInfo == null && url.rawQuery == null && url.rawFragment == null)
        require(url.rawPath in listOf("", "/") && (url.port == -1 || url.port in 1..65535))
        "https://" + url.rawAuthority
    }.getOrNull()

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        require(create)
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return generator.generateKey()
    }

    fun pair(c: Context, url: String, token: String, done: (Boolean) -> Unit) {
        val app = c.applicationContext
        thread(name = "QuangIT-pair") {
            val encoded = runCatching {
                require(parseOrigin(url) == url && token.matches(Regex("[a-zA-Z0-9_-]{24,200}")))
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key(true))
                cipher.updateAAD(url.toByteArray())
                require(cipher.iv.size == 12)
                Base64.encodeToString(cipher.iv + cipher.doFinal(token.toByteArray()), Base64.NO_WRAP)
            }.getOrNull()
            main.post {
                if (encoded != null) {
                    QuangItPush.disable(app)
                    SpeechController.clearPending()
                    prefs(app).edit().clear().putString("origin", url).putString("token", encoded).apply()
                    restart()
                }
                done(encoded != null)
            }
        }
    }

    fun forget(c: Context) {
        QuangItPush.disable(c)
        prefs(c).edit().clear().apply()
        restart()
        SpeechController.clearPending()
    }

    fun attached(service: NotificationReaderService) {
        listener = service
        restart()
    }

    fun detached(service: NotificationReaderService) {
        if (listener !== service) return
        listener = null
        restart()
    }

    fun restart() {
        connection?.cancel()
        connection = null
        val app = listener?.applicationContext
        status = if (app == null) "Cần cấp quyền đọc thông báo để kết nối" else "Đang kết nối…"
        onStatus?.invoke()
        if (app != null && origin(app).isNotEmpty()) {
            QuangItPush.register(app)
            val session = Connection(app, origin(app), prefs(app).getString("token", "").orEmpty())
            connection = session
            session.start()
        }
    }

    fun decrypt(host: String, encoded: String): String {
        require(parseOrigin(host) == host)
        val data = Base64.decode(encoded, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, data, 0, 12))
        cipher.updateAAD(host.toByteArray())
        return String(cipher.doFinal(data, 12, data.size - 12), Charsets.UTF_8)
    }

    private class Connection(val app: Context, val host: String, val encoded: String) : Thread("QuangIT-events") {
        @Volatile private var http: HttpsURLConnection? = null

        fun cancel() {
            interrupt()
            val active = http ?: return
            thread(name = "QuangIT-close") { runCatching { active.disconnect() } }
        }

        private fun update(value: String) {
            main.post {
                if (connection === this && status != value) {
                    status = value
                    onStatus?.invoke()
                }
            }
        }

        override fun run() {
            val token = runCatching {
                decrypt(host, encoded)
            }.getOrElse {
                update("Không mở được khóa. Hãy kết nối lại.")
                return
            }
            var delay = 2000L
            while (!isInterrupted) {
                try {
                    require(parseOrigin(host) == host)
                    val stream = URL("$host/api/core/v1/notifyvn/events").openConnection() as HttpsURLConnection
                    http = stream
                    if (isInterrupted) return
                    stream.instanceFollowRedirects = false
                    stream.connectTimeout = 10000
                    stream.readTimeout = 55000
                    stream.useCaches = false
                    stream.setRequestProperty("Accept", "text/event-stream")
                    stream.setRequestProperty("X-API-Key", token)
                    var requested = resumeFrom(app)
                    stream.setRequestProperty("Last-Event-ID", requested)
                    val code = stream.responseCode
                    if (code in 300..499 && code != 429 && code != 408) {
                        update(if (code == 401 || code == 403) "Kiểm tra khóa và quyền notifyvn.read"
                            else "Kiểm tra địa chỉ HTTPS và phiên bản QuangIT ($code)")
                        return
                    }
                    if (code == 429) delay = 60000L
                    require(code == 200 && stream.contentType?.substringBefore(';') == "text/event-stream")
                    QuangItPush.register(app, periodic = true)
                    stream.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                        while (!isInterrupted) {
                            val line = readLineBounded(reader) ?: break
                            if (!line.startsWith("data: ")) continue
                            val frame = JSONObject(line.substring(6))
                            val page = parseFrame(frame, requested)
                            delay = 2000L
                            update("Đã kết nối · Đang nhận thông báo")
                            if (!consume(app, page) { connection === this }) return
                            // An earlier FCM bootstrap may have won while SSE was opening.
                            // Reopen from its position instead of jumping over the gap.
                            if (requested == "init" && page.cursor != null &&
                                resumeFrom(app) != page.cursor.toString()) break
                            requested = page.cursor?.toString() ?: requested
                        }
                    }
                } catch (_: InterruptedException) {
                    return
                } catch (_: Exception) {
                    // Do not record URLs, keys, response bodies or notification contents in crash reports.
                } finally {
                    runCatching { http?.disconnect() }
                    http = null
                }
                if (isInterrupted) return
                update("Mất kết nối · Tự thử lại sau ${delay / 1000} giây")
                try {
                    sleep(delay)
                } catch (_: InterruptedException) {
                    return
                }
                delay = (delay * 2).coerceAtMost(60000L)
            }
        }

        private fun readLineBounded(reader: BufferedReader): String? {
            val line = StringBuilder()
            while (line.length < 65536) {
                val next = reader.read()
                if (next < 0) return null
                if (next == 10) return line.toString().trimEnd('\r')
                line.append(next.toChar())
            }
            throw IllegalArgumentException()
        }
    }

    fun resumeFrom(app: Context): String {
        val store = prefs(app)
        return store.getString("cursor", null) ?: if (store.contains("start")) "recent" else "init"
    }

    fun parseFrame(frame: JSONObject, requested: String): FeedPage {
        val now = frame.getLong("now")
        val rows = frame.getJSONArray("items")
        require(now > 0 && rows.length() <= 21)
        val items = (0 until rows.length()).map { i ->
            val row = rows.getJSONObject(i)
            QuangItNotice(row.getString("id"), row.getLong("at"), row.getString("title"),
                row.getString("message"), row.optBoolean("test"))
        }
        val end = if (frame.has("cursor")) FeedPosition.parse(frame.getString("cursor")) else null
        val page = FeedPage(now, items, end, frame.optBoolean("more"), requested)
        page.validate()
        return page
    }

    // One worker per transport. Serialize decisions with pairing changes and TTS on the
    // main thread. Wait off-thread when speech is full, without buffering more frames.
    fun consume(app: Context, page: FeedPage, current: () -> Boolean): Boolean {
        check(Looper.myLooper() != Looper.getMainLooper())
        var index = 0
        do {
            val step = FutureTask<Boolean> {
                if (!current()) return@FutureTask false
                val store = prefs(app)
                val start = store.getLong("start", page.now)
                val seen = store.getString("seen", "").orEmpty().split(',').filter { it.isNotEmpty() }.toMutableSet()
                var cursor = store.getString("cursor", null)?.let { FeedPosition.parse(it) }
                var testId = store.getString("lastTest", null)
                val before = index
                while (index < page.items.size) {
                    val item = page.items[index]
                    if (page.shouldDeliver(item, cursor, start, seen, testId)) {
                        if (!deliver(app, item)) break
                        seen.add(item.id)
                        if (item.test) testId = item.id
                    }
                    if (page.cursor != null && !item.test && (cursor == null || item.position > cursor))
                        cursor = item.position
                    index++
                }
                if (index == before && index < page.items.size) return@FutureTask true
                if (index == page.items.size) cursor = page.finish(cursor)
                store.edit().putLong("start", start).putString("cursor", cursor?.toString())
                    .putString("lastTest", testId)
                    .putString("seen", seen.toList().takeLast(200).joinToString(",")).apply()
                true
            }
            check(main.post(step))
            try {
                if (!step.get()) return false
                if (index < page.items.size) Thread.sleep(500)
            } catch (e: InterruptedException) {
                step.cancel(false)
                throw e
            }
        } while (index < page.items.size)
        return true
    }

    private fun deliver(app: Context, item: QuangItNotice): Boolean {
        if (!AppSettings.enabled(app, AppSettings.ENABLED) || AppSettings.withinQuietHours(app) ||
            !AudioOutputs.canSpeak(app)) return true
        if (NotificationFilters.matches(AppSettings.skipKeywords(app), item.title, item.message)) {
            AppSettings.recordFiltered(app, true)
            return true
        }
        val spoken = item.speech(AppSettings.enabled(app, AppSettings.READ_SENDER),
            AppSettings.enabled(app, AppSettings.READ_CONTENT)) ?: return true
        val text = SpokenWordReplacements.apply(
            SpeechTextRules.apply(spoken, AppSettings.speechReplaceRules(app)),
            AppSettings.wordReplacementRules(app))
        if (!SpeechController.tryRemote(app, text)) return false
        NotificationHistory.append(app, "QuangIT", text)
        return true
    }
}

internal data class QuangItNotice(
    val id: String, val at: Long, val title: String, val message: String, val test: Boolean = false
) {
    val position get() = FeedPosition(at, id)
    fun fresh(start: Long, now: Long, seen: Set<String>) =
        id.matches(Regex("[a-f0-9]{24}")) && id !in seen && at > start && at in (now - 300000L)..now

    fun speech(sender: Boolean, content: Boolean): String? {
        if (message.length > 350 || title.length > 90) return null
        val source = "com.ismd5.notifyvn.quangit"
        if (title.isNotBlank() && MessageFormatter.format(source, null, title, "QuangIT") == null) return null
        val body = MessageFormatter.format(source, null, message, "QuangIT", sender, content) ?: return null
        if (!sender || !content || title.isBlank()) return body
        return "QuangIT. ${title.trim()}. ${message.trim()}"
    }
}

internal fun unseenNotices(batch: List<QuangItNotice>, start: Long, now: Long, seen: MutableSet<String>) =
    batch.filter { it.fresh(start, now, seen) && seen.add(it.id) }
