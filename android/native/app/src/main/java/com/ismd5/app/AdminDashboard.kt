package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.activity.compose.BackHandler
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.AdminAccess
import com.ismd5.core.AdminContent
import com.ismd5.core.AdminGroup
import com.ismd5.core.AdminUser
import com.ismd5.core.AdminUserActivity
import com.ismd5.core.AdminSection
import com.ismd5.core.SitePreferences
import com.ismd5.core.SiteAnnouncement
import com.ismd5.core.SeoDraftSummary
import com.ismd5.core.NativeOperation
import com.ismd5.core.PendingReview
import com.ismd5.core.AdminOrder
import com.ismd5.core.CatalogItem
import com.ismd5.core.DeskFilter
import com.ismd5.core.DeskItem
import com.ismd5.core.DeskAction
import com.ismd5.core.AdminDrill

internal fun sectionLabel(section: AdminSection) = when (section) {
    AdminSection.OVERVIEW -> R.string.admin_overview
    AdminSection.USERS -> R.string.admin_users
    AdminSection.ADDONS -> R.string.admin_addons
    AdminSection.SUPPORT -> R.string.admin_support
    AdminSection.AUDIT -> R.string.admin_audit
    AdminSection.PERMISSIONS -> R.string.admin_permissions
    AdminSection.SITE -> R.string.admin_site
    AdminSection.SEO -> R.string.admin_seo
    AdminSection.ANALYTICS -> R.string.admin_analytics
    AdminSection.FEATURES -> R.string.admin_features
    AdminSection.WALLETS -> R.string.admin_wallets
    AdminSection.DEPOSITS -> R.string.admin_deposits
    AdminSection.CATEGORIES -> R.string.cat_title
    AdminSection.PRODUCTS -> R.string.admin_products
    AdminSection.ORDERS -> R.string.admin_orders
    AdminSection.AFFILIATE -> R.string.admin_affiliate
    AdminSection.SYSTEM -> R.string.admin_system
    AdminSection.CRON -> R.string.admin_cron
    AdminSection.BACKUP_SPACE -> R.string.rc_backup_space
    AdminSection.POINTS -> R.string.rc_points
    AdminSection.RECOVERY -> R.string.rc_recovery
    AdminSection.CONTINUITY -> R.string.rc_continuity
    AdminSection.DR_STATUS -> R.string.rc_dr_status
    AdminSection.BACKUPS -> R.string.admin_backups
    AdminSection.EMAILS -> R.string.admin_emails
    AdminSection.JOBS -> R.string.admin_jobs
    AdminSection.INCIDENTS -> R.string.admin_incidents
    AdminSection.STORAGE -> R.string.admin_storage
    AdminSection.SECURITY -> R.string.admin_security
    AdminSection.OUTBOX -> R.string.act_outbox
    AdminSection.WEBHOOKS -> R.string.act_hooks
    AdminSection.LOGS -> R.string.act_logs
    AdminSection.EVENTS -> R.string.act_events
    AdminSection.TRASH -> R.string.act_trash
    AdminSection.DOCKER -> R.string.inf_docker
    AdminSection.ZALO -> R.string.channel_zalo
    AdminSection.TELEGRAM -> R.string.channel_telegram
    AdminSection.FACEBOOK -> R.string.channel_facebook
    AdminSection.MCP -> R.string.channel_mcp
    AdminSection.API_KEYS -> R.string.ac_keys
    AdminSection.API_ROUTES -> R.string.ac_routes
    AdminSection.JOURNEY -> R.string.ac_journey
    AdminSection.CONFIG_KEYS -> R.string.cfg_keys
    AdminSection.CONFIG_CHANGES -> R.string.cfg_changes
    AdminSection.LANGUAGES -> R.string.cfg_languages
    AdminSection.MAIL_SERVER -> R.string.cfg_mail
    AdminSection.STREAMS -> R.string.rt_apps
    AdminSection.NGINX_HOSTS -> R.string.hst_hosts
    AdminSection.NGINX_RUNS -> R.string.hst_operations
    AdminSection.ZONES -> R.string.hst_zones
    AdminSection.FCM -> R.string.channel_fcm
    AdminSection.STUCK -> R.string.tr_stuck
    AdminSection.LOCKS -> R.string.tr_locks
    AdminSection.TASK_STATS -> R.string.tr_stats
    AdminSection.COVERAGE -> R.string.tr_coverage
    AdminSection.CSP -> R.string.tr_csp
    AdminSection.DB_HEALTH -> R.string.db_health
    AdminSection.DB_QUERIES -> R.string.db_queries
    AdminSection.REDIS_HISTORY -> R.string.db_redis
    AdminSection.REPAIRS -> R.string.db_repairs
    AdminSection.IMPORTS -> R.string.db_imports
    AdminSection.RELEASES -> R.string.rel_releases
    AdminSection.SMOKE -> R.string.rel_smoke
    AdminSection.BALANCER -> R.string.rel_balancer
    AdminSection.SMTP -> R.string.rel_smtp
    AdminSection.MOBILE -> R.string.rel_mobile
    AdminSection.SITE_HISTORY -> R.string.ws_history
    AdminSection.DELIVERIES -> R.string.ws_deliveries
    AdminSection.WEB_ERRORS -> R.string.ws_errors
    AdminSection.INSTALLS -> R.string.ws_installs
    AdminSection.TABLES -> R.string.ws_tables
    AdminSection.API_HISTORY -> R.string.obs_api
    AdminSection.TRACING -> R.string.obs_trace
    AdminSection.CAPACITY -> R.string.obs_capacity
    AdminSection.WORKERS -> R.string.obs_workers
    AdminSection.PACKAGES -> R.string.obs_packages
    AdminSection.TASKS -> R.string.inf_tasks
    AdminSection.MODULES -> R.string.inf_modules
    AdminSection.CACHE -> R.string.inf_cache
    AdminSection.RETENTION -> R.string.inf_retention
    AdminSection.MIGRATIONS -> R.string.admin_migrations
}
internal fun groupLabel(group: AdminGroup) = when (group) {
    AdminGroup.HOME -> R.string.admin_group_home
    AdminGroup.WEBSITE -> R.string.admin_group_website
    AdminGroup.BUSINESS -> R.string.admin_group_business
    AdminGroup.CONNECTIONS -> R.string.channel_title
    AdminGroup.INFRA -> R.string.inf_title
    AdminGroup.OPERATIONS -> R.string.admin_group_operations
}
internal fun metricLabel(key: String) = when (key) {
    "reason" -> R.string.metric_reason
    "checkedAt" -> R.string.metric_checked
    "users" -> R.string.metric_users
    "admins" -> R.string.metric_admins
    "cron_total" -> R.string.clock_total
    "cron_enabled" -> R.string.clock_enabled
    "cron_running" -> R.string.clock_running
    "cron_failed" -> R.string.clock_failed
    "cron_matches" -> R.string.clock_matches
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
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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

@Composable private fun userRole(role: String) = stringResource(when (role) {
    "admin" -> R.string.role_admin
    "moderator" -> R.string.role_moderator
    "user" -> R.string.role_member
    else -> R.string.admin_user_unknown
})

@Composable private fun userStatus(status: String) = stringResource(when (status) {
    "active" -> R.string.admin_user_status_active
    "disabled" -> R.string.admin_user_status_disabled
    "banned" -> R.string.admin_user_status_banned
    else -> R.string.admin_user_unknown
})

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
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            IconTile(R.drawable.ic_person)
            Column(Modifier.weight(1f)) {
                Text(selected.name, style = MaterialTheme.typography.titleLarge)
                Text(selected.email, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Text(stringResource(R.string.admin_user_role) + ": " + userRole(selected.role))
        Text(stringResource(R.string.admin_user_status) + ": " + userStatus(selected.status))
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
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(stringResource(label), style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(value.ifBlank { stringResource(R.string.admin_user_unknown) })
                }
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
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
                text = {
                    val editedStatusLabel = userStatus(editedStatus)
                    Text(stringResource(R.string.admin_user_confirm_help,
                        selected.name, editedName.trim(), editedStatusLabel))
                },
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
    OutlinedTextField(leadingIcon = { Glyph(R.drawable.ic_search) }, value = term, onValueChange = { if (it.length <= 100) term = it },
        modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !busy,
        label = { Text(stringResource(R.string.admin_user_search)) })
    OutlinedButton(onClick = { search(term.trim()) },
        enabled = !busy && term.trim() != query && term.none(Char::isISOControl)) {
        Text(stringResource(R.string.admin_user_search_action))
    }
    users.forEach { user ->
        HorizontalDivider()
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            IconTile(R.drawable.ic_person)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(user.name, style = MaterialTheme.typography.titleMedium)
                Text(user.email, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(userRole(user.role) + " · " + userStatus(user.status), style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary)
            }
            OutlinedButton(onClick = { select(user.id) }, enabled = !busy,
                modifier = Modifier.size(48.dp), contentPadding = PaddingValues(0.dp)) {
                Glyph(R.drawable.ic_next, R.string.admin_user_details, 18)
            }
        }
    }
    if (users.isEmpty()) Text(stringResource(R.string.admin_empty))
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
    selectedOperation: NativeOperation? = null, inspectOperation: (String) -> Unit = {}, closeOperation: () -> Unit = {}, openInbox: () -> Unit = {},
    goHome: () -> Unit = {}, openTicket: (String) -> Unit = {}, openWeb: () -> Unit = {},
    review: (PendingReview, Boolean, String, Boolean) -> Unit = { _, _, _, _ -> },
    shopFilter: String = "", shopKind: String = "", filterShop: (String, String) -> Unit = { _, _ -> },
    refund: (AdminOrder, String) -> Unit = { _, _ -> },
    saveItem: (CatalogItem, String, Long, Boolean) -> Unit = { _, _, _, _ -> },
    deskFilter: DeskFilter = DeskFilter(), filterDesk: (DeskFilter) -> Unit = {},
    runDesk: (DeskItem, DeskAction) -> Unit = { _, _ -> },
    drill: (AdminDrill?) -> Unit = {}
) {
    val files = data?.drill as? com.ismd5.core.DrillResult.Files
    if (files != null && section == AdminSection.STORAGE && section.permitted(access)) {
        FileListScreen(files, busy, padding, drill)
        return
    }
    data?.drill?.let {
        if (it is com.ismd5.core.DrillResult.Account) {
            if (section == AdminSection.USERS && selectedUser == it.report.user && section.permitted(access))
                AccountReviewDialog(it.report,access,currentUserId,busy,drill)
        } else if (it is com.ismd5.core.DrillResult.HookTargets) {
            if (section == AdminSection.WEBHOOKS && section.permitted(access))
                HookTargetDialog(it,busy,{ target -> filterDesk(deskFilter.copy(hookTarget=target)) },drill)
        } else InsightDialog(it, access, busy, drill)
    }
    if (selectedOperation != null) AlertDialog(onDismissRequest = closeOperation,
        title = { Text(selectedOperation.title) },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.operation_status, selectedOperation.status))
            selectedOperation.progress?.let {
                LinearProgressIndicator(progress = { it / 100f }, modifier = Modifier.fillMaxWidth())
                Text(stringResource(R.string.operation_progress, it))
            }
            selectedOperation.startedAt?.let { Text(stringResource(R.string.operation_started, it)) }
            selectedOperation.finishedAt?.let { Text(stringResource(R.string.operation_finished, it)) }
            selectedOperation.attempts?.let { Text(stringResource(R.string.operation_attempts, it)) }
        } }, confirmButton = { TextButton(onClick = closeOperation) { Text(stringResource(R.string.admin_cancel)) } })
    val group = section.group
    val allowed = remember(access) { AdminSection.entries.filter { it.permitted(access) } }
    val sections = allowed.filter { it.group == group }
    val groups = AdminGroup.entries.filter { candidate -> allowed.any { it.group == candidate } }
    val sitePreferences = data?.sitePreferences
    val seoDraft = data?.seoDraft
    val announcement = data?.announcement
    val editable = (section == AdminSection.SITE && access.can("settings.write")) ||
        (section == AdminSection.LANGUAGES && access.can("languages.write")) ||
        (section == AdminSection.STREAMS && access.can("api.write") && data?.rows?.isNotEmpty() == true) ||
        (data?.apiSummary != null && access.can("api.write")) ||
        (section == AdminSection.DELIVERIES && access.can("notifications.write") && data?.rows?.any {
            (it.website as? com.ismd5.core.WebsiteRecord.Delivery)?.cancellable == true
        } == true) ||
        (section == AdminSection.SEO && access.can("seo.write")) ||
        (section in setOf(AdminSection.PRODUCTS, AdminSection.ORDERS, AdminSection.CATEGORIES) && access.can("commerce.write")) ||
        (section == AdminSection.INCIDENTS && access.can("incidents.write")) ||
        (section == AdminSection.JOBS && access.can("jobs.write")) ||
        (section.group == AdminGroup.CONNECTIONS && (data?.rows?.any {
            it.connection?.actions(access)?.isNotEmpty() == true
        } == true || data?.fcm?.actions(access)?.isNotEmpty() == true)) ||
        (section == AdminSection.SMTP && access.can("email.write")) ||
        (section == AdminSection.SMOKE && data?.releaseStatus?.commit?.isNotBlank() == true && data.rows.any {
            (it.release as? com.ismd5.core.ReleaseEntry.Provider)?.canRun(access) == true
        } == true) ||
        (section == AdminSection.RETENTION && access.can("retention.write")) ||
        (section == AdminSection.OUTBOX && access.can("email.write")) ||
        (section == AdminSection.WEBHOOKS && access.can("webhooks.write")) ||
        (section == AdminSection.TRASH && access.can("trash.write")) ||
        (section == AdminSection.DEPOSITS && access.can("deposits.write")) ||
        (section == AdminSection.AFFILIATE && access.can("affiliate.write")) ||
        (section == AdminSection.USERS && canWriteUsers)
    var draftName by remember(siteName, section) { mutableStateOf(siteName) }
    var confirmName by remember(section) { mutableStateOf(false) }
    BackHandler(enabled = selectedUser != null && selectedOperation == null) { if (!busy) backToUsers() }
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

    BoxWithConstraints(Modifier.fillMaxSize().morpheBackdrop().padding(padding).consumeWindowInsets(padding)
        .imePadding(), contentAlignment = Alignment.TopCenter) {
        val docked = maxHeight >= 420.dp
        val navigate: @Composable () -> Unit = {
            if (groups.size > 1) NativeGroupNavigation(group, groups, busy) { item ->
                allowed.firstOrNull { it.group == item }?.let(select)
            }
        }
        Column(Modifier.widthIn(max = 880.dp).fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val scroll = rememberScrollState()
            LaunchedEffect(section, page, selectedUser?.id, userQuery) { scroll.scrollTo(0) }
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                DashboardHeader(stringResource(R.string.app_name), busy, openInbox, refreshSession, logout, goHome, openWeb)
                if (!docked) navigate()
                if (sections.size > 1) {
                    key(group) {
                        PrimaryScrollableTabRow(selectedTabIndex = sections.indexOf(section).coerceAtLeast(0),
                            edgePadding = 0.dp, containerColor = Color.Transparent, divider = {}) {
                            sections.forEach { item ->
                                Tab(selected = section == item, onClick = { select(item) }, enabled = !busy,
                                    text = { Text(stringResource(sectionLabel(item))) })
                            }
                        }
                    }
                }
                SectionBanner(section, editable, busy, retry)
                if (section == AdminSection.DELIVERIES || section == AdminSection.SITE_HISTORY)
                    Caption(stringResource(R.string.ws_recent_only))
                if (section == AdminSection.ANALYTICS) {
                    if (section.permitted(access)) TrafficPeriod(deskFilter, busy, filterDesk)
                } else if (section in DeskFilter.searchable)
                    DeskFilters(section, deskFilter, busy, filterDesk)
                if (section == AdminSection.PRODUCTS || section == AdminSection.ORDERS)
                    ShopFilterPanel(section, shopFilter, shopKind, busy, filterShop)
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (failed) {
                    MorphePanel {
                        Text(stringResource(R.string.admin_load_failed), color = MaterialTheme.colorScheme.error)
                        OutlinedButton(onClick = retry, enabled = !busy) { Text(stringResource(R.string.retry)) }
                    }
                } else if (data != null) {
                    if (section == AdminSection.WEBHOOKS && section.permitted(access))
                        MorphePanel { HookPanel(deskFilter,busy,filterDesk,drill) }
                    if (section == AdminSection.SECURITY && section.permitted(access))
                        MorphePanel { DefensePanel(busy,drill) }
                    data.apiSummary?.let { MorphePanel { ApiSummaryCard(it,access,busy,drill) } }
                    if (section == AdminSection.PRODUCTS && access.can("commerce.write"))
                        MorphePanel { CatalogTools(access,busy,drill) }
                    if (section == AdminSection.CATEGORIES && access.can("commerce.write"))
                        MorphePanel { CategoryCard(null,access,busy,drill) }
                    data.clock?.let { MorphePanel { SiteClockEditor(it,access,busy,drill) } }
                    data.streamState?.let { Caption(stringResource(streamStatus(it))) }
                    data.report?.let { MorphePanel { TaskReportCard(it) } }
                    data.database?.let { MorphePanel { DatabaseCard(it, section) } }
                    data.releaseStatus?.let { MorphePanel { ReleaseStatusCard(it,access,busy,drill) } }
                    data.fcm?.let { config -> MorphePanel { PushConfigCard(config,access,busy,drill) } }
                    if (data.recording == false) Caption(stringResource(if (section == AdminSection.WEB_ERRORS) R.string.ws_disabled else R.string.obs_not_recording))
                    data.snapshotState?.let { if (it != "available") Text(infraLabel(it), color = MaterialTheme.colorScheme.error) }
                    if (data.partial) Text(stringResource(when (section) {
                        AdminSection.DOCKER -> R.string.inf_partial
                        AdminSection.WORKERS -> R.string.obs_partial
                        else -> R.string.mon_partial_scan
                    }), color = MaterialTheme.colorScheme.error)
                    if (section == AdminSection.CRON && data.metrics.any { it.title == "cron_total" })
                        Caption(stringResource(R.string.clock_overview))
                    if (selectedUser == null) MetricGrid(data.metrics)
                    if (section == AdminSection.ANALYTICS && section.permitted(access))
                        data.traffic?.let { report -> TrafficPanels(report) }
                    if (section == AdminSection.OVERVIEW) QuickAccess(allowed, busy, select)
                    if (section == AdminSection.SITE && access.can("settings.write") && sitePreferences != null) {
                        MorphePanel {
                            OutlinedTextField(value = draftName, onValueChange = {
                                if (it.length <= 120) draftName = it
                            }, enabled = !busy, singleLine = true, modifier = Modifier.fillMaxWidth(),
                                label = { Text(stringResource(R.string.metric_app_name)) })
                            OutlinedButton(onClick = { confirmName = true },
                                enabled = !busy && draftName.trim().isNotEmpty() &&
                                    draftName.trim() != siteName && draftName.none(Char::isISOControl)) {
                                Text(stringResource(R.string.admin_save_site_name))
                            }
                        }
                        MorphePanel { SiteSettingsEditor(sitePreferences, busy, updateSitePreferences) }
                        if (announcement != null) {
                            MorphePanel { AnnouncementEditor(announcement, busy, updateAnnouncement) }
                        }
                    }
                    if (section == AdminSection.SEO && access.can("seo.write") && seoDraft != null) {
                        MorphePanel { SeoDraftEditor(seoDraft, busy, saveSeoDraft) }
                    }
                    if (section == AdminSection.USERS) {
                        MorphePanel {
                            UsersPanel(data.users, userQuery, selectedUser, userActivity, userActivityError,
                                busy, searchUsers, selectUser, backToUsers, retryUserActivity,
                                canWriteUsers, currentUserId, updateUser)
                            if (selectedUser != null && data.users.contains(selectedUser))
                                PersonalNoticeButton(selectedUser, access, page, userQuery, busy, drill)
                            if (selectedUser != null && com.ismd5.core.ReviewArea.entries.any { access.can(it.grant) })
                                OutlinedButton({ drill(AdminDrill.UserReview(selectedUser)) },enabled=!busy) {
                                    Text(stringResource(R.string.ur_open))
                                }
                        }
                    }
                    if (section != AdminSection.USERS) data.rows.forEach { row ->
                        MorphePanel {
                            when {
                                row.desk != null -> key(row.desk, currentUserId) {
                                    val item = requireNotNull(row.desk)
                                    DeskReview(item, access, currentUserId, busy, runDesk)
                                    if (section == AdminSection.INCIDENTS && access.can("incidents.write"))
                                        IncidentTransition(item, busy, drill)
                                }
                                row.recovery != null -> RecoveryCard(requireNotNull(row.recovery))
                                row.apiEntry != null -> ApiEntryCard(requireNotNull(row.apiEntry))
                                row.setting != null -> key(row.setting,currentUserId) {
                                    val entry = requireNotNull(row.setting)
                                    SettingsCard(entry)
                                    if (entry is com.ismd5.core.SettingEntry.Language)
                                        LanguageTools(entry,access,busy,drill)
                                }
                                row.stream != null -> StreamCard(requireNotNull(row.stream),access,busy,drill)
                                row.hosting != null -> HostingCard(requireNotNull(row.hosting),busy,drill)
                                row.website != null -> key(row.website, access, currentUserId) {
                                    WebsiteCard(row, requireNotNull(row.website), access, busy, drill)
                                }
                                row.diagnostic != null -> TaskReportRow(row, requireNotNull(row.diagnostic))
                                row.record != null -> DataCard(row, requireNotNull(row.record))
                                row.release != null -> key(row,access,currentUserId) {
                                    ReleaseRow(row,access,busy,data.releaseStatus?.commit.orEmpty(),drill)
                                }
                                row.connection != null -> key(row.connection,access,currentUserId) {
                                    ChannelCard(requireNotNull(row.connection),access,busy,drill)
                                }
                                row.infra != null -> key(row.infra, row.title, access, currentUserId) {
                                    val diagnostic = row.infra as? com.ismd5.core.Diagnostic
                                    if (diagnostic != null) {
                                        DiagnosticCard(row, diagnostic, access, busy) { trace ->
                                            select(AdminSection.API_HISTORY)
                                            filterDesk(DeskFilter(trace))
                                        }
                                    } else InfrastructureCard(row, access, busy, drill)
                                }
                                row.activity != null -> key(row.activity, access, currentUserId) {
                                    ActivityCard(requireNotNull(row.activity), access, busy, drill)
                                }
                                row.monitor != null -> key(row.monitor, row.title, currentUserId) {
                                    MonitoringCard(row, busy, drill)
                                }
                                row.insight != null -> key(row.insight, currentUserId) {
                                    InsightCard(row, access, busy, drill)
                                }
                                row.order != null -> key(row.order, currentUserId) {
                                    OrderReview(requireNotNull(row.order), access, busy, refund)
                                }
                                row.category != null -> key(row.category,currentUserId) {
                                    CategoryCard(requireNotNull(row.category),access,busy,drill)
                                    CatalogTools(access,busy,drill,category=requireNotNull(row.category))
                                }
                                row.product != null -> key(row.product, currentUserId) {
                                    val product = requireNotNull(row.product)
                                    ProductReview(product, access, busy, saveItem)
                                    CatalogTools(access,busy,drill,item=product)
                                    if (access.can("commerce.write"))
                                        OutlinedButton({ drill(AdminDrill.PickCategory(product)) },enabled=!busy) {
                                            Text(stringResource(if (product.category == null) R.string.cat_select else R.string.cat_change))
                                        }
                                }
                                else -> {
                                    Text(row.title, style = MaterialTheme.typography.titleMedium)
                                    if (row.detail.isNotBlank()) Text(row.detail, style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                            row.review?.takeIf { it.canReview(access) }?.let { reviewItem ->
                                key(reviewItem.id, section, currentUserId) { ReviewControls(reviewItem, busy, review) }
                            }
                            row.id?.let { id ->
                                OutlinedButton(onClick = { if (section == AdminSection.SUPPORT) openTicket(id) else inspectOperation(id) }, enabled = !busy) {
                                    Text(stringResource(if (section == AdminSection.SUPPORT) R.string.support_open else R.string.operation_details))
                                }
                            }
                        }
                    }
                    if (section != AdminSection.USERS && data.rows.isEmpty() && (data.metrics.isEmpty() || section.pageable))
                        MorphePanel { Text(stringResource(R.string.admin_empty)) }
                    if (section.pageable && selectedUser == null) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically) {
                            FilledTonalIconButton(onClick = { changePage(-1) }, enabled = page > 1 && !busy) {
                                Glyph(R.drawable.ic_previous, R.string.admin_previous)
                            }
                            Text(stringResource(R.string.admin_page, page), style = MaterialTheme.typography.labelLarge)
                            FilledTonalIconButton(onClick = { changePage(1) }, enabled = data.hasNext && !busy) {
                                Glyph(R.drawable.ic_next, R.string.admin_next)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(4.dp))
            }
            if (docked) navigate()
        }
    }
}
