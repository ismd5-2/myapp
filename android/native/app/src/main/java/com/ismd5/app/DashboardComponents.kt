package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ismd5.core.AdminRow
import com.ismd5.core.AdminSection

@Composable internal fun DashboardHeader(
    siteName: String, busy: Boolean, openInbox: () -> Unit, refreshSession: () -> Unit, logout: () -> Unit,
    goHome: () -> Unit, openWeb: () -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = goHome, enabled = !busy) { Glyph(R.drawable.ic_previous, R.string.home_title) }
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(siteName.ifBlank { stringResource(R.string.app_name) },
                style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(stringResource(R.string.admin_dashboard), style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        IconButton(openInbox, enabled = !busy) { Glyph(R.drawable.ic_bell, R.string.inbox_title) }
        NativeSettingsButton(siteName)
        Box {
            IconButton({ expanded = true }) { Glyph(R.drawable.ic_menu, R.string.admin_menu) }
            DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                DropdownMenuItem(text = { Text(stringResource(R.string.admin_web)) }, enabled = !busy,
                    leadingIcon = { Glyph(R.drawable.ic_morphe_web) }, onClick = { expanded = false; openWeb() })
                DropdownMenuItem(text = { Text(stringResource(R.string.recheck)) }, enabled = !busy,
                    leadingIcon = { Glyph(R.drawable.ic_shield) }, onClick = { expanded = false; refreshSession() })
                DropdownMenuItem(text = { Text(stringResource(R.string.logout), color = MaterialTheme.colorScheme.error) },
                    leadingIcon = { Glyph(R.drawable.ic_logout) }, enabled = !busy,
                    onClick = { expanded = false; logout() })
            }
        }
    }
}

@Composable internal fun SectionBanner(section: AdminSection, editable: Boolean, busy: Boolean, refresh: () -> Unit) {
    MorpheBanner {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Glyph(if (editable) R.drawable.ic_shield else R.drawable.ic_eye, size = 16)
                    Text(stringResource(if (editable) R.string.admin_edit_limited else R.string.admin_readonly),
                        color = Color(0xFFD6E7FF), style = MaterialTheme.typography.labelMedium)
                }
                Spacer(Modifier.height(6.dp))
                Text(stringResource(sectionLabel(section)), Modifier.semantics { heading() },
                    style = MaterialTheme.typography.headlineSmall)
            }
            FilledIconButton(onClick = refresh, enabled = !busy, modifier = Modifier.size(48.dp),
                colors = IconButtonDefaults.filledIconButtonColors(containerColor = Color.White.copy(alpha = 0.16f),
                    contentColor = Color.White)) {
                Glyph(R.drawable.ic_refresh, R.string.admin_refresh)
            }
        }
    }
}

private fun metricIcon(key: String) = when (key) {
    "users", "visitors", "sessions" -> R.drawable.ic_person
    "admins", "blocked", "challenges", "quarantined" -> R.drawable.ic_shield
    "cronJobs", "checkedAt", "publishedAt" -> R.drawable.ic_time
    "files", "bytes", "used", "backups" -> R.drawable.ic_storage
    else -> R.drawable.ic_chart
}

@Composable internal fun MetricGrid(rows: List<AdminRow>) {
    if (rows.isEmpty()) return
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val width = maxWidth.value / LocalDensity.current.fontScale.coerceAtLeast(1f)
        val columns = when {
            rows.any { it.detail.length > 20 } -> 1
            width >= 640 -> 4
            width >= 450 -> 3
            width >= 276 -> 2
            else -> 1
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            rows.chunked(columns).forEach { line ->
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    line.forEach { item ->
                        MorpheCard(Modifier.weight(1f).fillMaxHeight()) {
                            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                IconTile(metricIcon(item.title))
                                val text = if (item.title == "bytes") item.detail.toLongOrNull()?.let { formattedSize(it) } ?: item.detail else item.detail
                                Text(text, style = if (text.length > 9) MaterialTheme.typography.titleMedium
                                    else MaterialTheme.typography.headlineSmall)
                                Text(stringResource(metricLabel(item.title)), style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable internal fun QuickAccess(allowed: List<AdminSection>, busy: Boolean, select: (AdminSection) -> Unit) {
    val items = listOf(AdminSection.USERS, AdminSection.ANALYTICS, AdminSection.ORDERS, AdminSection.SYSTEM)
        .filter { it in allowed }
    if (items.isEmpty()) return
    Text(stringResource(R.string.admin_quick_access), style = MaterialTheme.typography.titleMedium)
    MorpheCard(Modifier.fillMaxWidth()) {
        items.forEachIndexed { index, item ->
            if (index != 0) HorizontalDivider(Modifier.padding(horizontal = 16.dp))
            Surface(onClick = { select(item) }, enabled = !busy, color = Color.Transparent) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    IconTile(when (item) {
                        AdminSection.USERS -> R.drawable.ic_person
                        AdminSection.ANALYTICS -> R.drawable.ic_chart
                        AdminSection.ORDERS -> R.drawable.ic_morphe_store
                        else -> R.drawable.ic_layers
                    })
                    Text(stringResource(sectionLabel(item)), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                    Glyph(R.drawable.ic_next, size = 18)
                }
            }
        }
    }
}
