package com.ismd5.core

import kotlinx.serialization.json.*

internal val objectId = Regex("[a-f0-9]{24}")
private fun JsonObject.id(key: String = "id") = text(key).takeIf(objectId::matches) ?: throw ProtocolFailure()
private fun JsonObject.display(key: String, limit: Int = 200): String =
    (get(key) as? JsonPrimitive)?.contentOrNull?.filterNot(Char::isISOControl)?.take(limit).orEmpty()
private fun JsonObject.items(key: String = "items"): List<JsonObject> =
    (get(key) as? JsonArray)?.map { it as? JsonObject ?: throw ProtocolFailure() } ?: throw ProtocolFailure()
private fun JsonObject.amount(key: String) = (get(key) as? JsonPrimitive)?.takeUnless { it.isString }
    ?.longOrNull?.takeIf { it in 0..9007199254740991L }

data class Profile(val id: String, val name: String, val username: String, val email: String, val twoFactor: Boolean) {
    companion object {
        internal fun from(u: JsonObject) = Profile(u.text("_id"), u.display("name"), u.display("username"),
            u.display("email", 320), ((u["settings"] as? JsonObject)?.get("f2a") as? JsonObject)
                ?.let { "active" in it && it.flag("active") } == true)
    }
}
data class Shortcut(val name: String, val path: String)
data class HomeSummary(val balance: Long?, val quantity: Long?, val cartTotal: Long?, val referrals: Long?,
                       val clicks: Long?, val addons: List<Shortcut>) {
    companion object {
        fun from(data: JsonObject): HomeSummary {
            fun section(key: String) = (data[key] as? JsonObject)?.takeIf { it.display("status") == "ok" }
                ?.get("data") as? JsonObject
            val cart = section("cart")
            val affiliate = section("affiliate")
            val shortcuts = (section("addons")?.get("items") as? JsonArray).orEmpty().mapNotNull {
                val entry = it as? JsonObject ?: return@mapNotNull null
                if (entry["userEnabled"] != JsonPrimitive(true)) return@mapNotNull null
                val path = (entry["href"] as? JsonPrimitive)?.content ?: return@mapNotNull null
                val name = entry.display("name", 80)
                if (name.isBlank() || !Regex("/addons/[a-zA-Z0-9-]{1,100}").matches(path)) null else Shortcut(name, path)
            }.take(4)
            return HomeSummary(section("wallet")?.amount("balance"), cart?.amount("quantity"), cart?.amount("total"),
                affiliate?.amount("users"), affiliate?.amount("clicks"), shortcuts)
        }
    }
}
data class LoginDevice(val id: String, val ip: String, val agent: String, val created: String, val expires: String,
                       val current: Boolean = false)
data class LoginSecurity(val alerts: Boolean, val approval: Boolean, val smtp: Boolean,
                         val pending: List<LoginDevice>, val sessions: List<LoginDevice>, val single: Boolean) {
    companion object {
        fun from(data: JsonObject): LoginSecurity {
            fun devices(pending: Boolean) = data.items(if (pending) "pending" else "sessions").map {
                LoginDevice(it.id(if (pending) "_id" else "id"), it.display("ip", 160), it.display("userAgent", 512),
                    it.text("createdAt"), it.text("expiresAt"), !pending && it.flag("current"))
            }.also { if (it.distinctBy(LoginDevice::id).size != it.size) throw ProtocolFailure() }
            return LoginSecurity(data.flag("loginAlerts"), data.flag("loginApproval"), data.flag("smtpReady"),
                devices(true), devices(false), data.flag("singleLoginSession"))
        }
    }
}
data class SavedPasskey(val id: String, val name: String, val created: String, val lastUsed: String) {
    companion object {
        internal fun list(data: JsonObject) = data.items().map {
            SavedPasskey(it.id(), it.text("name").take(100), it.display("createdAt"), it.display("lastUsedAt"))
        }
    }
}
enum class AccountList(val path: String) {
    ACTIVITY("/api/auth/activity"), WALLET("/api/wallet/transactions"), DEPOSITS("/api/wallet/deposits"),
    PRODUCTS("/api/shop/products"), ORDERS("/api/shop/orders"), SUPPORT("/api/support/tickets")
}
data class AccountRow(val label: String, val detail: String, val amount: Long? = null, val ticketId: String? = null)
data class AccountPage(val rows: List<AccountRow>, val cursor: String?) {
    companion object {
        fun from(type: AccountList, data: JsonObject): AccountPage {
            val rows = data.items().take(20).map {
                fun desc(vararg keys: String) = keys.map { key -> it.display(key) }.filter(String::isNotBlank).joinToString(" · ")
                when (type) {
                    AccountList.ACTIVITY -> AccountRow(it.text("type"), desc("createdAt", "ip", "userAgent"))
                    AccountList.WALLET -> AccountRow(desc("type", "reason"), desc("createdAt"), it.amount("amount"))
                    AccountList.DEPOSITS -> AccountRow(desc("reference", "code", "status"), desc("createdAt"), it.amount("amount"))
                    AccountList.PRODUCTS -> AccountRow(it.text("name"), desc("sku", "description"), it.amount("price"))
                    AccountList.ORDERS -> AccountRow(it.text("reference"), desc("status", "createdAt"), it.amount("total"))
                    AccountList.SUPPORT -> AccountRow(it.text("subject"), desc("status", "updatedAt"), ticketId = it.id())
                }
            }
            val next = ((data["nextCursor"] ?: data["next"]) as? JsonPrimitive)?.contentOrNull
            if (next != null && !validCursor(type, next)) throw ProtocolFailure()
            return AccountPage(rows, next)
        }
        internal fun validCursor(type: AccountList, cursor: String) =
            if (type == AccountList.WALLET) Regex("[1-9][0-9]{0,15}").matches(cursor) else objectId.matches(cursor)
    }
}
data class TicketMessage(val kind: String, val text: String, val at: String, val attachments: Int = 0)
data class SupportThread(val id: String, val staff: Boolean, val subject: String, val status: String,
                         val messages: List<TicketMessage>, val canReply: Boolean) {
    companion object {
        internal fun from(data: JsonObject, id: String, staff: Boolean): SupportThread {
            if (data.id() != id) throw ProtocolFailure()
            val status = data.text("status")
            val rows = data.items("messages").map {
                val kind = it.text("kind")
                if (kind !in setOf("staff", "requester") && !(staff && kind == "note")) throw ProtocolFailure()
                TicketMessage(kind, it.text("text").take(10000), it.text("at"), (it["attachments"] as? JsonArray)?.size ?: 0)
            }
            return SupportThread(id, staff, data.text("subject"), status, rows,
                status in setOf("new", "working", "waiting", "resolved") && data.display("mergedInto").isEmpty())
        }
    }
}

data class NotificationChannels(val inApp: Boolean, val email: Boolean, val push: Boolean)
data class NotificationPrefs(val channels: Map<String, NotificationChannels>) {
    companion object {
        private val optional = listOf("account", "system", "messages", "addons")
        fun from(data: JsonObject): NotificationPrefs {
            val choices = data.obj("preferences")
            return NotificationPrefs(optional.associateWith {
                val value = choices.obj(it)
                NotificationChannels(value.flag("inApp"), value.flag("email"), value.flag("push"))
            })
        }
    }
    // Mandatory security alerts cannot be disabled. Send only fields edited on this device.
    internal fun patch(next: NotificationPrefs): JsonObject {
        val changes = buildJsonObject {
            for (key in optional) {
                val old = channels.getValue(key)
                val item = next.channels.getValue(key)
                if (old != item) put(key, buildJsonObject {
                    if (old.inApp != item.inApp) put("inApp", item.inApp)
                    if (old.email != item.email) put("email", item.email)
                    if (old.push != item.push) put("push", item.push)
                })
            }
        }
        require(changes.isNotEmpty())
        return buildJsonObject { put("preferences", changes) }
    }
}
