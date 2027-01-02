package com.ismd5.core

import kotlinx.serialization.json.*
import java.io.IOException

class SiteSettingsConflict : IOException("Website settings changed on server")
class AdminUserConflict : IOException("User changed on server")

enum class AdminGroup { HOME, WEBSITE, BUSINESS, OPERATIONS, INFRA, CONNECTIONS }

enum class AdminSection(
    val group: AdminGroup, val grant: String?, val path: String, val pageable: Boolean = false
) {
    OVERVIEW(AdminGroup.HOME, null, "/api/admin"),
    USERS(AdminGroup.HOME, "users.read", "/api/admin/users", true),
    ADDONS(AdminGroup.HOME, "addons.manage", "/api/admin/addons"),
    SUPPORT(AdminGroup.HOME, "support.write", "/api/admin/support/tickets", true),
    AUDIT(AdminGroup.HOME, "audit.read", "/api/admin/audit", true),
    PERMISSIONS(AdminGroup.HOME, "permissions.read", "/api/admin/core/permissions"),

    SITE(AdminGroup.WEBSITE, "settings.read", "/api/admin/site-settings"),
    SEO(AdminGroup.WEBSITE, "seo.read", "/api/admin/seo"),
    ANALYTICS(AdminGroup.WEBSITE, "analytics.read", "/api/admin/analytics/dashboard"),
    FEATURES(AdminGroup.WEBSITE, "features.read", "/api/admin/core/features", true),

    WALLETS(AdminGroup.BUSINESS, "wallets.read", "/api/admin/wallets", true),
    DEPOSITS(AdminGroup.BUSINESS, "deposits.read", "/api/admin/deposits", true),
    CATEGORIES(AdminGroup.BUSINESS, "commerce.read", "/api/admin/commerce/categories", true),
    PRODUCTS(AdminGroup.BUSINESS, "commerce.read", "/api/admin/commerce/products", true),
    ORDERS(AdminGroup.BUSINESS, "commerce.read", "/api/admin/commerce/orders", true),
    AFFILIATE(AdminGroup.BUSINESS, "affiliate.read", "/api/admin/affiliate/commissions", true),

    SYSTEM(AdminGroup.OPERATIONS, "system.read", "/api/admin/system/monitor", true),
    CRON(AdminGroup.OPERATIONS, "cron.read", "/api/admin/cron", true),
    BACKUPS(AdminGroup.OPERATIONS, "backups.read", "/api/admin/backups", true),
    BACKUP_SPACE(AdminGroup.OPERATIONS, "backups.read", "/api/admin/backups/library/dashboard"),
    POINTS(AdminGroup.OPERATIONS, "backups.read", "/api/admin/backups/library/points", true),
    RECOVERY(AdminGroup.OPERATIONS, "backups.read", "/api/admin/backups/recovery", true),
    CONTINUITY(AdminGroup.OPERATIONS, "backups.read", "/api/admin/backups/overview"),
    DR_STATUS(AdminGroup.OPERATIONS, "backups.read", "/api/admin/backups/disaster-recovery/status"),
    EMAILS(AdminGroup.OPERATIONS, "email.read", "/api/admin/emails", true),
    JOBS(AdminGroup.OPERATIONS, "jobs.read", "/api/admin/core/jobs", true),
    INCIDENTS(AdminGroup.OPERATIONS, "incidents.read", "/api/admin/core/incidents", true),
    STORAGE(AdminGroup.OPERATIONS, "storage.read", "/api/admin/core/storage", true),
    SECURITY(AdminGroup.OPERATIONS, "security.read", "/api/admin/security-defense", true),
    OUTBOX(AdminGroup.OPERATIONS, "email.read", "/api/admin/outbox", true),
    WEBHOOKS(AdminGroup.OPERATIONS, "webhooks.read", "/api/admin/core/webhooks/deliveries", true),
    LOGS(AdminGroup.OPERATIONS, "system.read", "/api/admin/system/logs", true),
    EVENTS(AdminGroup.OPERATIONS, "jobs.read", "/api/admin/core/events", true),
    TRASH(AdminGroup.OPERATIONS, "trash.read", "/api/admin/core/trash", true),
    DB_HEALTH(AdminGroup.INFRA, "database.read", "/api/admin/core/database-health", true),
    DB_QUERIES(AdminGroup.INFRA, "database.performance.read", "/api/admin/core/operations/database/performance", true),
    REDIS_HISTORY(AdminGroup.INFRA, "cache.read", "/api/admin/core/operations/redis/history", true),
    REPAIRS(AdminGroup.INFRA, "repair.read", "/api/admin/core/repair/history", true),
    IMPORTS(AdminGroup.INFRA, "transfer.read", "/api/admin/core/data-transfer/history", true),
    RELEASES(AdminGroup.INFRA, "updates.read", "/api/admin/core/operations/release-dossier", true),
    SMOKE(AdminGroup.INFRA, "system.read", "/api/admin/system/release-smoke", true),
    BALANCER(AdminGroup.INFRA, "loadbalancer.read", "/api/admin/core/load-balancer", true),
    SMTP(AdminGroup.OPERATIONS, "system.read", "/api/admin/system/health/smtp/history", true),
    MOBILE(AdminGroup.WEBSITE, "settings.read", "/api/admin/mobile-app"),
    SITE_HISTORY(AdminGroup.WEBSITE, "settings.read", "/api/admin/site-settings/history", true),
    DELIVERIES(AdminGroup.WEBSITE, "notifications.write", "/api/admin/notifications/history", true),
    WEB_ERRORS(AdminGroup.WEBSITE, "settings.read", "/api/admin/error-pages/insights", true),
    INSTALLS(AdminGroup.WEBSITE, "settings.read", "/api/admin/mobile-app/installs"),
    TABLES(AdminGroup.WEBSITE, "settings.read", "/api/admin/table-presentation", true),
    ZALO(AdminGroup.CONNECTIONS, "zalo.read", "/api/admin/core/zalo", true),
    TELEGRAM(AdminGroup.CONNECTIONS, "telegram.read", "/api/admin/core/telegram", true),
    FACEBOOK(AdminGroup.CONNECTIONS, "mcp.read", "/api/admin/core/mcp/facebook/accounts", true),
    MCP(AdminGroup.CONNECTIONS, "mcp.read", "/api/admin/core/mcp", true),
    API_KEYS(AdminGroup.CONNECTIONS, "api.read", "/api/admin/core/api-management", true),
    API_ROUTES(AdminGroup.CONNECTIONS, "api.read", "/api/admin/core/api-monitor/overview", true),
    JOURNEY(AdminGroup.CONNECTIONS, "api.read", "/api/admin/core/api-monitor/journey"),
    LANGUAGES(AdminGroup.WEBSITE, "languages.read", "/api/admin/languages/schema", true),
    MAIL_SERVER(AdminGroup.WEBSITE, "email.read", "/api/admin/smtp"),
    CONFIG_KEYS(AdminGroup.WEBSITE, "settings.read", "/api/admin/configs/center/items", true),
    CONFIG_CHANGES(AdminGroup.WEBSITE, "settings.read", "/api/admin/configs/center/history", true),
    STREAMS(AdminGroup.CONNECTIONS, "api.read", "/api/admin/realtime/apps", true),
    FCM(AdminGroup.CONNECTIONS, "secrets.read", "/api/admin/core/fcm", true),
    API_HISTORY(AdminGroup.INFRA, "api.read", "/api/admin/core/api-monitor/history", true),
    TRACING(AdminGroup.INFRA, "system.read", "/api/admin/core/tracing/alerts", true),
    CAPACITY(AdminGroup.INFRA, "capacity.read", "/api/admin/core/operations/capacity", true),
    WORKERS(AdminGroup.INFRA, "jobs.read", "/api/admin/core/operations/workers", true),
    PACKAGES(AdminGroup.INFRA, "updates.read", "/api/admin/core/packages", true),
    STUCK(AdminGroup.INFRA, "tasks.read", "/api/admin/system/tasks/stuck", true),
    LOCKS(AdminGroup.INFRA, "system.read", "/api/admin/system/tasks/locks", true),
    TASK_STATS(AdminGroup.INFRA, "tasks.read", "/api/admin/system/tasks/analytics", true),
    COVERAGE(AdminGroup.INFRA, "tasks.coverage.read", "/api/admin/system/tasks/coverage", true),
    CSP(AdminGroup.INFRA, "system.read", "/api/admin/system/csp-reports", true),
    TASKS(AdminGroup.INFRA, "tasks.read", "/api/admin/system/tasks/list", true),
    DOCKER(AdminGroup.INFRA, "docker.read", "/api/admin/core/docker/inventory", true),
    CACHE(AdminGroup.INFRA, "cache.read", "/api/admin/core/cache", true),
    MODULES(AdminGroup.INFRA, "modules.read", "/api/admin/core/modules", true),
    RETENTION(AdminGroup.INFRA, "retention.read", "/api/admin/core/retention", true),
    NGINX_HOSTS(AdminGroup.INFRA, "nginx.read", "/api/admin/nginx/hosts", true),
    NGINX_RUNS(AdminGroup.INFRA, "nginx.read", "/api/admin/nginx/history", true),
    ZONES(AdminGroup.INFRA, "cloudflare.read", "/api/admin/cloudflare-manager/zones", true),
    MIGRATIONS(AdminGroup.OPERATIONS, "migrations.read", "/api/admin/core/migrations", true);

    fun permitted(access: AdminAccess): Boolean =
        access.available && (this != ZONES || access.can("system.read")) &&
            (this != DOCKER || access.can("system.read")) &&
            (this != FACEBOOK || access.can("mcp.write") && access.can("system.write")) &&
            ((this != INSTALLS && this != WEB_ERRORS) || access.can("analytics.read")) &&
            (grant == null || access.can(grant) ||
                this in setOf(TASKS, STUCK, TASK_STATS, COVERAGE) && access.can("system.read") ||
                this == COVERAGE && access.can("tasks.read"))
}

data class AdminRow(val title: String, val detail: String, val id: String? = null, val review: PendingReview? = null,
                    val order: AdminOrder? = null, val product: CatalogItem? = null, val desk: DeskItem? = null,
                    val insight: Insight? = null, val monitor: MonitorRecord? = null,
                    val activity: ActivityEntry? = null,
                    val infra: Infrastructure? = null, val connection: AdminConnection? = null,
                    val release: ReleaseEntry? = null, val record: DataRecord? = null,
                    val diagnostic: TaskRecord? = null, val website: WebsiteRecord? = null,
                    val recovery: RecoveryRecord? = null, val apiEntry: ApiEntry? = null,
                    val setting: SettingEntry? = null, val stream: StreamUsage? = null,
                    val hosting: HostingItem? = null, val category: ShopCategory? = null)

// Only safe, typed public-facing settings. Server owns all remaining settings.
data class SitePreferences(
    val appName: String, val description: String, val theme: String,
    val pageLoader: String, val language: String
) {
    fun checked(): SitePreferences {
        val name = appName.trim()
        val summary = description.trim()
        require(name.isNotEmpty() && name.length <= 120 && name.none(Char::isISOControl))
        require(summary.length <= 500 && summary.none(Char::isISOControl))
        require(theme in setOf("light", "dark", "system"))
        require(pageLoader in setOf("metronic", "skeleton"))
        require(language in setOf("vi", "en"))
        return copy(appName = name, description = summary)
    }
    companion object {
        fun from(data: JsonElement): SitePreferences {
            val obj = data as? JsonObject ?: throw ProtocolFailure()
            fun string(key: String): String =
                (obj[key] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw ProtocolFailure()
            val result = SitePreferences(string("appName"), string("description"), string("theme"),
                string("pageLoader"), string("language"))
            return try { result.checked() } catch (_: IllegalArgumentException) { throw ProtocolFailure() }
        }
    }
}
data class SeoDraftSummary(
    val revision: Int, val publishedRevision: Int,
    val title: String, val description: String
) {
    companion object {
        fun from(data: JsonElement): SeoDraftSummary {
            val obj = data as? JsonObject ?: throw ProtocolFailure()
            val revision = (obj["revision"] as? JsonPrimitive)?.intOrNull ?: throw ProtocolFailure()
            val published = (obj["publishedRevision"] as? JsonPrimitive)?.intOrNull ?: throw ProtocolFailure()
            val global = ((obj["draft"] as? JsonObject)?.get("global")) as? JsonObject ?: throw ProtocolFailure()
            fun field(key: String): String =
                (global[key] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw ProtocolFailure()
            val title = field("title")
            val description = field("description")
            if (revision < 0 || published < 0 || published > revision ||
                title.length > 200 || description.length > 500 ||
                title.any(Char::isISOControl) || description.any(Char::isISOControl)) throw ProtocolFailure()
            return SeoDraftSummary(revision, published, title, description)
        }
    }
}

data class SiteAnnouncement(
    val enabled: Boolean, val title: String, val content: String,
    val format: String, val version: Long
) {
    fun checked(): SiteAnnouncement {
        require(format == "text")
        val safeTitle = title.trim()
        val safeContent = content.trim()
        require(safeTitle.length <= 160 && safeTitle.none(Char::isISOControl))
        require(safeContent.length <= 5000 && safeContent.none {
            it.isISOControl() && it != '\n' && it != '\r' && it != '\t'
        })
        require(!enabled || safeContent.isNotBlank())
        require(version > 0)
        return copy(title = safeTitle, content = safeContent)
    }
    companion object {
        fun from(data: JsonElement): SiteAnnouncement? {
            val obj = (data as? JsonObject)?.get("announcement") as? JsonObject ?: return null
            val enabled = (obj["enabled"] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull ?: throw ProtocolFailure()
            val format = (obj["format"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                ?: throw ProtocolFailure()
            val version = (obj["version"] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull ?: throw ProtocolFailure()
            if (version <= 0 || format !in setOf("text", "template")) throw ProtocolFailure()
            // Do not copy executable template content to Android UI state.
            if (format == "template") return SiteAnnouncement(enabled, "", "", format, version)
            fun field(key: String): String =
                (obj[key] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw ProtocolFailure()
            return try {
                SiteAnnouncement(enabled, field("title"), field("content"), format, version).checked()
            } catch (_: IllegalArgumentException) { throw ProtocolFailure() }
        }
    }
}

// Native users view keeps only the explicit, safe fields needed for this screen.
data class AdminUser(val id: String, val name: String, val email: String, val role: String,
    val status: String, val active: Boolean) {
    companion object {
        private val idPattern = Regex("^[a-fA-F0-9]{24}$")
        fun from(data: JsonObject): AdminUser? {
            val id = (data["_id"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
            if (!idPattern.matches(id)) return null
            fun safe(key: String): String = (data[key] as? JsonPrimitive)
                ?.takeIf { it.isString }?.content?.take(200)?.filterNot(Char::isISOControl) ?: ""
            val name = safe("name").ifEmpty { safe("username") }.ifEmpty { safe("email") }
            val role = safe("role")
            val status = safe("status")
            if (role !in setOf("admin", "moderator", "user") ||
                status !in setOf("", "active", "disabled", "banned")) return null
            val active = (data["active"] as? JsonPrimitive)?.takeUnless { it.isString }
                ?.booleanOrNull ?: return null
            return AdminUser(id, name, safe("email"), role, status, active)
        }
    }
}

data class AdminUserActivity(val lastLoginAt: String, val lastSeenAt: String,
    val lastLoginIp: String, val lastPath: String,
    val twoFactorActive: Boolean, val twoFactorEnrolled: Boolean) {
    companion object {
        fun from(data: JsonElement): AdminUserActivity {
            val obj = data as? JsonObject ?: throw ProtocolFailure()
            fun safe(key: String): String {
                val value = obj[key] ?: return ""
                if (value == JsonNull) return ""
                val raw = (value as? JsonPrimitive)?.takeIf { it.isString }?.content
                    ?: throw ProtocolFailure()
                return raw.take(160).filterNot(Char::isISOControl)
            }
            val two = obj["twoFactor"] as? JsonObject ?: throw ProtocolFailure()
            fun flag(key: String) = (two[key] as? JsonPrimitive)
                ?.takeUnless { it.isString }?.booleanOrNull ?: throw ProtocolFailure()
            return AdminUserActivity(safe("lastLoginAt"), safe("lastSeenAt"),
                safe("lastLoginIp"), safe("lastPath"), flag("active"), flag("enrolled"))
        }
    }
}

data class AdminContent(val metrics: List<AdminRow>, val rows: List<AdminRow>, val hasNext: Boolean = false,
    val sitePreferences: SitePreferences? = null, val seoDraft: SeoDraftSummary? = null,
    val announcement: SiteAnnouncement? = null, val users: List<AdminUser> = emptyList(), val nextCursor: String? = null,
    val drill: DrillResult? = null, val partial: Boolean = false, val recording: Boolean? = null,
    val snapshotState: String? = null, val fcm: PushConfig? = null,
    val releaseStatus: ReleaseStatus? = null, val database: DatabaseSummary? = null,
    val report: TaskReport? = null, val apiSummary: ApiSummary? = null, val clock: SiteClock? = null,
    val streamState: String? = null, val traffic: TrafficReport? = null)

object AdminContract {
    private fun JsonElement?.obj() = this as? JsonObject
    private fun JsonObject.text(key: String): String? =
        (get(key) as? JsonPrimitive)?.takeUnless { it == JsonNull }?.content?.take(120)
    private fun JsonObject.first(vararg keys: String): String? =
        keys.firstNotNullOfOrNull { text(it)?.takeIf(String::isNotBlank) }
    private fun JsonObject.rows(): JsonArray {
        for (key in listOf("items", "results", "records", "commissions", "orders", "products",
            "wallets", "deposits", "features", "jobs", "incidents", "list", "entries")) {
            (get(key) as? JsonArray)?.let { return it }
        }
        return JsonArray(emptyList())
    }
    private fun metric(obj: JsonObject?, vararg keys: String): List<AdminRow> =
        keys.mapNotNull { key -> obj?.text(key)?.let { AdminRow(key, it) } }
    private fun item(title: String?, detail: String?): AdminRow? =
        title?.takeIf(String::isNotBlank)?.let { AdminRow(it.take(120), (detail ?: "").take(240)) }

    // Explicit projections; never render raw administrative JSON, credentials, HTML or URLs.
    fun parse(section: AdminSection, data: JsonElement, page: Int = 1): AdminContent {
        require(page in 1..10000)
        val obj = data.obj()
        if (section == AdminSection.ANALYTICS) return trafficContent(obj ?: throw ProtocolFailure())
        val sitePreferences = if (section == AdminSection.SITE) SitePreferences.from(data) else null
        val seoDraft = if (section == AdminSection.SEO) SeoDraftSummary.from(data) else null
        val announcement = if (section == AdminSection.SITE) SiteAnnouncement.from(data) else null
        val metrics = when (section) {
            AdminSection.OVERVIEW -> metric(obj, "users", "admins", "cronJobs", "backups")
            AdminSection.CRON -> {
                val summary = obj?.get("summary").obj()
                metric(obj,"total").map { it.copy(title="cron_matches") } + if (summary == null) emptyList() else
                    listOf("total","enabled","running","failed").map { AdminRow("cron_"+it,summary.number(it).toString()) }
            }
            AdminSection.SITE -> metric(obj, "appName", "theme", "language", "pageLoader", "maintenance")
            AdminSection.SEO -> metric(obj, "revision", "publishedRevision", "publishedAt")
            AdminSection.SYSTEM -> metric(obj?.get("latest").obj(), "status", "checkedAt", "reason")
            AdminSection.STORAGE -> metric(obj, "total", "used", "files", "bytes")
            AdminSection.SECURITY -> metric(obj, "total", "blocked", "challenges", "quarantined")
            else -> metric(obj, "total")
        }.take(8)
        if (section in setOf(AdminSection.OVERVIEW, AdminSection.SITE, AdminSection.SEO,
                AdminSection.SYSTEM, AdminSection.STORAGE, AdminSection.SECURITY) &&
            obj == null) throw ProtocolFailure()
        if (section == AdminSection.ADDONS && data !is JsonArray) throw ProtocolFailure()
        val source = when (section) {
            AdminSection.PERMISSIONS -> obj?.get("roles") as? JsonArray ?: throw ProtocolFailure()
            else -> data as? JsonArray ?: obj?.rows() ?: throw ProtocolFailure()
        }
        val users = if (section == AdminSection.USERS) source.take(20).mapNotNull { element ->
            AdminUser.from(element.obj() ?: throw ProtocolFailure())
        } else emptyList()
        val offset = if (section == AdminSection.FEATURES) (page - 1) * 20 else 0
        val rows = source.drop(offset).take(20).mapNotNull { entry ->
            val record = entry.obj() ?: throw ProtocolFailure()
            val row = when (section) {
                AdminSection.USERS -> item(record.first("name", "username", "email"),
                    record.first("email", "role"))
                AdminSection.ADDONS -> item(record["manifest"].obj()?.first("name")
                    ?: record.first("_id", "name"), record["manifest"].obj()?.first("version")
                    ?: record.first("enabled"))
                AdminSection.SUPPORT -> item(record.first("subject"), listOfNotNull(record.first("status"),
                    record.first("priority"), record.first("updatedAt")).joinToString(" · "))
                AdminSection.AUDIT -> item(record.first("action"), listOfNotNull(
                    record.first("resource"), record.first("createdAt")).joinToString(" · "))
                AdminSection.PERMISSIONS -> item(record.first("name", "key"),
                    record.first("description", "key"))
                AdminSection.FEATURES -> item(record.first("name", "key"), record.first("enabled", "rollout"))
                AdminSection.WALLETS -> item(record.first("userName", "name", "username", "userId", "user"),
                    record.first("balance", "available", "currency"))
                AdminSection.DEPOSITS -> item(record.first("reference", "code", "_id"),
                    listOfNotNull(record.first("status"), record.first("amount"), record.first("userName")).joinToString(" · "))
                AdminSection.PRODUCTS -> item(record.first("name", "title", "sku", "_id"),
                    record.first("price", "status"))
                AdminSection.ORDERS -> item(record.first("reference", "orderCode", "code", "_id", "id"),
                    listOfNotNull(record.first("status"), record.first("total"), record.first("createdAt")).joinToString(" · "))
                AdminSection.AFFILIATE -> item(record.first("code", "reference", "_id"),
                    listOfNotNull(record.first("status"), record.first("amount"), record.first("userName")).joinToString(" · "))
                AdminSection.CRON -> item(record.first("name", "key", "_id"),
                    record.first("enabled", "schedule"))
                AdminSection.BACKUPS -> item(record.first("name", "filename", "id"),
                    record.first("createdAt", "size"))
                AdminSection.EMAILS -> item(record.first("subject", "to", "_id"),
                    record.first("status", "createdAt"))
                AdminSection.JOBS -> item(record.first("name", "type", "_id"),
                    record.first("status", "createdAt"))
                AdminSection.INCIDENTS -> item(record.first("title", "name", "_id"),
                    record.first("status", "severity"))
                AdminSection.MIGRATIONS -> item(record.first("name", "id"),
                    record.first("status", "appliedAt"))
                else -> null
            }
            if (section == AdminSection.ORDERS && "userId" in record && "items" in record)
                return@mapNotNull row?.copy(order = AdminOrder.from(record))
            if (section == AdminSection.PRODUCTS && "revision" in record)
                return@mapNotNull row?.copy(product = CatalogItem.from(record))
            if (section == AdminSection.INCIDENTS || section == AdminSection.JOBS) {
                val desk = DeskItem.from(section, record)
                if (desk != null) return@mapNotNull row?.copy(id = desk.id, desk = desk)
            }
            val info = insight(section, record)
            if (info != null) {
                val backup = record.first("id")?.takeIf { section == AdminSection.BACKUPS && NativeOperation.validId("backup", it) }
                return@mapNotNull row?.copy(id = backup, insight = info)
            }
            val review = PendingReview.from(section, record)
            if (review != null) return@mapNotNull row?.copy(review = review)
            val id = record.first("_id", "id")
            val type = when (section) { AdminSection.INCIDENTS -> "incident"; AdminSection.JOBS -> "job"; AdminSection.BACKUPS -> "backup"; else -> "" }
            if (id != null && (NativeOperation.validId(type, id) || section == AdminSection.SUPPORT && objectId.matches(id))) row?.copy(id = id) else row
        }
        val total = (obj?.get("total") as? JsonPrimitive)?.intOrNull
        val cursor = obj?.first("nextCursor", "next")?.takeIf(objectId::matches)
        val more = section.pageable && when {
            section in setOf(AdminSection.DEPOSITS, AdminSection.ORDERS, AdminSection.PRODUCTS, AdminSection.AFFILIATE, AdminSection.SUPPORT) -> cursor != null
            section == AdminSection.FEATURES -> source.size > offset + 20
            total != null -> page * 20 < total
            else -> source.size >= 20
        }
        return AdminContent(metrics, rows, more, sitePreferences, seoDraft, announcement, users, cursor,
            clock = if (section == AdminSection.SITE && obj != null) SiteClock.from(obj) else null)
    }
}
