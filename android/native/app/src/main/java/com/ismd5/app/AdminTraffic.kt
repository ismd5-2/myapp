package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ismd5.core.*

@Composable internal fun TrafficPeriod(filter: DeskFilter, busy: Boolean, select: (DeskFilter) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (days in trafficPeriods) {
            val selected = days == filter.state.ifEmpty { "7" }
            FilterChip(selected, { if (!selected) select(DeskFilter(state = days)) }, {
                Text(if (days == "1") stringResource(R.string.traffic_today)
                     else stringResource(R.string.traffic_days, days.toInt()))
            }, enabled = !busy)
        }
    }
}

@Composable private fun TrafficBar(label: String, views: Long, peak: Long) {
    Text(label, style = MaterialTheme.typography.bodyMedium)
    LinearProgressIndicator(progress = { views.toFloat() / peak.coerceAtLeast(1L) },
        modifier = Modifier.fillMaxWidth())
}

@Composable private fun groupName(name: String?) = when (name) {
    "desktop" -> stringResource(R.string.traffic_desktop)
    "mobile", "phone", "smartphone" -> stringResource(R.string.traffic_mobile)
    "tablet" -> stringResource(R.string.traffic_tablet)
    "tv" -> "TV"
    null -> stringResource(R.string.traffic_other)
    else -> name
}

@Composable internal fun TrafficPanels(report: TrafficReport) {
    MorphePanel {
        Text(stringResource(R.string.traffic_now, report.online, report.connections),
            style = MaterialTheme.typography.titleMedium)
        Caption(stringResource(R.string.traffic_snapshot))
    }
    var view by remember(report) { mutableIntStateOf(0) }
    val tabs = listOf(R.string.traffic_daily, R.string.traffic_devices,
        R.string.traffic_browsers, R.string.traffic_systems)
    MorphePanel {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            tabs.forEachIndexed { index, title ->
                FilterChip(view == index, { view = index }, { Text(stringResource(title)) })
            }
        }
        Caption(stringResource(R.string.traffic_scale))
        if (view == 0) {
            val peak = report.daily.maxOfOrNull { it.views } ?: 0L
            for (day in report.daily.asReversed()) {
                TrafficBar(stringResource(R.string.traffic_day, day.date, day.views, day.visitors), day.views, peak)
            }
        } else {
            val groups = when (view) {
                1 -> report.devices
                2 -> report.browsers
                else -> report.systems
            }
            if (groups.isEmpty()) Text(stringResource(R.string.admin_empty))
            val peak = groups.maxOfOrNull { it.views } ?: 0L
            for (group in groups) {
                TrafficBar(stringResource(R.string.traffic_group, groupName(group.name), group.views), group.views, peak)
            }
        }
    }
}
