package pro.quangit.core

import kotlinx.serialization.json.*

enum class AdminSection(val grant: String?, val path: String) {
    OVERVIEW(null, "/api/admin"),
    USERS("users.read", "/api/admin/users"),
    ADDONS("addons.manage", "/api/admin/addons"),
    SYSTEM("system.read", "/api/admin/system/monitor"),
    AUDIT("audit.read", "/api/admin/audit");

    fun permitted(access: AdminAccess): Boolean = access.available && (grant == null || access.can(grant))
}

data class AdminRow(val title: String, val detail: String)
data class AdminContent(val metrics: List<AdminRow>, val rows: List<AdminRow>)

object AdminContract {
    private fun JsonElement?.objOrNull() = this as? JsonObject
    private fun JsonElement?.arrayOrEmpty() = this as? JsonArray ?: JsonArray(emptyList())
    private fun JsonObject.value(key: String): String? =
        (this[key] as? JsonPrimitive)?.takeUnless { it == JsonNull }?.content?.take(120)
    private fun row(title: String?, detail: String?): AdminRow? =
        title?.takeIf { it.isNotBlank() }?.let { AdminRow(it.take(120), (detail ?: "").take(240)) }

    fun parse(section: AdminSection, data: JsonElement): AdminContent {
        val obj = data.objOrNull()
        val metrics = mutableListOf<AdminRow>()
        val rows = mutableListOf<AdminRow>()
        when (section) {
            AdminSection.OVERVIEW -> {
                if (obj == null) throw ProtocolFailure()
                for (key in listOf("users", "admins", "cronJobs", "backups"))
                    obj.value(key)?.let { metrics.add(AdminRow(key, it)) }
            }
            AdminSection.USERS -> {
                if (obj == null) throw ProtocolFailure()
                obj.value("total")?.let { metrics.add(AdminRow("total", it)) }
                for (user in obj["items"].arrayOrEmpty()) {
                    val item = user.objOrNull() ?: throw ProtocolFailure()
                    row(item.value("name") ?: item.value("username"), item.value("email") ?: item.value("role"))?.let(rows::add)
                }
            }
            AdminSection.ADDONS -> {
                val array = data as? JsonArray ?: throw ProtocolFailure()
                for (addon in array) {
                    val item = addon.objOrNull() ?: throw ProtocolFailure()
                    val manifest = item["manifest"].objOrNull()
                    row(manifest?.value("name") ?: item.value("name") ?: item.value("_id"),
                        manifest?.value("version") ?: item.value("enabled"))?.let(rows::add)
                }
            }
            AdminSection.SYSTEM -> {
                if (obj == null) throw ProtocolFailure()
                val latest = obj["latest"].objOrNull()
                for (key in listOf("status", "checkedAt", "reason"))
                    latest?.value(key)?.let { metrics.add(AdminRow(key, it)) }
                if (latest != null && metrics.isEmpty()) metrics.add(AdminRow("monitor", "available"))
            }
            AdminSection.AUDIT -> {
                if (obj == null) throw ProtocolFailure()
                for (event in obj["items"].arrayOrEmpty()) {
                    val item = event.objOrNull() ?: throw ProtocolFailure()
                    row(item.value("action"), listOfNotNull(item.value("resource"), item.value("createdAt")).joinToString(" · "))?.let(rows::add)
                }
            }
        }
        return AdminContent(metrics, rows.take(20))
    }
}
