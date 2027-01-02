package com.ismd5.app

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*

private fun revisionField(key: String) = when (key) {
    "appName" -> R.string.metric_app_name
    "description" -> R.string.admin_site_description
    "theme" -> R.string.metric_theme
    "language" -> R.string.metric_language
    "pageLoader" -> R.string.metric_page_loader
    "maintenance" -> R.string.metric_maintenance
    "timeZone" -> R.string.ws_timezone
    "dateTimeFormat" -> R.string.ws_date
    "registrationEnabled" -> R.string.ws_signup
    "requireEmailVerification" -> R.string.ws_verify_email
    "singleLoginSession" -> R.string.ws_single
    "contactEmail" -> R.string.ws_contact
    "announcementContent" -> R.string.ws_body
    "announcementFormat" -> R.string.ws_format
    "announcementTitle" -> R.string.admin_announcement_title
    "announcementEnabled" -> R.string.ws_visibility
    else -> null
}


@Composable internal fun websiteLabel(key: String): String = when (key) {
    "4xx", "5xx" -> key
    else -> stringResource(when (key) {
        "general" -> R.string.ws_general
        "announcement" -> R.string.ws_announcement
        "pending" -> R.string.ws_pending
        "processing" -> R.string.ws_processing
        "spike" -> R.string.ws_spike
        "page" -> R.string.ws_page
        "scroll" -> R.string.ws_scroll
        "override" -> R.string.ws_override
        "disabled" -> R.string.ac_disabled
        "missing" -> R.string.cfg_missing
        "review" -> R.string.cfg_review
        "stored" -> R.string.cfg_stored
        "defaults" -> R.string.cfg_defaults
        "sensitive" -> R.string.cfg_sensitive
        "public" -> R.string.cfg_public
        "", "completed", "failed", "cancelled" -> deskLabel(key)
        else -> R.string.mon_unknown
    })
}

@Composable private fun DeliveryCard(item: WebsiteRecord.Delivery, access: AdminAccess, busy: Boolean,
                                      drill: (AdminDrill?) -> Unit) {
    Text(item.title, style = MaterialTheme.typography.titleMedium)
    Text(websiteLabel(item.state))
    Caption(stringResource(R.string.ws_schedule, localTime(item.at)))
    Caption(stringResource(R.string.ws_processed, item.processed, item.total, item.skipped))
    if (!item.cancellable || !AdminSection.DELIVERIES.permitted(access)) return
    var confirm by remember(item) { mutableStateOf(false) }
    OutlinedButton({ confirm = true }, enabled = !busy) { Text(stringResource(R.string.ws_cancel)) }
    if (confirm) ConfirmAction(R.string.ws_confirm, busy, { confirm = false }, {
        confirm = false
        drill(AdminDrill.CancelDelivery(item))
    }) {
        Text(item.title, style = MaterialTheme.typography.titleMedium)
        Text(stringResource(R.string.ws_schedule, localTime(item.at)))
        Text(stringResource(R.string.ws_audience, item.total))
        Text(stringResource(R.string.ws_cancel_note))
    }
}

@Composable internal fun WebsiteCard(row: AdminRow, item: WebsiteRecord, access: AdminAccess,
                                     busy: Boolean, drill: (AdminDrill?) -> Unit) {
    when (item) {
        is WebsiteRecord.Revision -> {
            Text(websiteLabel(item.scope), style = MaterialTheme.typography.titleMedium)
            Caption(localTime(item.at))
            for (field in item.fields) {
                val label = revisionField(field)
                Text(if (label == null) field else stringResource(label))
            }
        }
        is WebsiteRecord.Delivery -> DeliveryCard(item, access, busy, drill)
        is WebsiteRecord.ErrorCount -> {
            Text(row.title, style = MaterialTheme.typography.titleMedium)
            if (item.spike) Text(stringResource(R.string.ws_spike), color = MaterialTheme.colorScheme.error)
            Text(stringResource(R.string.ws_recent, item.recent))
            Caption(stringResource(R.string.ws_comparison, item.previous, item.total))
        }
        is WebsiteRecord.Installs -> {
            Text(stringResource(R.string.ws_web), style = MaterialTheme.typography.titleMedium)
            val count = item.count
            Text(if (count == null) stringResource(R.string.ws_disabled) else stringResource(R.string.ws_month, count))
            Caption(stringResource(R.string.ws_consent))
        }
        is WebsiteRecord.Table -> {
            Text(row.title, style = MaterialTheme.typography.titleMedium)
            Caption(item.section + " · " + item.preset)
            if (item.overridden) Text(stringResource(R.string.ws_override))
            Text(websiteLabel(item.mode))
            Caption(stringResource(if (item.mode == "page") R.string.ws_page_size else R.string.ws_batch_size,
                if (item.mode == "page") item.pageSize else item.batchSize))
        }
    }
}
