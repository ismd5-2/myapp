package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.AdminAccess
import com.ismd5.core.AdminContent
import com.ismd5.core.AdminGroup
import com.ismd5.core.AdminUser
import com.ismd5.core.AdminUserActivity
import com.ismd5.core.AdminAuditEvent
import com.ismd5.core.AdminAuditPage
import com.ismd5.core.AdminSection
import com.ismd5.core.SitePreferences
import com.ismd5.core.SiteAnnouncement
import com.ismd5.core.SeoDraftSummary

private fun sectionLabel(section: AdminSection) = when (section) {
    AdminSection.OVERVIEW -> R.string.admin_overview
    AdminSection.USERS -> R.string.admin_users
    AdminSection.ADDONS -> R.string.admin_addons
    AdminSection.AUDIT -> R.string.admin_audit
    AdminSection.PERMISSIONS -> R.string.admin_permissions
    AdminSection.SITE -> R.string.admin_site
    AdminSection.SEO -> R.string.admin_seo
    AdminSection.ANALYTICS -> R.string.admin_analytics
    AdminSection.FEATURES -> R.string.admin_features
    AdminSection.WALLETS -> R.string.admin_wallets
    AdminSection.DEPOSITS -> R.string.admin_deposits
    AdminSection.PRODUCTS -> R.string.admin_products
    AdminSection.ORDERS -> R.string.admin_orders
    AdminSection.AFFILIATE -> R.string.admin_affiliate
    AdminSection.SYSTEM -> R.string.admin_system
    AdminSection.CRON -> R.string.admin_cron
    AdminSection.BACKUPS -> R.string.admin_backups
    AdminSection.EMAILS -> R.string.admin_emails
    AdminSection.JOBS -> R.string.admin_jobs
    AdminSection.INCIDENTS -> R.string.admin_incidents
    AdminSection.STORAGE -> R.string.admin_storage
    AdminSection.SECURITY -> R.string.admin_security
    AdminSection.MIGRATIONS -> R.string.admin_migrations
}
private fun groupLabel(group: AdminGroup) = when (group) {
    AdminGroup.HOME -> R.string.admin_group_home
    AdminGroup.WEBSITE -> R.string.admin_group_website
    AdminGroup.BUSINESS -> R.string.admin_group_business
    AdminGroup.OPERATIONS -> R.string.admin_group_operations
}
private fun metricLabel(key: String) = when (key) {
    "users" -> R.string.metric_users
    "admins" -> R.string.metric_admins
    "cronJobs" -> R.string.metric_cron
    "backups" -> R.string.metric_backups
    "total" -> R.string.metric_total
    "appName" -> R.string.metric_app_name
    "theme" -> R.string.metric_theme
    "language" -> R.string.metric_language
    "pageLoader" -> R.string.metric_page_loader
    "maintenance" -> R.string.metric_maintenance
    "revision", "version" -> R.string.metric_revision
    "publishedRevision" -> R.string.metric_published_revision
    "publishedAt" -> R.string.metric_published
    "visitors" -> R.string.metric_visitors
    "sessions" -> R.string.metric_sessions
    "pageViews" -> R.string.metric_pageviews
    "blocked" -> R.string.metric_blocked
    "challenges" -> R.string.metric_challenges
    "quarantined" -> R.string.metric_quarantined
    "files" -> R.string.metric_files
    "bytes", "used" -> R.string.metric_storage
    else -> R.string.metric_system
}

@Composable private fun SiteSettingsEditor(
    current: SitePreferences, busy: Boolean, save: (SitePreferences) -> Unit
) {
    var description by remember(current) { mutableStateOf(current.description) }
    var theme by remember(current) { mutableStateOf(current.theme) }
    var loader by remember(current) { mutableStateOf(current.pageLoader) }
    var language by remember(current) { mutableStateOf(current.language) }
    var pending by remember { mutableStateOf<SitePreferences?>(null) }
    val proposed = current.copy(description = description.trim(), theme = theme,
        pageLoader = loader, language = language)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(stringResource(R.string.admin_site_preferences), style = MaterialTheme.typography.titleMedium)
        OutlinedTextField(
            value = description,
            onValueChange = { if (it.length <= 500) description = it },
            modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !busy,
            label = { Text(stringResource(R.string.admin_site_description)) }
        )
        Text(stringResource(R.string.metric_theme), style = MaterialTheme.typography.labelLarge)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("system" to R.string.admin_theme_auto, "light" to R.string.admin_theme_light,
                "dark" to R.string.admin_theme_dark).forEach { (key, text) ->
                FilterChip(selected = theme == key, onClick = { theme = key }, enabled = !busy,
                    label = { Text(stringResource(text)) })
            }
        }
        Text(stringResource(R.string.metric_page_loader), style = MaterialTheme.typography.labelLarge)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("metronic" to R.string.admin_loader_default, "skeleton" to R.string.admin_loader_skeleton)
                .forEach { (key, text) ->
                    FilterChip(selected = loader == key, onClick = { loader = key }, enabled = !busy,
                        label = { Text(stringResource(text)) })
                }
        }
        Text(stringResource(R.string.metric_language), style = MaterialTheme.typography.labelLarge)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("vi" to R.string.admin_language_vi, "en" to R.string.admin_language_en)
                .forEach { (key, text) ->
                    FilterChip(selected = language == key, onClick = { language = key },
                        enabled = !busy, label = { Text(stringResource(text)) })
                }
        }
        OutlinedButton(onClick = { pending = proposed },
            enabled = !busy && proposed != current && description.none(Char::isISOControl)) {
            Text(stringResource(R.string.admin_save_preferences))
        }
    }
    pending?.let { choice ->
        AlertDialog(
            onDismissRequest = { pending = null },
            title = { Text(stringResource(R.string.admin_confirm_preferences)) },
            text = { Text(stringResource(R.string.admin_confirm_preferences_help)) },
            confirmButton = {
                TextButton(onClick = { pending = null; save(choice) }, enabled = !busy) {
                    Text(stringResource(R.string.admin_confirm))
                }
            },
            dismissButton = {
                TextButton(onClick = { pending = null }) { Text(stringResource(R.string.admin_cancel)) }
            }
        )
    }
}

@Composable private fun SeoDraftEditor(
    current: SeoDraftSummary, busy: Boolean, save: (String, String) -> Unit
) {
    var title by remember(current) { mutableStateOf(current.title) }
    var description by remember(current) { mutableStateOf(current.description) }
    var confirm by remember { mutableStateOf(false) }
    val changed = title.trim() != current.title || description.trim() != current.description
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(stringResource(R.string.admin_seo_draft_title), style = MaterialTheme.typography.titleMedium)
        Text(stringResource(R.string.admin_seo_draft_notice),
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(stringResource(R.string.admin_seo_revision, current.revision, current.publishedRevision),
            style = MaterialTheme.typography.labelMedium)
        OutlinedTextField(value = title, onValueChange = { if (it.length <= 200) title = it },
            modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !busy,
            label = { Text(stringResource(R.string.admin_seo_global_title)) })
        OutlinedTextField(value = description, onValueChange = { if (it.length <= 500) description = it },
            modifier = Modifier.fillMaxWidth(), maxLines = 3, minLines = 2, enabled = !busy,
            label = { Text(stringResource(R.string.admin_seo_global_description)) })
        OutlinedButton(onClick = { confirm = true },
            enabled = changed && !busy && title.none(Char::isISOControl) &&
                description.none(Char::isISOControl)) {
            Text(stringResource(R.string.admin_seo_save_draft))
        }
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text(stringResource(R.string.admin_seo_confirm)) },
            text = { Text(stringResource(R.string.admin_seo_confirm_help)) },
            confirmButton = {
                TextButton(onClick = {
                    confirm = false
                    save(title.trim(), description.trim())
                }, enabled = !busy) { Text(stringResource(R.string.admin_confirm)) }
            },
            dismissButton = {
                TextButton(onClick = { confirm = false }) { Text(stringResource(R.string.admin_cancel)) }
            }
        )
    }
}

@Composable private fun AnnouncementEditor(
    current: SiteAnnouncement, busy: Boolean, save: (SiteAnnouncement) -> Unit
) {
    if (current.format != "text") {
        Text(stringResource(R.string.admin_announcement_template_readonly),
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    var enabled by remember(current) { mutableStateOf(current.enabled) }
    var title by remember(current) { mutableStateOf(current.title) }
    var content by remember(current) { mutableStateOf(current.content) }
    var confirm by remember { mutableStateOf(false) }
    val proposed = current.copy(enabled = enabled, title = title.trim(), content = content.trim())
    val valid = title.length <= 160 && content.length <= 5000 &&
        title.none(Char::isISOControl) &&
        content.none { it.isISOControl() && it != '\n' && it != '\r' && it != '\t' } &&
        (!enabled || content.isNotBlank())
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(stringResource(R.string.admin_announcement_heading),
            style = MaterialTheme.typography.titleMedium)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(selected = enabled, onClick = { enabled = true }, enabled = !busy,
                label = { Text(stringResource(R.string.admin_announcement_on)) })
            FilterChip(selected = !enabled, onClick = { enabled = false }, enabled = !busy,
                label = { Text(stringResource(R.string.admin_announcement_off)) })
        }
        OutlinedTextField(value = title, onValueChange = { if (it.length <= 160) title = it },
            modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !busy,
            label = { Text(stringResource(R.string.admin_announcement_title)) })
        OutlinedTextField(value = content, onValueChange = { if (it.length <= 5000) content = it },
            modifier = Modifier.fillMaxWidth(), minLines = 3, maxLines = 6, enabled = !busy,
            label = { Text(stringResource(R.string.admin_announcement_content)) })
        Text(stringResource(R.string.admin_announcement_notice),
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedButton(onClick = { confirm = true },
            enabled = !busy && valid && proposed != current) {
            Text(stringResource(R.string.admin_announcement_save))
        }
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text(stringResource(R.string.admin_announcement_confirm)) },
            text = { Text(stringResource(R.string.admin_announcement_confirm_help)) },
            confirmButton = {
                TextButton(onClick = { confirm = false; save(proposed) }, enabled = !busy) {
                    Text(stringResource(R.string.admin_confirm))
                }
            },
            dismissButton = {
                TextButton(onClick = { confirm = false }) { Text(stringResource(R.string.admin_cancel)) }
            }
        )
    }
}

@Composable private fun UsersPanel(
    users: List<AdminUser>, query: String, selected: AdminUser?,
    activity: AdminUserActivity?, failed: Boolean, busy: Boolean,
    search: (String) -> Unit, select: (String) -> Unit,
    back: () -> Unit, retry: () -> Unit,
    canEdit: Boolean, actorId: String, updateUser: (String, String) -> Unit
) {
    if (selected != null) {
        OutlinedButton(onClick = back, enabled = !busy) {
            Text(stringResource(R.string.admin_user_back))
        }
        Text(selected.name, style = MaterialTheme.typography.titleLarge)
        Text(selected.email, style = MaterialTheme.typography.bodyMedium)
        Text(stringResource(R.string.admin_user_role) + ": " + selected.role)
        Text(stringResource(R.string.admin_user_status) + ": " + selected.status)
        if (failed) {
            Text(stringResource(R.string.admin_user_activity_error), color = MaterialTheme.colorScheme.error)
            OutlinedButton(onClick = retry, enabled = !busy) { Text(stringResource(R.string.retry)) }
        } else if (activity != null) {
            Text(stringResource(R.string.admin_user_activity), style = MaterialTheme.typography.titleMedium)
            val fields = listOf(
                R.string.admin_user_login_at to activity.lastLoginAt,
                R.string.admin_user_last_seen to activity.lastSeenAt,
                R.string.admin_user_login_ip to activity.lastLoginIp,
                R.string.admin_user_last_path to activity.lastPath,
                R.string.admin_user_2fa to stringResource(if (activity.twoFactorActive)
                    R.string.admin_user_yes else R.string.admin_user_no),
                R.string.admin_user_enrolled to stringResource(if (activity.twoFactorEnrolled)
                    R.string.admin_user_yes else R.string.admin_user_no)
            )
            fields.forEach { (label, value) ->
                Text(stringResource(label), style = MaterialTheme.typography.labelMedium)
                Text(value.ifBlank { stringResource(R.string.admin_user_unknown) })
            }
            OutlinedButton(onClick = retry, enabled = !busy) {
                Text(stringResource(R.string.admin_refresh))
            }
        }
        if (canEdit && selected.role == "user" && selected.active &&
            selected.status in setOf("active", "disabled") && selected.id != actorId) {
            HorizontalDivider()
            var editedName by remember(selected.id, selected.name) { mutableStateOf(selected.name) }
            var editedStatus by remember(selected.id, selected.status) { mutableStateOf(selected.status) }
            var confirmUser by remember(selected.id) { mutableStateOf(false) }
            val validName = editedName.trim().isNotEmpty() && editedName.trim().length <= 200 &&
                editedName.none(Char::isISOControl)
            Text(stringResource(R.string.admin_user_edit_heading),
                style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(
                value = editedName,
                onValueChange = { if (it.length <= 200) editedName = it },
                enabled = !busy, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.admin_user_edit_name)) },
                singleLine = true
            )
            Text(stringResource(R.string.admin_user_edit_status),
                style = MaterialTheme.typography.labelLarge)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(selected = editedStatus == "active",
                    onClick = { editedStatus = "active" }, enabled = !busy,
                    label = { Text(stringResource(R.string.admin_user_status_active)) })
                FilterChip(selected = editedStatus == "disabled",
                    onClick = { editedStatus = "disabled" }, enabled = !busy,
                    label = { Text(stringResource(R.string.admin_user_status_disabled)) })
            }
            Text(stringResource(R.string.admin_user_edit_notice),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
            OutlinedButton(
                onClick = { confirmUser = true }, enabled = !busy && validName &&
                    (editedName.trim() != selected.name || editedStatus != selected.status)
            ) { Text(stringResource(R.string.admin_user_save)) }
            if (confirmUser) AlertDialog(
                onDismissRequest = { confirmUser = false },
                title = { Text(stringResource(R.string.admin_user_confirm)) },
                text = { Text(stringResource(R.string.admin_user_confirm_help,
                    selected.name, editedName.trim(), editedStatus)) },
                confirmButton = {
                    TextButton(onClick = {
                        confirmUser = false
                        updateUser(editedName.trim(), editedStatus)
                    }, enabled = !busy && validName) { Text(stringResource(R.string.admin_confirm)) }
                },
                dismissButton = {
                    TextButton(onClick = { confirmUser = false }) {
                        Text(stringResource(R.string.admin_cancel))
                    }
                }
            )
        }
        return
    }
    var term by remember(query) { mutableStateOf(query) }
    OutlinedTextField(value = term, onValueChange = { if (it.length <= 100) term = it },
        modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !busy,
        label = { Text(stringResource(R.string.admin_user_search)) })
    OutlinedButton(onClick = { search(term.trim()) },
        enabled = !busy && term.trim() != query && term.none(Char::isISOControl)) {
        Text(stringResource(R.string.admin_user_search_action))
    }
    users.forEach { user ->
        ElevatedCard(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(user.name, style = MaterialTheme.typography.titleSmall)
                Text(user.email, style = MaterialTheme.typography.bodySmall)
                Text(user.role + " · " + user.status,
                    style = MaterialTheme.typography.labelSmall)
                OutlinedButton(onClick = { select(user.id) }, enabled = !busy) {
                    Text(stringResource(R.string.admin_user_details))
                }
            }
        }
    }
    if (users.isEmpty()) Text(stringResource(R.string.admin_empty))
}

@Composable private fun AuditPanel(
    page: AdminAuditPage, action: String, resource: String, index: Int,
    selectedId: String?, detail: AdminAuditEvent?, detailError: Boolean, busy: Boolean,
    filter: (String, String) -> Unit, changePage: (Int) -> Unit,
    select: (String) -> Unit, back: () -> Unit, retryDetail: () -> Unit
) {
    if (selectedId != null) {
        OutlinedButton(onClick = back, enabled = !busy) {
            Text(stringResource(R.string.admin_audit_back))
        }
        if (detailError) {
            Text(stringResource(R.string.admin_audit_detail_failed),
                color = MaterialTheme.colorScheme.error)
            OutlinedButton(onClick = retryDetail, enabled = !busy) {
                Text(stringResource(R.string.retry))
            }
        } else if (detail != null) {
            Text(detail.action, style = MaterialTheme.typography.titleMedium)
            listOf(
                R.string.admin_audit_resource to detail.resource,
                R.string.admin_audit_target to detail.target,
                R.string.admin_audit_time to detail.timestamp,
                R.string.admin_audit_actor to detail.actor,
                R.string.admin_audit_request to detail.requestId
            ).forEach { (label, value) ->
                Text(stringResource(label), style = MaterialTheme.typography.labelMedium)
                Text(value.ifBlank { stringResource(R.string.admin_user_unknown) })
            }
        }
        return
    }
    var actionTerm by remember(action) { mutableStateOf(action) }
    var resourceTerm by remember(resource) { mutableStateOf(resource) }
    Text(stringResource(R.string.admin_audit_heading),
        style = MaterialTheme.typography.titleMedium)
    OutlinedTextField(value = actionTerm,
        onValueChange = { if (it.length <= 120) actionTerm = it },
        modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !busy,
        label = { Text(stringResource(R.string.admin_audit_action_filter)) })
    OutlinedTextField(value = resourceTerm,
        onValueChange = { if (it.length <= 80) resourceTerm = it },
        modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !busy,
        label = { Text(stringResource(R.string.admin_audit_resource_filter)) })
    OutlinedButton(onClick = { filter(actionTerm.trim(), resourceTerm.trim()) },
        enabled = !busy && actionTerm.none(Char::isISOControl) &&
            resourceTerm.none(Char::isISOControl) &&
            (actionTerm.trim() != action || resourceTerm.trim() != resource)) {
        Text(stringResource(R.string.admin_audit_apply))
    }
    page.entries.forEach { entry ->
        OutlinedCard(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(entry.action, style = MaterialTheme.typography.titleSmall)
                Text(entry.resource + " · " + entry.timestamp,
                    style = MaterialTheme.typography.bodySmall)
                if (entry.target.isNotBlank()) Text(entry.target,
                    style = MaterialTheme.typography.bodySmall)
                OutlinedButton(onClick = { select(entry.id) }, enabled = !busy) {
                    Text(stringResource(R.string.admin_audit_details))
                }
            }
        }
    }
    if (page.entries.isEmpty()) Text(stringResource(R.string.admin_empty))
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        OutlinedButton(onClick = { changePage(-1) }, enabled = index > 0 && !busy) {
            Text(stringResource(R.string.admin_previous))
        }
        Text(stringResource(R.string.admin_page, index + 1))
        OutlinedButton(onClick = { changePage(1) },
            enabled = page.nextCursor != null && !busy) {
            Text(stringResource(R.string.admin_next))
        }
    }
}

@Composable internal fun AdminDashboard(
    padding: PaddingValues, siteName: String, access: AdminAccess, section: AdminSection, page: Int,
    data: AdminContent?, busy: Boolean, failed: Boolean,
    select: (AdminSection) -> Unit, changePage: (Int) -> Unit,
    retry: () -> Unit, refreshSession: () -> Unit, logout: () -> Unit,
    changeSiteName: (String) -> Unit, updateSitePreferences: (SitePreferences) -> Unit,
    saveSeoDraft: (String, String) -> Unit,
    updateAnnouncement: (SiteAnnouncement) -> Unit,
    userQuery: String, selectedUser: AdminUser?, userActivity: AdminUserActivity?, userActivityError: Boolean,
    searchUsers: (String) -> Unit, selectUser: (String) -> Unit,
    backToUsers: () -> Unit, retryUserActivity: () -> Unit,
    canWriteUsers: Boolean, currentUserId: String, updateUser: (String, String) -> Unit,
    auditAction: String, auditResource: String, auditIndex: Int,
    auditSelectedId: String?, auditDetail: AdminAuditEvent?, auditDetailError: Boolean,
    filterAudit: (String, String) -> Unit, changeAuditPage: (Int) -> Unit,
    selectAudit: (String) -> Unit, backAudit: () -> Unit, retryAuditDetail: () -> Unit
) {
    var group by remember { mutableStateOf(section.group) }
    val allowed = remember(access) { AdminSection.entries.filter { it.permitted(access) } }
    val sitePreferences = data?.sitePreferences
    val seoDraft = data?.seoDraft
    val announcement = data?.announcement
    var draftName by remember(siteName) { mutableStateOf(siteName) }
    var confirmName by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().padding(padding).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(siteName, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
        Text(stringResource(R.string.admin_dashboard), style = MaterialTheme.typography.headlineSmall)
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AdminGroup.entries.filter { candidate -> allowed.any { it.group == candidate } }.forEach { item ->
                FilterChip(selected = group == item, onClick = {
                    group = item
                    allowed.firstOrNull { it.group == item }?.let(select)
                }, enabled = !busy,
                    label = { Text(stringResource(groupLabel(item))) })
            }
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            allowed.filter { it.group == group }.forEach { item ->
                FilterChip(selected = section == item, onClick = { select(item) }, enabled = !busy,
                    label = { Text(stringResource(sectionLabel(item))) })
            }
        }
        Text(stringResource(if ((section == AdminSection.SITE && access.can("settings.write")) ||
            (section == AdminSection.SEO && access.can("seo.write")) ||
            (section == AdminSection.USERS && canWriteUsers))
            R.string.admin_edit_limited else R.string.admin_readonly),
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (confirmName && section == AdminSection.SITE && access.can("settings.write")) {
            AlertDialog(
                onDismissRequest = { confirmName = false },
                title = { Text(stringResource(R.string.admin_confirm_site_name)) },
                text = { Text(draftName.trim()) },
                confirmButton = {
                    TextButton(onClick = {
                        confirmName = false
                        changeSiteName(draftName.trim())
                    }, enabled = !busy) { Text(stringResource(R.string.admin_confirm)) }
                },
                dismissButton = {
                    TextButton(onClick = { confirmName = false }) {
                        Text(stringResource(R.string.admin_cancel))
                    }
                }
            )
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (section == AdminSection.SITE && access.can("settings.write") &&
                sitePreferences != null && !failed) {
                OutlinedTextField(value = draftName, onValueChange = {
                    if (it.length <= 120) draftName = it
                }, enabled = !busy, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    label = { Text(stringResource(R.string.metric_app_name)) })
                OutlinedButton(onClick = { confirmName = true },
                    enabled = !busy && draftName.trim().isNotEmpty() &&
                        draftName.trim() != siteName && draftName.none(Char::isISOControl)) {
                    Text(stringResource(R.string.admin_save_site_name))
                }
                SiteSettingsEditor(sitePreferences, busy, updateSitePreferences)
                if (announcement != null) {
                    HorizontalDivider()
                    AnnouncementEditor(announcement, busy, updateAnnouncement)
                }
                HorizontalDivider()
            }
            if (section == AdminSection.SEO && access.can("seo.write") &&
                seoDraft != null && !failed) {
                SeoDraftEditor(seoDraft, busy, saveSeoDraft)
                HorizontalDivider()
            }
            if (failed) {
                Text(stringResource(R.string.admin_load_failed), color = MaterialTheme.colorScheme.error)
                OutlinedButton(onClick = retry, enabled = !busy) { Text(stringResource(R.string.retry)) }
            } else if (!busy && data != null) {
                data.metrics.forEach { metric ->
                    ElevatedCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(14.dp)) {
                            Text(stringResource(metricLabel(metric.title)),
                                style = MaterialTheme.typography.labelMedium)
                            Text(metric.detail, style = MaterialTheme.typography.titleMedium)
                        }
                    }
                }
                if (section == AdminSection.USERS) {
                    UsersPanel(data.users, userQuery, selectedUser, userActivity, userActivityError,
                        busy, searchUsers, selectUser, backToUsers, retryUserActivity,
                        canWriteUsers, currentUserId, updateUser)
                }
                if (section == AdminSection.AUDIT && data.audit != null) {
                    AuditPanel(data.audit, auditAction, auditResource, auditIndex, auditSelectedId,
                        auditDetail, auditDetailError, busy, filterAudit, changeAuditPage,
                        selectAudit, backAudit, retryAuditDetail)
                }
                if (section !in setOf(AdminSection.USERS, AdminSection.AUDIT)) data.rows.forEach { row ->
                    OutlinedCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(14.dp)) {
                            Text(row.title, style = MaterialTheme.typography.titleSmall)
                            if (row.detail.isNotBlank())
                                Text(row.detail, style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
                if (section !in setOf(AdminSection.USERS, AdminSection.AUDIT) &&
                    data.metrics.isEmpty() && data.rows.isEmpty())
                    Text(stringResource(R.string.admin_empty))
                if (section.pageable && selectedUser == null) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        OutlinedButton(onClick = { changePage(-1) }, enabled = page > 1 && !busy) {
                            Text(stringResource(R.string.admin_previous))
                        }
                        Text(stringResource(R.string.admin_page, page))
                        OutlinedButton(onClick = { changePage(1) }, enabled = data.hasNext && !busy) {
                            Text(stringResource(R.string.admin_next))
                        }
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedButton(onClick = retry, enabled = !busy) {
                Text(stringResource(R.string.admin_refresh))
            }
            TextButton(onClick = refreshSession, enabled = !busy) {
                Text(stringResource(R.string.recheck))
            }
            TextButton(onClick = logout, enabled = !busy) {
                Text(stringResource(R.string.logout))
            }
        }
    }
}
