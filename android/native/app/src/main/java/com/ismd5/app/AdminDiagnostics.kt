package com.ismd5.app

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*
import java.text.NumberFormat

@Composable internal fun DiagnosticCard(row: AdminRow, info: Diagnostic, access: AdminAccess,
                                         busy: Boolean, history: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val format = NumberFormat.getNumberInstance().apply { maximumFractionDigits = 1 }
    Text(row.title,style = MaterialTheme.typography.titleMedium)
    when (info) {
        is Diagnostic.Request -> {
            val parts = listOfNotNull(info.status?.let { "HTTP $it" },info.duration?.let { format.format(it) + " ms" })
            if (parts.isNotEmpty()) Text(parts.joinToString(" · "),
                color = if (info.critical || (info.status ?: 0) >= 400) colors.error else colors.primary)
            if (info.critical) Text(stringResource(R.string.obs_critical),color = colors.error)
            if (info.at.isNotBlank()) Caption(localTime(info.at))
            if (info.trace.isNotBlank()) {
                Caption("Trace ID · " + info.trace)
                if (AdminSection.API_HISTORY.permitted(access)) {
                    TextButton({ history(info.trace) },enabled = !busy) { Text(stringResource(R.string.obs_correlate)) }
                }
            }
        }
        is Diagnostic.Host -> {
            Text(infraLabel(info.state),color = if (info.state == "available") colors.primary else colors.error)
            info.cpu?.let {
                Text("CPU · " + format.format(it) + "%")
                LinearProgressIndicator(progress = { it.toFloat()/100f }, modifier = Modifier.fillMaxWidth())
            }
            info.memory?.let { Caption(stringResource(R.string.obs_memory,formattedSize(it))) }
            info.disk?.let { Caption(stringResource(R.string.obs_disk,formattedSize(it))) }
            if (info.belowReserve) Text(stringResource(R.string.obs_reserve),color = colors.error)
            info.days?.let { Caption(stringResource(R.string.obs_full,format.format(it))) }
            if (info.at.isNotBlank()) Caption(localTime(info.at))
        }
        is Diagnostic.Worker -> {
            Text(infraLabel(info.state),color = if (info.state in setOf("offline","unavailable")) colors.error else colors.primary)
            if (info.different) Text(stringResource(R.string.obs_different),color = colors.error)
            Caption(listOf(info.role, info.version).filter { it.isNotEmpty() }.joinToString(" · "))
            info.concurrency?.let { Caption(stringResource(R.string.obs_concurrency,it)) }
            if (info.at.isNotBlank()) Caption(stringResource(R.string.obs_seen,localTime(info.at)))
            if (row.detail.isNotEmpty()) Caption(row.detail)
        }
        is Diagnostic.Dependency -> {
            Caption(stringResource(if (info.direct) R.string.obs_direct else R.string.obs_indirect))
            if (info.version.isNotBlank()) Text(stringResource(R.string.obs_locked,info.version))
            if (info.installed.isNotBlank()) Caption(stringResource(R.string.obs_installed,info.installed))
            if (info.latest.isNotBlank()) Text(stringResource(R.string.obs_latest,info.latest),
                color = if (info.kind == "major") colors.error else colors.primary)
            if (info.advisory) Text(stringResource(R.string.obs_advisory),color = colors.error)
            if (info.incompatible) Text(stringResource(R.string.obs_incompatible),color = colors.error)
            if (info.deprecated) Text(stringResource(R.string.obs_deprecated),color = colors.error)
            Caption(if (info.scanned.isEmpty()) stringResource(R.string.obs_unscanned)
                else stringResource(R.string.obs_scan,localTime(info.scanned)))
        }
    }
}
