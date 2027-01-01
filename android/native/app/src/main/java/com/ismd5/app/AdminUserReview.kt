package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*

private fun reviewTitle(area: ReviewArea) = when (area) {
    ReviewArea.TICKETS -> R.string.ur_tickets
    ReviewArea.ORDERS -> R.string.ur_orders
    ReviewArea.ENTITLEMENTS -> R.string.ur_rights
    ReviewArea.LEDGER -> R.string.ur_wallet
    ReviewArea.ADDONS -> R.string.ur_addons
    ReviewArea.SESSIONS -> R.string.ur_sessions
}

@Composable private fun ReviewLineCard(area: ReviewArea, item: ReviewLine) {
    if (area == ReviewArea.SESSIONS) {
        if (item.label.isNotEmpty()) Text(stringResource(R.string.ur_created,localTime(item.label)))
        if (item.state.isNotEmpty()) Caption(stringResource(R.string.ur_used,localTime(item.state)))
    } else {
        Text(item.label,style=MaterialTheme.typography.titleMedium)
        Text(when (item.state) {
            "active" -> stringResource(R.string.channel_active)
            "disabled" -> stringResource(R.string.ac_disabled)
            "revoked" -> stringResource(R.string.ac_revoked)
            else -> stateName(item.state)
        })
        if (item.amount != null) {
            Text(if (area == ReviewArea.ENTITLEMENTS) stringResource(R.string.ur_units,requireNotNull(item.amount))
                else money(item.amount,item.currency))
        }
    }
    if (item.at.isNotEmpty()) Caption(stringResource(when (area) {
        ReviewArea.ENTITLEMENTS, ReviewArea.SESSIONS -> R.string.ac_expiry
        ReviewArea.ADDONS -> R.string.ur_opened
        ReviewArea.TICKETS -> R.string.ur_updated
        else -> R.string.ur_created
    },localTime(item.at)))
    HorizontalDivider()
}

@Composable internal fun AccountReviewDialog(report: AccountReport, access: AdminAccess, viewer: String,
                                             busy: Boolean, drill: (AdminDrill?) -> Unit) {
    var confirm by remember(report,viewer,access) { mutableStateOf(false) }
    val revoke = report.mayRevoke(viewer) && access.can("users.write")
    DetailDialog(report.user.name,{ if (!busy) drill(null) }) {
        Caption(report.user.email)
        Caption(stringResource(R.string.ur_limit))
        if (report.revoked != null && access.can("users.write"))
            Text(stringResource(R.string.ur_revoked,requireNotNull(report.revoked)))
        OutlinedButton({ drill(AdminDrill.UserReview(report.user)) },enabled=!busy) {
            Text(stringResource(R.string.admin_refresh))
        }
        for ((area,rows) in report.parts) {
            if (!access.can(area.grant)) continue
            var open by remember(report,area) { mutableStateOf(false) }
            TextButton({ open = !open },enabled=!busy) {
                Text(stringResource(reviewTitle(area))+" ("+rows.size+") "+if (open) "−" else "+")
            }
            if (!open) continue
            if (rows.isEmpty()) Caption(stringResource(R.string.admin_empty))
            for (row in rows) ReviewLineCard(area,row)
            if (area == ReviewArea.SESSIONS && revoke)
                OutlinedButton({ confirm = true },enabled=!busy) { Text(stringResource(R.string.ur_revoke)) }
        }
    }
    if (confirm && revoke) ConfirmAction(R.string.ur_confirm,busy,{ confirm = false },{
        confirm = false
        drill(AdminDrill.UserReview(report.user,report))
    }) {
        Text(report.user.name)
        Text(report.user.email)
        Caption(stringResource(R.string.ur_warning))
    }
}
