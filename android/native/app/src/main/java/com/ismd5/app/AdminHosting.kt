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

@Composable private fun hostFlag(value: Boolean) =
    stringResource(if (value) R.string.admin_user_yes else R.string.admin_user_no)

@Composable internal fun HostingCard(item: HostingItem,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    when (item) {
        is HostingItem.Host -> {
            Text(item.name,style=MaterialTheme.typography.titleMedium)
            Caption(item.environment)
            Text(stringResource(R.string.hst_config,hostFlag(item.configured)))
        }
        is HostingItem.Operation -> {
            Text(item.action + " · " + item.status,style=MaterialTheme.typography.titleMedium)
            Text(item.host+" · "+item.instance)
            Caption(localTime(item.at))
        }
        is HostingItem.Zone -> {
            Text(item.name,style=MaterialTheme.typography.titleMedium)
            Caption(stringResource(R.string.hst_features,hostFlag(item.dns),hostFlag(item.cache)))
            if (item.defense) Caption(stringResource(R.string.hst_defense))
            if (item.readable) OutlinedButton({ drill(AdminDrill.Zone(ZoneQuery(item,false))) },enabled=!busy) {
                Text(stringResource(R.string.hst_records))
            } else Caption(stringResource(R.string.hst_unavailable))
            TextButton({ drill(AdminDrill.Zone(ZoneQuery(item,true))) },enabled=!busy) {
                Text(stringResource(R.string.hst_history))
            }
        }
    }
}

@Composable internal fun ZoneDialog(result: DrillResult.ZonePage,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    val query = result.query
    var term by remember(query) { mutableStateOf(query.term) }
    fun load(page: Int = 1, filter: String = query.filter) {
        drill(AdminDrill.Zone(query.copy(page=page,term=term.trim(),filter=filter)))
    }
    key(query) {
        DetailDialog(query.zone.name,{ if (!busy) drill(null) }) {
            Text(stringResource(if (query.history) R.string.hst_history else R.string.hst_records))
            OutlinedTextField(term,{ if (it.length <= 100 && it.none(Char::isISOControl)) term = it },
                Modifier.fillMaxWidth(),enabled=!busy,singleLine=true,
                label={ Text(stringResource(if (query.history) R.string.hst_exact else R.string.hst_search)) },
                trailingIcon={ TextButton({ load() },enabled=!busy) { Text(stringResource(R.string.find_now)) } })
            Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                for (filter in if (query.history) ZoneQuery.actions else ZoneQuery.records) {
                    FilterChip(filter == query.filter,{ load(filter=filter) },
                        { Text(if (filter.isEmpty()) stringResource(R.string.desk_all) else filter) },enabled=!busy)
                }
            }
            if (result.rows.isEmpty()) Caption(stringResource(R.string.admin_empty))
            for (entry in result.rows) {
                Text(entry.name+" · "+entry.kind)
                if (entry.at.isNotEmpty()) Caption(localTime(entry.at))
                entry.ttl?.let { Caption(if (it == 1L) stringResource(R.string.hst_auto) else stringResource(R.string.hst_ttl,it)) }
                entry.proxied?.let { Caption(stringResource(R.string.hst_proxy,hostFlag(it))) }
                HorizontalDivider()
            }
            Text(stringResource(R.string.admin_page,query.page))
            Row {
                TextButton({ load(query.page-1) },enabled=!busy && query.page > 1 && term.trim() == query.term) {
                    Text(stringResource(R.string.admin_previous))
                }
                TextButton({ load(query.page+1) },enabled=!busy && query.page < 10000 && result.more && term.trim() == query.term) {
                    Text(stringResource(R.string.admin_next))
                }
            }
        }
    }
}
