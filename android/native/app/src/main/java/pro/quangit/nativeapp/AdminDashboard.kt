package pro.quangit.nativeapp

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import pro.quangit.core.AdminContent
import pro.quangit.core.AdminSection
import pro.quangit.core.AdminAccess

@Composable internal fun AdminDashboard(
    padding: PaddingValues, siteName: String, access: AdminAccess, section: AdminSection,
    data: AdminContent?, busy: Boolean, failed: Boolean,
    select: (AdminSection) -> Unit, retry: () -> Unit, refreshSession: () -> Unit, logout: () -> Unit
) {
    Column(Modifier.fillMaxSize().padding(padding).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(siteName, style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.primary)
        Text(stringResource(R.string.admin_dashboard), style = MaterialTheme.typography.headlineSmall)
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AdminSection.entries.filter { it.permitted(access) }.forEach { item ->
                FilterChip(selected = section == item,
                    onClick = { select(item) }, enabled = !busy,
                    label = { Text(stringResource(when (item) {
                        AdminSection.OVERVIEW -> R.string.admin_overview
                        AdminSection.USERS -> R.string.admin_users
                        AdminSection.ADDONS -> R.string.admin_addons
                        AdminSection.SYSTEM -> R.string.admin_system
                        AdminSection.AUDIT -> R.string.admin_audit
                    })) })
            }
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (failed) {
                Text(stringResource(R.string.admin_load_failed), color = MaterialTheme.colorScheme.error)
                OutlinedButton(onClick = retry) { Text(stringResource(R.string.retry)) }
            } else if (!busy && data != null) {
                data.metrics.forEach { metric ->
                    ElevatedCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(14.dp)) {
                            Text(stringResource(when (metric.title) {
                                "users" -> R.string.metric_users
                                "admins" -> R.string.metric_admins
                                "cronJobs" -> R.string.metric_cron
                                "backups" -> R.string.metric_backups
                                "total" -> R.string.metric_total
                                else -> R.string.metric_system
                            }), style = MaterialTheme.typography.labelMedium)
                            Text(metric.detail, style = MaterialTheme.typography.titleLarge)
                        }
                    }
                }
                data.rows.forEach { row ->
                    OutlinedCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(14.dp)) {
                            Text(row.title, style = MaterialTheme.typography.titleSmall)
                            if (row.detail.isNotBlank())
                                Text(row.detail, style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
                if (data.metrics.isEmpty() && data.rows.isEmpty())
                    Text(stringResource(R.string.admin_empty))
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = refreshSession, enabled = !busy, modifier = Modifier.weight(1f)) {
                Text(stringResource(R.string.recheck))
            }
            TextButton(onClick = logout, enabled = !busy) {
                Text(stringResource(R.string.logout))
            }
        }
    }
}
