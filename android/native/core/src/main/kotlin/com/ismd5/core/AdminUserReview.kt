package com.ismd5.core

import kotlinx.serialization.json.*

enum class ReviewArea(val field: String, val grant: String) {
    TICKETS("tickets","support.write"), ORDERS("orders","commerce.read"),
    ENTITLEMENTS("entitlements","commerce.read"), LEDGER("wallet","wallets.read"),
    ADDONS("addons","addons.manage"), SESSIONS("sessions","users.write")
}

data class ReviewLine(val label: String, val state: String, val at: String, val amount: Long? = null,
                      val currency: String = "") {
    override fun toString() = "ReviewLine([redacted])"
}
data class AccountReport(val user: AdminUser, val parts: Map<ReviewArea,List<ReviewLine>>, val revoked: Long? = null) {
    fun mayRevoke(viewer: String) = user.id != viewer && user.role == "user" && user.active &&
        revoked == null && !parts[ReviewArea.SESSIONS].isNullOrEmpty()
    override fun toString() = "AccountReport([redacted])"
}

private fun JsonObject.reviewLine(area: ReviewArea): ReviewLine = when (area) {
    ReviewArea.TICKETS -> ReviewLine(display("subject",160),display("status",40),display("updatedAt",40))
    ReviewArea.ORDERS -> ReviewLine(display("reference",80),display("status",40),display("createdAt",40),
        number("total"),text("currency").takeIf { it in setOf("VND","XTR") } ?: throw ProtocolFailure())
    ReviewArea.ENTITLEMENTS -> ReviewLine(display("sku",100),display("status",40),display("expiresAt",40),number("units"))
    ReviewArea.LEDGER -> {
        if (text("currency") != "VND") throw ProtocolFailure()
        val type = text("type").takeIf { it in setOf("credit","debit") } ?: throw ProtocolFailure()
        ReviewLine(display("source",60),type,display("createdAt",40),number("amount",1),"VND")
    }
    ReviewArea.ADDONS -> ReviewLine(display("addon",50),if (flag("enabled")) "active" else "disabled",display("lastOpenedAt",40))
    ReviewArea.SESSIONS -> ReviewLine(display("createdAt",40),display("lastUsedAt",40),display("expiresAt",40))
}

private fun NativeApi.userReport(user: AdminUser, access: AdminAccess): AccountReport {
    val data = request("/api/admin/users/" + user.id + "/summary")
    val account = data.obj("user")
    if (data.id() != user.id || account.text("role") != user.role || account.display("status") != user.status)
        throw DeskChanged()
    val sections = data.obj("sections")
    val parts = ReviewArea.entries.filter { access.can(it.grant) && it.field in sections }.associateWith { area ->
        val entries = sections.items(area.field)
        if (entries.size > 10) throw ProtocolFailure()
        entries.map { it.reviewLine(area) }
    }
    return AccountReport(user,parts)
}

internal fun NativeApi.reviewUser(section: AdminSection, access: AdminAccess, viewer: String, content: AdminContent,
                                  command: AdminDrill.UserReview): DrillResult {
    val target = command.target
    require(section == AdminSection.USERS && objectId.matches(target.id) && content.users.singleOrNull { it.id == target.id } == target)
    require(ReviewArea.entries.any { access.can(it.grant) })
    val before = command.revoke
    if (before == null) return DrillResult.Account(userReport(target,access))
    require(access.can("users.write") && before.user == target && before.mayRevoke(viewer) &&
        (content.drill as? DrillResult.Account)?.report == before)
    val current = userReport(target,access)
    if (current.parts[ReviewArea.SESSIONS] != before.parts[ReviewArea.SESSIONS]) throw DeskChanged()
    val result = request("/api/admin/users/" + target.id + "/revoke-sessions",buildJsonObject {})
    return DrillResult.Account(current.copy(parts=current.parts-ReviewArea.SESSIONS,revoked=result.number("revoked")))
}
