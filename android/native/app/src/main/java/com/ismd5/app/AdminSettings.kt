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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

@Composable internal fun SiteClockEditor(clock: SiteClock, access: AdminAccess, busy: Boolean,
                                          drill: (AdminDrill?) -> Unit) {
    Text(stringResource(R.string.cfg_clock),style=MaterialTheme.typography.titleMedium)
    if (!access.can("settings.write")) {
        Text(clock.zone)
        Caption(clock.format)
        return
    }
    var zone by remember(clock) { mutableStateOf(clock.zone) }
    var format by remember(clock) { mutableStateOf(clock.format) }
    var confirm by remember(clock) { mutableStateOf(false) }
    var expanded by remember(clock) { mutableStateOf(false) }
    val now = remember(clock) { Date() }
    val valid = remember(zone) { SiteClock.valid(zone) }
    val zones = remember(zone) {
        TimeZone.getAvailableIDs().filter { SiteClock.valid(it) && it.contains(zone,true) }.sorted().take(8)
    }
    OutlinedTextField(zone, { if (it.length <= 80 && it.none(Char::isISOControl)) {
        zone = it
        expanded = true
    } },Modifier.fillMaxWidth(),singleLine=true,enabled=!busy,isError=!valid,
        label={ Text(stringResource(R.string.cfg_zone)) },
        supportingText={ Text(stringResource(R.string.cfg_zone_hint)) })
    if (expanded && !valid) for (choice in zones) {
        TextButton({ zone = choice; expanded = false },enabled=!busy) { Text(choice) }
    }
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement=Arrangement.spacedBy(8.dp)) {
        for (choice in SiteClock.formats) FilterChip(choice == format,{ format = choice },{ Text(choice) },enabled=!busy)
    }
    if (valid && format in SiteClock.formats) {
        val preview = remember(zone,format,now) {
            SimpleDateFormat(format.replace("DD","dd").replace("YYYY","yyyy"),Locale.ROOT)
                .apply { timeZone = TimeZone.getTimeZone(zone) }.format(now)
        }
        Caption(stringResource(R.string.cfg_sample,preview))
        OutlinedButton({ confirm = true },enabled=!busy && (clock.zone != zone || clock.format != format)) {
            Text(stringResource(R.string.cfg_save))
        }
        if (confirm) ConfirmAction(R.string.cfg_confirm,busy,{ confirm = false },{
            confirm = false
            drill(AdminDrill.Clock(clock,zone,format))
        }) {
            Text(zone)
            Text(format)
            Caption(stringResource(R.string.cfg_sample,preview))
            Caption(stringResource(R.string.cfg_effect))
        }
    }
}

@Composable private fun configured(value: Boolean) = stringResource(if (value) R.string.cfg_yes else R.string.cfg_no)

@Composable internal fun SettingsCard(entry: SettingEntry) {
    when (entry) {
        is SettingEntry.Language -> {
            Text(entry.name + " · " + entry.code,style=MaterialTheme.typography.titleMedium)
            if (entry.default) Caption(stringResource(R.string.cfg_default_lang))
            Text(stringResource(if (entry.enabled) R.string.ac_enabled else R.string.ac_disabled))
            Text(stringResource(R.string.cfg_progress,entry.total-entry.missing,entry.total))
            Caption(stringResource(R.string.cfg_remaining,entry.missing,entry.review))
        }
        is SettingEntry.Mail -> {
            Text(stringResource(R.string.cfg_port,entry.port),style=MaterialTheme.typography.titleMedium)
            Text(stringResource(if (entry.secure) R.string.cfg_tls else R.string.cfg_starttls))
            Text(stringResource(R.string.cfg_host,configured(entry.host)))
            Text(stringResource(R.string.cfg_user,configured(entry.user)))
            Text(stringResource(R.string.cfg_password,configured(entry.passwordSet)))
            Text(stringResource(R.string.cfg_sender,configured(entry.sender)))
            Caption(stringResource(R.string.cfg_mail_hint))
        }
        is SettingEntry.Config -> {
            Text(entry.key,style=MaterialTheme.typography.titleMedium)
            Text(websiteLabel(if (entry.stored) "stored" else "defaults"))
            Caption(stringResource(R.string.cfg_type,entry.kind,entry.revision))
            if (entry.sensitive) Text(websiteLabel("sensitive"))
            if (entry.visible) Text(websiteLabel("public"))
        }
        is SettingEntry.Change -> {
            Text(localTime(entry.at),style=MaterialTheme.typography.titleMedium)
            Caption(stringResource(R.string.cfg_count,entry.keys.size))
            var expanded by remember(entry) { mutableStateOf(false) }
            for (key in if (expanded) entry.keys else entry.keys.take(5)) Text(key)
            if (entry.keys.size > 5) TextButton({ expanded = !expanded }) {
                Text(stringResource(if (expanded) R.string.cfg_less else R.string.cfg_more))
            }
        }
    }
}
