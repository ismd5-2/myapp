package com.ismd5.core

import kotlinx.serialization.json.*

data class PendingReview(val section: AdminSection, val id: String, val reference: String, val amount: Long,
                         val user: String, val note: String) {
    fun canReview(access: AdminAccess) = section.permitted(access) && when (section) {
        AdminSection.DEPOSITS -> access.can("deposits.write")
        AdminSection.AFFILIATE -> access.can("affiliate.write")
        else -> false
    }
    companion object {
        internal fun from(section: AdminSection, row: JsonObject): PendingReview? {
            if (section !in setOf(AdminSection.DEPOSITS, AdminSection.AFFILIATE) ||
                row.display("status") != "pending") return null
            val user = row.id(if (section == AdminSection.DEPOSITS) "userId" else "referrerId")
            return PendingReview(section, row.id(), row.text("reference"), row.number("amount", 1),
                listOf(row.display("userName"), user).filter(String::isNotBlank).joinToString(" · "), row.display("note", 500))
        }
    }
}

fun NativeApi.review(access: AdminAccess, item: PendingReview, approve: Boolean, reason: String, verified: Boolean) {
    require(item.canReview(access) && objectId.matches(item.id) && reason.trim().length in 1..500)
    val deposit = item.section == AdminSection.DEPOSITS
    require(!deposit || !approve || verified)
    val status = if (deposit) (if (approve) "approved" else "rejected") else (if (approve) "available" else "canceled")
    val path = item.section.path + "/" + item.id + if (deposit) "/review" else "/decision"
    val result = request(path, buildJsonObject {
        put("reason", reason.trim())
        if (deposit) {
            put("status", status)
            put("paymentVerified", approve && verified)
        } else put("decision", if (approve) "approve" else "cancel")
    }).obj(if (deposit) "deposit" else "commission")
    if (result.id() != item.id || result.text("status") != status || result.number("amount") != item.amount ||
        result.text("reference") != item.reference) throw ProtocolFailure()
}
