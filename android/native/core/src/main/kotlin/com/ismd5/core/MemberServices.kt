package com.ismd5.core

import kotlinx.serialization.json.*

fun NativeApi.walletBalance(owner: String): Long {
    val data = request("/api/wallet")
    data.checkOwner(owner)
    return data.number("balance")
}

data class DepositRules(val enabled: Boolean, val minimum: Long, val maximum: Long, val hours: Int,
                        val instructions: String)
fun NativeApi.depositRules(): DepositRules {
    val data = request("/api/wallet/deposits/settings")
    val minimum = data.number("minimum", 1)
    val instructions = data.text("instructions")
    val enabled = data.flag("enabled")
    if (instructions.length > 4000 || enabled && instructions.isBlank()) throw ProtocolFailure()
    return DepositRules(enabled, minimum, data.number("maximum", minimum), data.number("hours", 1, 168).toInt(), instructions)
}

data class Deposit(val id: String, val reference: String, val status: String, val amount: Long, val expires: String,
                   val instructions: String, val note: String, val reason: String) {
    companion object {
        internal fun from(data: JsonObject): Deposit {
            val status = data.text("status")
            if (status !in setOf("pending", "expired", "approved", "rejected")) throw ProtocolFailure()
            return Deposit(data.id(), data.text("reference"), status, data.number("amount", 1),
                data.text("expiresAt"), data.text("instructions").take(4000), data.display("note", 500),
                data.display("reviewReason", 500))
        }
    }
}
fun NativeApi.requestDeposit(rules: DepositRules, amount: Long, note: String, key: String): Deposit {
    require(rules.enabled && amount in rules.minimum..rules.maximum && amount in 1..VND_LIMIT)
    require(note.length <= 500 && Regex("[a-f0-9-]{36}").matches(key))
    val result = request("/api/wallet/deposits", buildJsonObject {
        put("amount", amount); put("note", note.trim()); put("idempotencyKey", key)
    })
    return Deposit.from(result.obj("deposit")).also { if (it.amount != amount) throw ProtocolFailure() }
}

data class ReferralSummary(val code: String, val clicks: Long, val users: Long, val debt: Long,
                           val pending: Long, val available: Long)
fun NativeApi.referralSummary(): ReferralSummary {
    val data = request("/api/affiliate")
    val code = data.id("code")
    if (data.text("path") != "/r/$code") throw ProtocolFailure()
    val totals = data.items("totals").associate { it.text("_id") to it.number("amount", max = 9007199254740991L) }
    return ReferralSummary(code, data.number("clicks"), data.number("users"), data.number("debt"),
        totals["pending"] ?: 0, totals["available"] ?: 0)
}
data class Commission(val id: String, val reference: String, val amount: Long, val status: String,
                      val paid: Long?, val offset: Long?, val reason: String) {
    companion object {
        internal fun from(data: JsonObject): Commission {
            val status = data.text("status")
            if (status !in setOf("pending", "available", "paid", "canceled")) throw ProtocolFailure()
            val amount = data.number("amount", 1)
            val paid = data.amount("paidAmount")
            val offset = data.amount("offset")
            if (status == "paid" && (paid == null || offset == null || paid + offset != amount)) throw ProtocolFailure()
            return Commission(data.id(), data.text("reference"), amount, status, paid, offset, data.display("reason", 500))
        }
    }
}
fun NativeApi.transfer(fee: Commission): Commission {
    require(objectId.matches(fee.id) && fee.status == "available")
    val data = request("/api/affiliate/commissions/" + fee.id + "/transfer", buildJsonObject {})
    val paid = Commission.from(data.obj("commission"))
    if (paid.id != fee.id || paid.amount != fee.amount || paid.status != "paid") throw ProtocolFailure()
    return paid
}

private val addonId = Regex("[a-z][a-z0-9-]{2,49}")
data class MyAddon(val id: String, val name: String, val description: String, val version: String,
                   val enabled: Boolean, val pinned: Boolean)
fun NativeApi.myAddons(): List<MyAddon> {
    val entries = request("/api/addons").items().map { entry ->
        val id = entry.text("id")
        if (!addonId.matches(id) || entry.text("href") != "/addons/$id") throw ProtocolFailure()
        MyAddon(id, entry.text("name"), entry.display("description", 500), entry.display("version"),
            entry.flag("userEnabled"), entry.flag("pinned"))
    }
    if (entries.distinctBy { it.id }.size != entries.size) throw ProtocolFailure()
    return entries.sortedWith(compareByDescending<MyAddon> { it.enabled && it.pinned }.thenBy { it.name.lowercase() })
}
enum class AddonOption(val field: String) { ENABLED("enabled"), PINNED("pinned") }
fun NativeApi.setAddon(item: MyAddon, option: AddonOption, value: Boolean) {
    require(addonId.matches(item.id))
    require(option != AddonOption.PINNED || item.enabled || !value)
    val result = request("/api/addons/" + item.id + "/" + option.field,
        buildJsonObject { put(option.field, value) })
    if (result.text("id") != item.id || result.flag(option.field) != value) throw ProtocolFailure()
}

private val categoryPattern = Regex("[a-z][a-z0-9-]{0,29}")
data class TicketCategory(val id: String, val vi: String, val en: String)
fun NativeApi.categories() = request("/api/support/categories").items().map { item ->
    val id = item.text("id")
    if (!categoryPattern.matches(id)) throw ProtocolFailure()
    TicketCategory(id, item.text("vi"), item.text("en"))
}
fun NativeApi.createTicket(category: TicketCategory, subject: String, body: String, key: String, images: List<String> = emptyList()): String {
    require(categoryPattern.matches(category.id) && Regex("[a-f0-9-]{36}").matches(key))
    require(subject.trim().length in 1..160 && body.trim().length in 1..10000)
    return request("/api/support/tickets", buildJsonObject {
        put("category", category.id); put("subject", subject.trim()); put("text", body.trim())
        put("requestKey", key); put("attachments", attachmentIds(images))
    }).id()
}
internal fun attachmentIds(ids: List<String>): JsonArray {
    require(ids.size <= 5 && ids.all(objectId::matches) && ids.distinct().size == ids.size)
    return JsonArray(ids.map { JsonPrimitive(it) })
}
fun NativeApi.respond(ticket: SupportThread, stars: Int?) {
    require(!ticket.staff && !ticket.merged && objectId.matches(ticket.id))
    if (stars == null) require(ticket.status == "resolved")
    else require(ticket.status in setOf("resolved", "closed") && stars in 1..5 && ticket.rating == null)
    val action = if (stars == null) "reopen" else "rate"
    val result = request("/api/support/tickets/" + ticket.id + "/" + action,
        buildJsonObject { if (stars != null) put("rating", stars) })
    if (result.id() != ticket.id || (stars == null && result.text("status") != "working") ||
        (stars != null && result.number("rating") != stars.toLong())) throw ProtocolFailure()
}
