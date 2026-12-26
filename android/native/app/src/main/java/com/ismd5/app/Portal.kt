package com.ismd5.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ismd5.core.*
import java.text.NumberFormat
import java.util.Locale

enum class Portal(val title: Int, val list: AccountList? = null, val web: String? = null) {
    HOME(R.string.home_title), PROFILE(R.string.profile_title), SECURITY(R.string.security_title),
    PREFERENCES(R.string.notification_settings), PASSWORD(R.string.change_password),
    PASSKEYS(R.string.passkeys), ACTIVITY(R.string.my_activity, AccountList.ACTIVITY),
    WALLET(R.string.my_wallet, AccountList.WALLET, "/wallet"),
    DEPOSITS(R.string.my_deposits, AccountList.DEPOSITS, "/wallet/deposits"),
    PRODUCTS(R.string.my_shop, AccountList.PRODUCTS, "/shop"),
    ORDERS(R.string.my_orders, AccountList.ORDERS, "/shop?tab=orders"),
    SUPPORT(R.string.my_tickets, AccountList.SUPPORT, "/support")
}
data class AccountUi(val loaded: Boolean = false, val failed: Boolean = false, val profile: Profile? = null,
    val home: HomeSummary? = null, val unread: Int? = null, val hasApproval: Boolean = false,
    val focusApproval: String? = null, val security: LoginSecurity? = null, val locations: Map<String, String> = emptyMap(),
    val preferences: NotificationPrefs? = null, val passkeys: List<SavedPasskey> = emptyList(), val page: AccountPage? = null)

private fun money(amount: Long?) = amount?.let {
    NumberFormat.getIntegerInstance(Locale.forLanguageTag("vi-VN")).format(it) + " ₫"
} ?: "—"

internal fun serverDate(value: String): java.util.Date? = runCatching {
        java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = java.util.TimeZone.getTimeZone("UTC")
            isLenient = false
        }.parse(value)
    }.getOrNull()

internal fun localTime(value: String): String {
    val date = serverDate(value) ?: return value
    return java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT).format(date)
}

@Composable internal fun PortalRow(icon: Int, title: String, detail: String = "", enabled: Boolean = true,
    action: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(enabled = enabled, onClick = action),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        IconTile(icon)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            if (detail.isNotBlank()) Text(detail, style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Glyph(R.drawable.ic_next, size = 16)
    }
}

@Composable private fun QuickTile(modifier: Modifier, icon: Int, title: Int, busy: Boolean, click: () -> Unit) {
    MorpheCard(modifier) {
        Column(Modifier.fillMaxWidth().clickable(enabled = !busy, onClick = click).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            IconTile(icon)
            Text(stringResource(title), style = MaterialTheme.typography.titleSmall, maxLines = 2)
        }
    }
}

@Composable private fun PublishedProfile(home: PublicHome?, web: (String) -> Unit, open: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        MorpheBanner {
            AppMark(44)
            Spacer(Modifier.height(14.dp))
            Text(home?.name ?: stringResource(R.string.app_name), style = MaterialTheme.typography.headlineMedium)
            home?.title?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            if (home == null) {
                Spacer(Modifier.height(12.dp))
                Text(stringResource(R.string.home_intro), style = MaterialTheme.typography.bodyMedium)
            }
        }
        if (home != null && home.contacts.isNotEmpty()) {
            home.contacts.chunked(2).forEach { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    pair.forEach { item ->
                        FilledTonalButton(onClick = { open(item.uri) }, modifier = Modifier.weight(1f).heightIn(min = 50.dp)) {
                            Glyph(if (item.label == "Email") R.drawable.ic_mail else R.drawable.ic_arrow, size = 17)
                            Spacer(Modifier.width(7.dp))
                            Text(item.label)
                        }
                    }
                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }
        TextButton({ web("/") }) { Text(stringResource(R.string.website_title)) }
    }
}

@Composable internal fun PortalScreen(padding: PaddingValues, ui: AuthUi, vm: AuthViewModel,
                                     browser: (String) -> Unit) {
    val signed = ui.session as? SessionSnapshot.Verified
    val account = ui.account
    val busy = ui.busy
    val admin = signed != null && (signed.admin.available || ui.adminVerification != null)
    val colors = MaterialTheme.colorScheme
    val app = stringResource(R.string.app_name)
    // Static same-site destinations only. The browser owns its own session.
    val web: (String) -> Unit = { path -> browser("https://${BuildConfig.SITE_HOST}$path") }
    Box(Modifier.fillMaxSize().morpheBackdrop().padding(padding).consumeWindowInsets(padding).imePadding(),
        contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 720.dp).fillMaxSize().padding(horizontal = 16.dp)) {
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (ui.portal == Portal.HOME) AppMark(38) else IconButton(onClick = vm::goHome, enabled = !busy) {
                    Glyph(R.drawable.ic_previous, R.string.home_title)
                }
                Spacer(Modifier.width(10.dp))
                Text(if (ui.portal == Portal.HOME) app else stringResource(ui.portal.title),
                    Modifier.weight(1f), style = MaterialTheme.typography.titleLarge,
                    maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (signed != null) IconButton(onClick = { vm.loadPortal() }, enabled = !busy) {
                    Glyph(R.drawable.ic_refresh, R.string.inbox_refresh)
                }
                NativeSettingsButton(app)
            }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            key(ui.portal, signed?.userId) {
                LazyColumn(Modifier.fillMaxWidth().weight(1f), contentPadding = PaddingValues(top = 4.dp, bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    if (account.failed) item {
                        MorphePanel {
                            Text(stringResource(R.string.portal_error))
                            TextButton({ vm.loadPortal() }, enabled = !busy) { Text(stringResource(R.string.retry)) }
                        }
                    }
                    when (ui.portal) {
                        Portal.HOME -> {
                            if (signed != null) {
                                if (ui.publicHome != null) item { PublishedProfile(ui.publicHome, web, browser) }
                                val data = account.home
                                item {
                                    MorpheBanner {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Glyph(R.drawable.ic_storage)
                                            Spacer(Modifier.width(8.dp))
                                            Text(stringResource(R.string.balance), style = MaterialTheme.typography.labelLarge)
                                        }
                                        Spacer(Modifier.height(8.dp))
                                        Text(money(data?.balance), style = MaterialTheme.typography.headlineLarge)
                                        Spacer(Modifier.height(14.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                            Button({ vm.portal(Portal.DEPOSITS) }, enabled = !busy) { Text(stringResource(R.string.deposit)) }
                                            FilledTonalButton({ vm.portal(Portal.WALLET) }, enabled = !busy) { Text(stringResource(R.string.history_title)) }
                                        }
                                    }
                                }
                                if (account.hasApproval) item {
                                    MorphePanel {
                                        PortalRow(R.drawable.ic_shield, stringResource(R.string.approval),
                                            stringResource(R.string.approval_review), !busy) { vm.portal(Portal.SECURITY) }
                                    }
                                }
                                item {
                                    Text(stringResource(R.string.quick_access), style = MaterialTheme.typography.titleMedium)
                                    Spacer(Modifier.height(10.dp))
                                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                            QuickTile(Modifier.weight(1f), R.drawable.ic_morphe_store, R.string.my_shop, busy) { vm.portal(Portal.PRODUCTS) }
                                            QuickTile(Modifier.weight(1f), R.drawable.ic_layers, R.string.my_orders, busy) { vm.portal(Portal.ORDERS) }
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                            QuickTile(Modifier.weight(1f), R.drawable.ic_shield, R.string.approval, busy) { vm.portal(Portal.SECURITY) }
                                            QuickTile(Modifier.weight(1f), R.drawable.ic_mail, R.string.my_tickets, busy) { vm.portal(Portal.SUPPORT) }
                                        }
                                    }
                                }
                                item {
                                    MorphePanel {
                                        PortalRow(R.drawable.ic_morphe_store, stringResource(R.string.cart_title),
                                            data?.quantity?.let { stringResource(R.string.cart_summary, it, money(data.cartTotal)) } ?: "—",
                                            !busy) { web("/shop?tab=cart") }
                                        HorizontalDivider()
                                        PortalRow(R.drawable.ic_chart, stringResource(R.string.referrals),
                                            data?.referrals?.let { stringResource(R.string.referral_count, it) } ?: "—", !busy) { web("/affiliate") }
                                    }
                                }
                                item {
                                    MorphePanel {
                                        PortalRow(R.drawable.ic_layers, stringResource(R.string.addon_title),
                                            enabled = !busy) { web("/addons/manage") }
                                        data?.addons?.forEach { addon ->
                                            PortalRow(R.drawable.ic_morphe_web, addon.name, enabled = !busy) { web(addon.path) }
                                        }
                                    }
                                }
                            } else item {
                                PublishedProfile(ui.publicHome, web, browser)
                                Spacer(Modifier.height(16.dp))
                                MorphePanel {
                                    AuthAction(R.string.login, true, busy) { vm.navigate(Screen.LOGIN) }
                                    if (ui.registrationEnabled) OutlinedButton({ vm.navigate(Screen.REGISTER) },
                                        Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !busy) { Text(stringResource(R.string.register)) }
                                }
                            }
                            item {
                                MorphePanel {
                                    PortalRow(R.drawable.ic_morphe_web, stringResource(R.string.help_center)) { web("/support") }
                                    PortalRow(R.drawable.ic_mail, stringResource(R.string.contact)) { web("/support/contact") }
                                    if (signed != null && ui.publicHome == null) PortalRow(R.drawable.ic_arrow, stringResource(R.string.website_title)) { web("/") }
                                }
                            }
                            item {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                                    TextButton({ web("/about") }) { Text(stringResource(R.string.about_site)) }
                                    TextButton({ web("/terms") }) { Text(stringResource(R.string.terms_site)) }
                                    TextButton({ web("/privacy") }) { Text(stringResource(R.string.privacy_site)) }
                                }
                            }
                        }
                        Portal.PROFILE -> item { ProfilePanel(ui, vm, web) }
                        Portal.SECURITY -> item { SecurityPanel(ui, vm) }
                        Portal.PASSWORD -> item { PasswordPanel(ui, vm) }
                        Portal.PREFERENCES -> item { NotificationOptions(ui, vm) }
                        Portal.PASSKEYS -> item { PasskeyPanel(ui, vm) }
                        else -> {
                            ui.portal.web?.let { route ->
                                item {
                                    FilledTonalButton({ web(route) }, Modifier.fillMaxWidth(), enabled = !busy) {
                                        Glyph(R.drawable.ic_morphe_web, size = 18)
                                        Spacer(Modifier.width(8.dp))
                                        Text(stringResource(R.string.web_more))
                                    }
                                }
                            }
                            val data = account.page
                            if (data?.rows?.isEmpty() == true) item { MorphePanel { Text(stringResource(R.string.no_items)) } }
                            items(data?.rows.orEmpty()) { row ->
                                MorphePanel {
                                    Text(row.label, style = MaterialTheme.typography.titleMedium)
                                    row.amount?.let { Text(money(it), color = colors.primary, style = MaterialTheme.typography.titleLarge) }
                                    Text(row.detail, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                                    row.ticketId?.let { id ->
                                        FilledTonalButton({ vm.openTicket(id) }, enabled = !busy) { Text(stringResource(R.string.support_open)) }
                                    }
                                }
                            }
                            if (data?.cursor != null) item {
                                OutlinedButton({ vm.loadPortal(true) }, Modifier.fillMaxWidth(), enabled = !busy) { Text(stringResource(R.string.more_items)) }
                            }
                        }
                    }
                }
            }
            if (signed != null) {
                NavigationBar(windowInsets = WindowInsets(0, 0, 0, 0), containerColor = colors.surface) {
                    NavigationBarItem(selected = ui.portal == Portal.HOME, onClick = vm::goHome, enabled = !busy,
                        icon = { Glyph(R.drawable.ic_morphe_home) }, label = { Text(stringResource(R.string.home_title)) })
                    NavigationBarItem(selected = ui.inboxOpen, onClick = vm::openInbox, enabled = !busy,
                        icon = {
                            BadgedBox(badge = { account.unread?.takeIf { it > 0 }?.let {
                                Badge { Text(if (it > 99) "99+" else it.toString()) }
                            } }) { Glyph(R.drawable.ic_bell) }
                        }, label = { Text(stringResource(R.string.inbox_title)) })
                    NavigationBarItem(selected = ui.portal in setOf(Portal.PROFILE, Portal.PASSKEYS, Portal.SECURITY, Portal.ACTIVITY, Portal.PASSWORD, Portal.PREFERENCES),
                        onClick = { vm.portal(Portal.PROFILE) }, enabled = !busy,
                        icon = { Glyph(R.drawable.ic_person) }, label = { Text(stringResource(R.string.profile_title)) })
                    if (admin) NavigationBarItem(selected = false, onClick = vm::openAdmin, enabled = !busy,
                        icon = { Glyph(R.drawable.ic_shield) }, label = { Text(stringResource(R.string.admin_short)) })
                }
            }
        }
    }
}
