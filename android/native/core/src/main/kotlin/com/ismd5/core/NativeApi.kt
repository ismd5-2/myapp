package com.ismd5.core

import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.security.SecureRandom
import okio.ByteString.Companion.toByteString
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.*
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody

class NativeApi internal constructor(origin: String, baseClient: OkHttpClient, private val vault: SessionVault? = null) {
    constructor(origin: String, vault: SessionVault? = null) : this(origin, OkHttpClient(), vault)
    private val base = origin.toHttpUrl().also {
        require(it.scheme == "https" && it.username.isEmpty() && it.password.isEmpty() &&
            it.encodedPath == "/" && it.query == null && it.fragment == null)
    }
    private val cookies = SessionCookies(base)
    private var restored = false
    private var remember = false
    private val client = baseClient.newBuilder().cookieJar(cookies).cache(null)
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(10, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).callTimeout(20, TimeUnit.SECONDS).build()

    @Synchronized internal fun request(path: String, data: JsonObject? = null, query: Pair<String, String>? = null,
        method: String = "POST", nativePasskey: Boolean = false, extraQuery: List<Pair<String, String>> = emptyList(), allowEmpty: Boolean = false): JsonObject {
        val url = base.newBuilder().encodedPath(path).apply {
            query?.let { addQueryParameter(it.first, it.second) }
            extraQuery.forEach { addQueryParameter(it.first, it.second) }
        }.build()
        val builder = Request.Builder().url(url).header("Accept", "application/json").header("Cache-Control", "no-store")
        if (data != null) {
            val csrf = cookies.csrf() ?: throw ProtocolFailure()
            if (method == "DELETE") require(Regex("/api/auth/(sessions|passkeys)/[a-f0-9]{24}").matches(path) ||
                (Regex("/api/admin/commerce/(products|categories)/[a-f0-9]{24}").matches(path) &&
                    data.keys == setOf("revision") && data.number("revision",1) > 0))
            else require(method in setOf("POST", "PUT", "PATCH"))
            builder.header("X-CSRF-Token", csrf)
                .method(method, data.toString().toRequestBody("application/json".toMediaType()))
        }
        if (nativePasskey) builder.header("X-Native-Passkey", "native")
        builder.header("User-Agent", NATIVE_AGENT)
        val byteLimit = if (localeCatalog.matches(path) || path == AdminSection.MCP.path || path == AdminSection.PACKAGES.path || path == "/api/shop/checkout" || path == AccountList.ORDERS.path ||
            path == AdminSection.DB_HEALTH.path || path == AdminSection.DB_QUERIES.path || path == AdminSection.API_ROUTES.path ||
            path.startsWith("/api/shop/orders/") || path == AdminSection.ORDERS.path ||
            path.startsWith("/api/admin/commerce/orders/")) MAX_ORDER_BYTES else MAX_BYTES
        client.newCall(builder.build()).execute().use { response ->
            if (response.code in 300..399) throw ProtocolFailure()
            val body = response.body ?: throw ProtocolFailure()
            val type = body.contentType()
            if (type?.type != "application" || type.subtype != "json" || body.contentLength() > byteLimit) throw ProtocolFailure()
            val bytes = body.byteStream().use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (out.size() + count > byteLimit) throw ProtocolFailure()
                    out.write(buffer, 0, count)
                }
                out.toByteArray()
            }
            val text = try {
                Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString()
            } catch (_: Exception) { throw ProtocolFailure() }
            if (data == null && (realtimeHistoryPath.matches(path) || path in setOf(AdminSection.POINTS.path, AdminSection.SITE_HISTORY.path, AdminSection.DELIVERIES.path, "/api/addons", "/api/support/categories", AdminSection.MIGRATIONS.path, AdminSection.RETENTION.path))) {
                val entries = envelopeAny(response.code, text) as? JsonArray ?: throw ProtocolFailure()
                return buildJsonObject { put("items", entries) }
            }
            if (allowEmpty) return when (val data = envelopeAny(response.code, text)) {
                is JsonNull -> JsonObject(emptyMap())
                is JsonObject -> data
                else -> throw ProtocolFailure()
            }
            return envelope(response.code, text)
        }
    }
    fun observe(challenge: PendingChallenge? = null, callback: (SessionEvent) -> Unit): AutoCloseable =
        sessionObserver(base.toString(), client.newBuilder().callTimeout(0, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.SECONDS).build(), challenge, callback = callback)
    @Synchronized fun inbox(cursor: String? = null, filter: InboxFilter = InboxFilter()): NativeInbox {
        require(cursor == null || objectId.matches(cursor))
        return NativeInbox.from(request("/api/notifications/inbox", query = cursor?.let { "cursor" to it },
            extraQuery = filter.parameters()), false)
    }

    // A fresh client for the job. Never persist a rotated cookie, present the Admin proof
    // or clear the interactive client's vault from a background request.
    private fun inboxSession(session: ByteArray, expected: String): NativeApi? {
        val isolated = NativeApi(base.toString(), client)
        try {
            try { isolated.cookies.restore(session) } catch (_: ProtocolFailure) { return null }
            isolated.cookies.forgetProof()
            val user = isolated.request("/api/auth/me").obj("user")
            if (noticeOwner(user.id("_id")) != expected || !user.flag("active") ||
                !user.obj("permissions").flag("login") || user.obj("accountControl").flag("forcePasswordChange")) return null
            if ("emailVerification" in user) {
                val verification = user.obj("emailVerification")
                if ("required" in verification && verification.flag("required") && !verification.flag("verified")) return null
            }
            return isolated
        } finally { session.fill(0) }
    }

    @Synchronized fun backgroundInbox(session: ByteArray, expected: String): NativeInbox? {
        val isolated = inboxSession(session, expected) ?: return null
        try { return isolated.inbox() } finally { isolated.cookies.clearSession() }
    }

    // The socket can invalidate the inbox, never supply content, grant access or approve a login.
    fun liveInbox(session: ByteArray, expected: String, signal: (SessionEvent) -> Unit): AutoCloseable? {
        val isolated = inboxSession(session, expected) ?: return null
        try {
            val socket = sessionObserver(base.toString(), isolated.client.newBuilder()
                .callTimeout(0, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).build(), null, false) {
                when (it) {
                    SessionEvent.CONNECTED, SessionEvent.DISCONNECTED, SessionEvent.REVOKED,
                    SessionEvent.PERMISSIONS_CHANGED, SessionEvent.INBOX_REFRESH,
                    SessionEvent.IMPORTANT_NOTIFICATION -> signal(it)
                    else -> Unit
                }
            }
            return AutoCloseable {
                try { socket.close() } finally { isolated.cookies.clearSession() }
            }
        } catch (e: Exception) {
            isolated.cookies.clearSession()
            throw e
        }
    }
    @Synchronized fun preferences() = NotificationPrefs.from(request("/api/notifications/preferences"))
    @Synchronized fun updatePreferences(old: NotificationPrefs, next: NotificationPrefs) =
        NotificationPrefs.from(request("/api/notifications/preferences", old.patch(next), method = "PATCH"))
    @Synchronized fun markAllRead() {
        request("/api/notifications/read-all", fields(), allowEmpty = true)
    }
    @Synchronized fun markUnread(id: String) {
        require(objectId.matches(id))
        request("/api/notifications/$id/unread", fields(), method = "PATCH", allowEmpty = true)
    }
    @Synchronized fun profile() = Profile.from(request("/api/auth/me").obj("user"))
    fun publicHome(): PublicHome? {
        val anonymous = client.newBuilder().cookieJar(CookieJar.NO_COOKIES).callTimeout(5, TimeUnit.SECONDS).build()
        val call = Request.Builder().url(base).header("Accept", "text/html").header("User-Agent", NATIVE_AGENT).build()
        return anonymous.newCall(call).execute().use { response ->
            val body = response.body ?: return null
            if (response.code != 200 || body.contentType()?.subtype != "html" || body.contentLength() > MAX_BYTES ||
                body.source().request(MAX_BYTES + 1L)) return null
            PublicHome.from(body.string())
        }
    }
    @Synchronized fun home() = HomeSummary.from(request("/api/bff/v1/web/dashboard"))
    @Synchronized fun updateProfile(name: String): Profile {
        require(name.trim().length in 1..200 && name.none(Char::isISOControl))
        return Profile.from(request("/api/auth/profile", fields("name" to name.trim()), method = "PATCH").obj("user"))
    }
    @Synchronized fun security() = LoginSecurity.from(request("/api/auth/login-security"))
    @Synchronized fun approvalLocation(id: String): String {
        require(objectId.matches(id))
        return request("/api/auth/login-approvals/$id/location").text("location").take(240)
            .filterNot(Char::isISOControl)
    }
    @Synchronized fun decide(id: String, approve: Boolean) {
        require(objectId.matches(id))
        val result = request("/api/auth/login-approvals/$id/decision", buildJsonObject { put("approve", approve) })
        if (result.text("state") != (if (approve) "approved" else "rejected")) throw ProtocolFailure()
    }
    @Synchronized fun updateSecurity(alerts: Boolean, approval: Boolean, password: String) {
        require(password.length in 1..128)
        val result = request("/api/auth/login-security", buildJsonObject {
            put("loginAlerts", alerts)
            put("loginApproval", approval)
            put("currentPassword", password)
        }, method = "PATCH")
        if (result.flag("loginApproval") != approval || result.flag("loginAlerts") != alerts) throw ProtocolFailure()
    }
    @Synchronized fun revokeDevice(id: String): Boolean {
        require(objectId.matches(id))
        val current = request("/api/auth/sessions/$id", fields(), method = "DELETE").flag("current")
        if (current) clearLocalSession()
        return current
    }
    @Synchronized fun savedPasskeys() = SavedPasskey.list(request("/api/auth/passkeys"))
    @Synchronized fun renamePasskey(id: String, name: String) {
        require(objectId.matches(id) && name.trim().length in 1..100 && name.none(Char::isISOControl))
        val saved = request("/api/auth/passkeys/$id", fields("name" to name.trim()), method = "PATCH").obj("passkey")
        if (saved.id() != id || saved.text("name") != name.trim()) throw ProtocolFailure()
    }
    @Synchronized fun removePasskey(id: String, password: String, code: String) {
        require(objectId.matches(id) && password.length in 1..128 && code.length <= 128)
        request("/api/auth/passkeys/$id", fields("currentPassword" to password, "code" to code.trim()),
            method = "DELETE", allowEmpty = true)
    }
    @Synchronized fun registerPasskey(name: String, password: String, code: String): NativePasskeyChallenge {
        require(name.trim().length in 1..100 && password.length in 1..128 && code.length <= 128)
        return NativePasskeyChallenge.from(request("/api/auth/passkeys/options",
            fields("name" to name.trim(), "currentPassword" to password, "code" to code.trim()), nativePasskey = true),
            base.host, registration = true)
    }
    @Synchronized fun completeRegistration(challenge: NativePasskeyChallenge, response: String) {
        if (response.length > 262144) throw ProtocolFailure()
        val credential = Json.parseToJsonElement(response) as? JsonObject ?: throw ProtocolFailure()
        val passkey = request("/api/auth/passkeys/verify", buildJsonObject {
            put("challengeId", challenge.id)
            put("response", credential)
        }, nativePasskey = true).obj("passkey")
        if (!objectId.matches(passkey.text("id"))) throw ProtocolFailure()
    }
    @Synchronized fun accountPage(type: AccountList, cursor: String?, search: String = "", kind: String = ""): AccountPage {
        require(search.length <= 100 && search.none(Char::isISOControl))
        require(kind.isEmpty() || type == AccountList.PRODUCTS && kind in productKinds ||
            type == AccountList.SUPPORT && kind in DeskFilter.ticketStates ||
            type == AccountList.ORDERS && kind in setOf("fulfilled", "refunded"))
        val filters = buildList {
            if (search.isNotBlank()) {
                require(type in setOf(AccountList.PRODUCTS, AccountList.WALLET, AccountList.SUPPORT))
                add((if (type == AccountList.SUPPORT) "search" else "q") to search.trim())
            }
            if (kind.isNotEmpty()) add((if (type == AccountList.PRODUCTS) "kind" else "status") to kind)
        }
        require(cursor == null || AccountPage.validCursor(type, cursor))
        val parameter = if (type in setOf(AccountList.ACTIVITY, AccountList.DEPOSITS, AccountList.COMMISSIONS)) "before" else "cursor"
        val limit = if (type == AccountList.ORDERS) ORDER_LIMIT else "20"
        return AccountPage.from(type, request(type.path, query = "limit" to limit,
            extraQuery = filters + cursor?.let { listOf(parameter to it) }.orEmpty()))
    }
    private val ticketImages = TicketTransport(base, client, cookies)
    @Synchronized fun ticketImage(thread: SupportThread, image: TicketImage) = ticketImages.read(thread, image)
    @Synchronized fun uploadTicketImage(staff: Boolean, bytes: ByteArray) = ticketImages.upload(this, staff, bytes)
    private fun ticketPath(staff: Boolean, id: String): String {
        require(objectId.matches(id))
        return (if (staff) AdminSection.SUPPORT.path else AccountList.SUPPORT.path) + "/" + id
    }
    @Synchronized fun thread(staff: Boolean, id: String) =
        SupportThread.from(request(ticketPath(staff, id)), id, staff)
    @Synchronized fun reply(thread: SupportThread, message: String, internalNote: Boolean,
                            images: List<String> = emptyList(), key: String = java.util.UUID.randomUUID().toString()) {
        require(thread.canReply && message.trim().length in 1..10000 && (!internalNote || thread.staff))
        val saved = request(ticketPath(thread.staff, thread.id) + "/replies", buildJsonObject {
            put("text", message.trim())
            require(Regex("[a-f0-9-]{36}").matches(key))
            put("requestKey", key)
            if (images.isNotEmpty()) put("attachments", attachmentIds(images))
            if (thread.staff) put("note", internalNote)
        })
        if (saved.text("id") != thread.id) throw ProtocolFailure()
    }
    @Synchronized fun importantNotifications(cursor: String? = null): NativeInbox {
        require(cursor == null || Regex("[a-f0-9]{24}").matches(cursor))
        return NativeInbox.from(request("/api/notifications/inbox", query = "important" to "1",
            extraQuery = cursor?.let { listOf("cursor" to it) } ?: emptyList()))
    }
    @Synchronized fun readNotification(id: String) {
        require(Regex("[a-f0-9]{24}").matches(id))
        request("/api/notifications/" + id + "/read", fields(), method = "PATCH", allowEmpty = true)
    }
    private fun fields(vararg values: Pair<String, String>) = buildJsonObject { values.forEach { put(it.first, it.second) } }
    private fun refreshCsrf() {
        val csrf = request("/api/system/csrf-token").text("csrfToken")
        if (csrf.isBlank() || csrf != cookies.csrf()) throw ProtocolFailure()
    }
    @Synchronized fun methods(identifier: String = ""): LoginMethods =
        request("/api/auth/login/methods", query = "identifier" to identifier.trim().take(320)).let {
            LoginMethods(it.flag("google"), it.flag("facebook"), it.flag("telegram"), it.flag("captcha"), it.flag("captchaRequired"),
                "registrationEnabled" in it && it.flag("registrationEnabled"))
        }

    // The website remains authoritative. Only this allowlisted field is editable here.
    @Synchronized fun changeSiteName(raw: String): String {
        val value = raw.trim()
        require(value.isNotEmpty() && value.length <= 120 && value.none { it.isISOControl() })
        val result = request("/api/admin/site-settings", buildJsonObject {
            put("appName", value)
        }, method = "PUT")
        val returned = result.text("appName")
        if (returned != value) throw ProtocolFailure()
        return returned
    }
    @Synchronized fun updateSitePreferences(expected: SitePreferences, proposed: SitePreferences): SitePreferences {
        val before = expected.checked()
        val after = proposed.checked()
        val changed = linkedMapOf<String, String>()
        if (after.appName != before.appName) changed["appName"] = after.appName
        if (after.description != before.description) changed["description"] = after.description
        if (after.theme != before.theme) changed["theme"] = after.theme
        if (after.pageLoader != before.pageLoader) changed["pageLoader"] = after.pageLoader
        if (after.language != before.language) changed["language"] = after.language
        require(changed.isNotEmpty())
        // Preflight is not an atomic CAS; server is still authoritative.
        val latest = SitePreferences.from(request("/api/admin/site-settings"))
        if (latest != before) throw SiteSettingsConflict()
        val response = request("/api/admin/site-settings", buildJsonObject {
            for ((key, value) in changed) put(key, value)
        }, method = "PUT")
        val saved = SitePreferences.from(response)
        if (saved != after) throw ProtocolFailure()
        return saved
    }

    // SEO draft only: publishing requires separate preview + recent-auth and is not exposed here.
    @Synchronized fun saveSeoDraft(expected: SeoDraftSummary, titleRaw: String, descriptionRaw: String): SeoDraftSummary {
        val title = titleRaw.trim()
        val description = descriptionRaw.trim()
        require(title.length <= 200 && description.length <= 500 &&
            title.none(Char::isISOControl) && description.none(Char::isISOControl))
        require(title != expected.title || description != expected.description)
        val current = request("/api/admin/seo")
        if (SeoDraftSummary.from(current) != expected) throw SiteSettingsConflict()
        val draft = current["draft"] as? JsonObject ?: throw ProtocolFailure()
        val global = draft["global"] as? JsonObject ?: throw ProtocolFailure()
        // Keep the full server draft, including pages, robots and verification, without displaying it.
        val nextGlobal = JsonObject(global.toMutableMap().apply {
            put("title", JsonPrimitive(title))
            put("description", JsonPrimitive(description))
        })
        val nextDraft = JsonObject(draft.toMutableMap().apply { put("global", nextGlobal) })
        val saved = request("/api/admin/seo/save", buildJsonObject {
            put("revision", expected.revision)
            put("requestId", java.util.UUID.randomUUID().toString())
            put("draft", nextDraft)
        })
        val next = SeoDraftSummary.from(saved)
        if (next.revision != expected.revision + 1 || next.title != title || next.description != description)
            throw ProtocolFailure()
        return next
    }

    @Synchronized fun updateAnnouncement(expected: SiteAnnouncement, proposed: SiteAnnouncement): SiteAnnouncement {
        val before = expected.checked()
        val after = proposed.checked()
        require(before != after)
        val latest = SiteAnnouncement.from(request("/api/admin/site-settings")) ?: throw ProtocolFailure()
        if (latest != before) throw SiteSettingsConflict()
        val response = request("/api/admin/site-settings", buildJsonObject {
            if (before.enabled != after.enabled) put("announcementEnabled", after.enabled)
            if (before.title != after.title) put("announcementTitle", after.title)
            if (before.content != after.content) put("announcementContent", after.content)
        }, method = "PUT")
        val result = SiteAnnouncement.from(response) ?: throw ProtocolFailure()
        if (result.enabled != after.enabled || result.title != after.title ||
            result.content != after.content || result.format != "text" ||
            result.version < before.version ||
            (before.enabled != after.enabled && result.version <= before.version))
            throw ProtocolFailure()
        return result
    }

    data class NativeStatus(val maintenance: Boolean, val siteName: String)
    @Synchronized fun nativeStatus(): NativeStatus {
        val data = request("/api/system/native-status")
        val title = data.text("siteName")
        if (title.isBlank() || title.length > 120) throw ProtocolFailure()
        return NativeStatus(data.flag("maintenance"), title)
    }
    @Synchronized fun operation(type: String, id: String): NativeOperation {
        require(NativeOperation.validId(type, id))
        return NativeOperation.from(request("/api/admin/operation-inspector/" + type + "/" + id), type, id)
    }
    @Synchronized fun adminContent(section: AdminSection, page: Int = 1, search: String = ""): AdminContent {
        return adminPage(section, page, search, null)
    }
    @Synchronized fun adminPage(section: AdminSection, page: Int, search: String, cursor: String?, status: String = "", kind: String = "",
        desk: DeskFilter = DeskFilter()): AdminContent {
        require(desk.valid(section))
        require(page in 1..10000)
        val byCursor = section in setOf(AdminSection.CATEGORIES, AdminSection.SMTP, AdminSection.TASKS, AdminSection.OUTBOX, AdminSection.SYSTEM, AdminSection.DEPOSITS, AdminSection.ORDERS, AdminSection.PRODUCTS, AdminSection.AFFILIATE, AdminSection.SUPPORT)
        require(cursor == null || byCursor && (if (section == AdminSection.TASKS)
            cursor.length <= 2048 && taskCursor.matches(cursor) else objectId.matches(cursor)))
        require(!byCursor || (page == 1) == (cursor == null))
        require(search.length <= 100 && search.none(Char::isISOControl))
        require(section in setOf(AdminSection.USERS, AdminSection.PRODUCTS) || search.isEmpty())
        require(kind.isEmpty() || section == AdminSection.PRODUCTS && kind in productKinds)
        require(status.isEmpty() || section == AdminSection.ORDERS && status in setOf("fulfilled", "refunded"))
        if (section in settingsScreens) return settingsPage(section, page, desk)
        if (section == AdminSection.STREAMS) return streamPage(page,desk)
        if (section == AdminSection.CATEGORIES) return categoryList(cursor)
        if (section in hostingScreens) return hostingPage(section,page,desk)
        if (section in apiScreens) return apiConsole(section, page, desk)
        if (section in recoverySections) return recoveryPage(section, page, desk)
        if (section in websiteSections) return websitePage(section, page, desk)
        if (section in taskReports) return taskReport(section, page, desk)
        if (section in dataSections) return dataPage(section, page, desk)
        if (section in releaseSections) return releasePage(section,page,cursor,desk)
        if (section.group == AdminGroup.CONNECTIONS) return connections(section,page,desk)
        if (section in diagnostics) return diagnosticsPage(section,page,desk)
        if (section in infraSections) return infrastructure(section, page, cursor, desk)
        if (section in activitySections) return activityPage(section, page, cursor, desk)
        if (section in monitoring) return monitorPage(section, page, cursor, desk)
        // Reuse server-protected endpoints. Do not fabricate grants or expose raw JSON to UI.
        val byteLimit = if (section in setOf(AdminSection.ORDERS, AdminSection.PRODUCTS)) MAX_ORDER_BYTES else MAX_BYTES
        val url = base.newBuilder().encodedPath(section.path).apply {
            if (section == AdminSection.ANALYTICS) addQueryParameter("days", desk.state.ifEmpty { "7" })
            if (section.pageable && section != AdminSection.FEATURES) {
                if (!byCursor) addQueryParameter("page", page.toString())
                cursor?.let { addQueryParameter(if (section in setOf(AdminSection.DEPOSITS, AdminSection.AFFILIATE)) "before" else "cursor", it) }
                if (section == AdminSection.ORDERS) addQueryParameter("limit", ORDER_LIMIT)
                else addQueryParameter("limit", "20")
                if (section == AdminSection.AUDIT) addQueryParameter("view", "summary")
                if (desk.query.isNotBlank()) addQueryParameter(when (section) {
                    AdminSection.SUPPORT -> "search"
                    AdminSection.AUDIT -> desk.state.ifEmpty { "q" }
                    else -> "q"
                }, desk.query.trim())
                if (desk.state.isNotEmpty() && section != AdminSection.AUDIT)
                    addQueryParameter(if (section == AdminSection.BACKUPS) "origin" else "status", desk.state)
                if (section == AdminSection.CRON) {
                    addQueryParameter("overview","1")
                    if (desk.cronTask.isNotEmpty()) addQueryParameter("task",desk.cronTask)
                    if (desk.assignment == "archived") addQueryParameter("archived","1")
                    else if (desk.assignment.isNotEmpty()) addQueryParameter("enabled",(desk.assignment == "enabled").toString())
                } else if (desk.assignment.isNotEmpty()) addQueryParameter(if (section == AdminSection.SUPPORT) "assignee" else "assignment", desk.assignment)
                if (kind.isNotEmpty()) addQueryParameter("kind", kind)
                if (status.isNotEmpty()) addQueryParameter("status", status)
                if (search.isNotBlank()) addQueryParameter("q", search.trim())
            }
        }.build()
        client.newCall(Request.Builder().url(url).header("Accept", "application/json")
            .header("Cache-Control", "no-store").build()).execute().use { response ->
            if (response.code in 300..399) throw ProtocolFailure()
            val body = response.body ?: throw ProtocolFailure()
            val type = body.contentType()
            if (type?.type != "application" || type.subtype != "json" || body.contentLength() > byteLimit) throw ProtocolFailure()
            val bytes = body.byteStream().use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (out.size() + count > byteLimit) throw ProtocolFailure()
                    out.write(buffer, 0, count)
                }
                out.toByteArray()
            }
            val text = try {
                Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString()
            } catch (_: Exception) { throw ProtocolFailure() }
            val content = AdminContract.parse(section, envelopeAny(response.code, text), page)
            if (section == AdminSection.ANALYTICS && content.traffic?.daily?.size != desk.state.ifEmpty { "7" }.toInt())
                throw ProtocolFailure()
            return content
        }
    }
    // One guarded edit of a regular user; admin/moderator roles and login permissions are not mutable here.
    @Synchronized fun updateAdminUser(expected: AdminUser, nameRaw: String, status: String,
                                      page: Int, search: String): AdminUser {
        val name = nameRaw.trim()
        require(Regex("^[a-fA-F0-9]{24}$").matches(expected.id))
        require(expected.role == "user" && expected.active &&
            expected.status in setOf("active", "disabled"))
        require(name.isNotEmpty() && name.length <= 200 && name.none(Char::isISOControl))
        require(status in setOf("active", "disabled"))
        require(name != expected.name || status != expected.status)
        require(page in 1..10000 && search.length <= 100 && search.none(Char::isISOControl))
        // GET preflight is best effort; server ACL/audit remains authoritative.
        val latest = adminContent(AdminSection.USERS, page, search).users
            .firstOrNull { it.id == expected.id } ?: throw AdminUserConflict()
        if (latest != expected) throw AdminUserConflict()
        val changed = buildJsonObject {
            if (name != expected.name) put("name", name)
            if (status != expected.status) put("status", status)
        }
        val result = AdminUser.from(request("/api/admin/users/" + expected.id, changed, method = "PATCH"))
            ?: throw ProtocolFailure()
        if (result.id != expected.id || result.name != name || result.status != status ||
            result.role != expected.role || result.active != expected.active ||
            result.email != expected.email) throw ProtocolFailure()
        return result
    }

    @Synchronized fun adminUserActivity(id: String): AdminUserActivity {
        require(Regex("^[a-fA-F0-9]{24}$").matches(id))
        return AdminUserActivity.from(request("/api/admin/users/" + id + "/activity", method = "GET"))
    }

    @Synchronized fun bootstrap(language: String): Bootstrap {
        cookies.language(language)
        if (!restored) {
            restored = true
            try { vault?.read()?.let { bytes -> try { cookies.restore(bytes); remember = true } finally { bytes.fill(0) } } }
            catch (_: Exception) { clearLocalSession() }
        }
        try {
            refreshCsrf()
            val methods = methods()
            return Bootstrap(methods, session())
        } catch (error: Exception) {
            throw error
        }
    }
    @Synchronized fun session(): SessionSnapshot {
        val me = try { request("/api/auth/me") } catch (error: HttpFailure) {
            if (error.code in setOf(401, 403, 423)) clearLocalSession()
            if (error.code == 401) return SessionSnapshot.Guest
            throw error
        }
        val user = me.obj("user")
        val userId = user.text("_id").takeIf { it.isNotBlank() } ?: throw ProtocolFailure()
        if (!user.flag("active") || !user.obj("permissions").flag("login")) {
            clearLocalSession()
            throw ProtocolFailure()
        }
        cookies.bindAccount(userId)
        val email = if ("emailVerification" in user) user.obj("emailVerification") else null
        if (email != null && "required" in email && email.flag("required") && !email.flag("verified")) {
            persist()
            return SessionSnapshot.EmailVerificationRequired
        }
        if (user.obj("accountControl").flag("forcePasswordChange")) {
            persist()
            return SessionSnapshot.PasswordChangeRequired
        }
        val status = try { request("$ADMIN/status") } catch (error: HttpFailure) {
            if (error.code == 401 || error.code == 423) clearLocalSession()
            if (error.code != 403 || error.key !in setOf(null, "errors.forbidden")) throw error
            cookies.forgetProof()
            persist()
            return SessionSnapshot.Verified(userId, AdminAccess(false, emptySet()))
        }
        if (!status.flag("verified")) {
            cookies.forgetProof()
            persist()
            return SessionSnapshot.AdminVerificationRequired(AdminVerification(
                status.flag("passkey"), status.flag("twoFactor")), userId)
        }
        val allowed = try { request("/api/admin/permissions") } catch (error: HttpFailure) {
            if (error.code == 401 || error.code == 423) clearLocalSession()
            if (error.code == 403) {
                cookies.forgetProof()
                persist()
            }
            throw error
        }
        val list = allowed["allowed"] as? JsonArray ?: throw ProtocolFailure()
        val grants = list.map {
            val value = (it as? JsonPrimitive)?.takeIf { v -> v.isString }?.content ?: throw ProtocolFailure()
            if (value != "*" && !GRANT.matches(value)) throw ProtocolFailure()
            value
        }.toSet()
        persist()
        return SessionSnapshot.Verified(userId, AdminAccess(grants.isNotEmpty(), grants))
    }
    private fun persist() {
        if (!remember) return
        val bytes = cookies.persistent()
        if (bytes == null) vault?.clear()
        else try { vault?.write(bytes) } finally { bytes.fill(0) }
    }
    @Synchronized fun adminActionMethods(): AdminVerification {
        val status = request("$ADMIN/action/status")
        return AdminVerification(status.flag("passkey"), status.flag("twoFactor"), status.flag("passwordAvailable"))
    }
    @Synchronized fun verifyAdminPassword(purpose: AdminPurpose, password: String, code: String) {
        require(password.length in 1..128 && code.length <= 128)
        val action = purpose == AdminPurpose.ACTION
        if (action) require(Regex("[0-9]{6}").matches(code))
        val data = buildJsonObject {
            put("currentPassword", password)
            if (code.isNotEmpty()) put("code", code)
            if (action) put("method", "totp")
        }
        val result = request(if (action) "$ADMIN/action/verify" else "$ADMIN/password", data)
        if (!result.flag(if (action) "recent" else "verified")) throw ProtocolFailure()
    }
    @Synchronized fun adminPasskeyOptions(purpose: AdminPurpose): NativePasskeyChallenge {
        val path = if (purpose == AdminPurpose.ACTION) "$ADMIN/action/passkey/options" else "$ADMIN/passkey/options"
        return NativePasskeyChallenge.from(request(path, fields(), nativePasskey = true), base.host)
    }
    @Synchronized fun verifyAdminPasskey(purpose: AdminPurpose, challenge: NativePasskeyChallenge, response: String) {
        val action = purpose == AdminPurpose.ACTION
        if (response.length > 131072) throw ProtocolFailure()
        val credential = Json.parseToJsonElement(response) as? JsonObject ?: throw ProtocolFailure()
        val result = request(if (action) "$ADMIN/action/verify" else "$ADMIN/passkey/verify", buildJsonObject {
            if (action) put("method", "passkey")
            put("challengeId", challenge.id)
            put("response", credential)
        }, nativePasskey = true)
        if (!result.flag(if (action) "recent" else "verified")) throw ProtocolFailure()
    }
    @Synchronized fun clearLocalSession() {
        cookies.clearSession()
        remember = false
        vault?.clear()
    }
    private fun ticket(data: JsonObject, handoff: CaptchaHandoff?) = JsonObject(data + if (handoff == null) emptyMap() else
        mapOf("nativeCaptcha" to fields("id" to handoff.id, "proof" to handoff.proof)))
    // Public declarations are fetched from the configured origin only, without session cookies.
    internal fun publicBindings(): JsonArray {
        val url = base.newBuilder().encodedPath("/.well-known/assetlinks.json").build()
        val request = Request.Builder().url(url).header("Accept","application/json").header("Cache-Control","no-store").build()
        client.newBuilder().cookieJar(CookieJar.NO_COOKIES).build().newCall(request).execute().use { response ->
            val body = response.body ?: throw ProtocolFailure()
            if (response.code != 200 || body.contentType()?.type != "application" || body.contentType()?.subtype != "json" ||
                body.source().request(MAX_BYTES + 1L)) throw ProtocolFailure()
            return try { Json.parseToJsonElement(body.string()) as? JsonArray ?: throw ProtocolFailure() }
            catch (_: IllegalArgumentException) { throw ProtocolFailure() }
        }
    }

    @Synchronized fun nativePasskeys(): Boolean = request("/api/auth/native/capabilities", nativePasskey = true).flag("passkeys")
    @Synchronized fun purchasePasskeyOptions() = NativePasskeyChallenge.from(
        request("/api/auth/reauthenticate/passkey/options", fields(), nativePasskey = true), base.host)
    @Synchronized fun passkeyOptions(): NativePasskeyChallenge {
        clearLocalSession(); remember = true; refreshCsrf()
        return NativePasskeyChallenge.from(request("/api/auth/login/passkey/options", buildJsonObject {}, nativePasskey = true), base.host)
    }
    @Synchronized fun passkeyLogin(challenge: NativePasskeyChallenge, response: String): LoginStep {
        if (response.length > 131072) throw ProtocolFailure()
        val credential = Json.parseToJsonElement(response) as? JsonObject ?: throw ProtocolFailure()
        return AuthContract.loginData(request("/api/auth/login/passkey/verify", buildJsonObject {
            put("challengeId", challenge.id); put("response", credential); put("remember", true)
        }, nativePasskey = true))
    }
    @Synchronized fun login(identifier: String, password: String, remember: Boolean, captcha: CaptchaHandoff? = null): LoginStep {
        require(identifier.trim().length in 1..320 && password.length in 1..128)
        clearLocalSession()
        this.remember = remember
        refreshCsrf()
        val data = buildJsonObject { put("identifier", identifier.trim()); put("password", password); put("remember", remember) }
        return AuthContract.loginData(request("/api/auth/login", ticket(data, captcha)))
    }
    @Synchronized fun challenge(previous: PendingChallenge, code: String): LoginStep {
        require(code.length <= 128)
        if (previous.kind == ChallengeKind.APPROVAL) require(code.isBlank() || Regex("[0-9]{6}").matches(code.trim()))
        val path = if (previous.kind == ChallengeKind.TWO_FACTOR) "/api/auth/login/2fa" else "/api/auth/login/approval"
        return AuthContract.loginData(request(path, buildJsonObject {
            put("challenge", previous.value); put("code", code.trim()); put("remember", remember)
        }), previous)
    }
    @Synchronized fun register(name: String, email: String, password: String, confirm: String,
        privacyConsent: Boolean, captcha: CaptchaHandoff? = null): Boolean {
        require(privacyConsent)
        require(name.trim().length in 1..200 && email.trim().length in 3..320 && NewPassword(password).valid && password == confirm)
        return request("/api/auth/register", ticket(buildJsonObject {
            put("name", name.trim()); put("email", email.trim())
            put("password", password); put("confirmPassword", confirm)
            put("privacyConsent", privacyConsent)
        }, captcha)).flag("requiresEmailVerification")
    }
    @Synchronized fun forgot(identifier: String, captcha: CaptchaHandoff? = null) {
        require(identifier.trim().length in 1..320)
        request("/api/auth/password/forgot", ticket(fields("identifier" to identifier.trim()), captcha))
    }
    @Synchronized fun reset(token: String, password: String, confirm: String) {
        require(token.length in 1..200 && NewPassword(password).valid && password == confirm)
        request("/api/auth/password/reset", fields("token" to token, "password" to password, "confirmPassword" to confirm))
        clearLocalSession()
    }
    @Synchronized fun resendVerification() {
        request("/api/auth/email/verification/send", fields())
    }
    @Synchronized fun verifyEmail(token: String) {
        require(token.length in 1..200)
        request("/api/auth/email/verification/confirm", fields("token" to token))
    }
    @Synchronized fun changePassword(current: String, password: String, confirm: String) {
        require(current.length in 1..128 && NewPassword(password).valid && password == confirm)
        request("/api/auth/password/change", fields("currentPassword" to current, "newPassword" to password, "confirmPassword" to confirm))
    }
    @Synchronized fun reauthenticate(password: String, code: String) {
        require(password.length in 1..128 && code.length <= 128)
        if (!request("/api/auth/reauthenticate", fields("currentPassword" to password, "code" to code)).flag("recent"))
            throw ProtocolFailure()
    }
    @Synchronized fun logout() {
        request("/api/auth/logout", fields())
        clearLocalSession()
    }
    // Server opens the same explicit admin entry as the website; client never fabricates its cookie.
    @Synchronized fun adminEntry() {
        request("/api/auth/native/admin-entry", fields())
    }
    @Synchronized fun beginCaptcha(action: String, identifier: String): CaptchaHandoff {
        require(action in setOf("login", "register", "forgot_password"))
        val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val proof = bytes.toByteString().base64Url().trimEnd('=')
        bytes.fill(0)
        val hash = MessageDigest.getInstance("SHA-256").digest(proof.toByteArray(Charsets.US_ASCII)).toByteString().base64Url().trimEnd('=')
        val id = request("/api/auth/native/captcha/start", fields("action" to action, "identifier" to identifier.trim(),
            "proofChallenge" to hash)).text("id")
        if (!Regex("[a-f0-9]{64}").matches(id)) throw ProtocolFailure()
        return CaptchaHandoff(id, proof, base.newBuilder().encodedPath("/auth/native-captcha").addQueryParameter("id", id).addQueryParameter("admin", "1").build().toString())
    }
    companion object {
        private const val ADMIN = "/api/auth/admin-access"
        private const val MAX_BYTES = 262144
        // The server includes delivery in list and receipt responses. Bound the page even
        // with two orders × 20 lines × 10,000 UTF-16 units × six JSON escape bytes.
        private const val ORDER_LIMIT = "2"
        private const val MAX_ORDER_BYTES = 3 * 1024 * 1024
        private val GRANT = Regex("[a-z][a-z0-9_.-]{1,80}")
    }
}
