package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ismd5.core.*

@Composable internal fun stateName(status: String): String = stringResource(when (status) {
    "approved" -> R.string.s_approved
    "rejected" -> R.string.s_rejected
    "pending" -> R.string.s_pending
    "expired" -> R.string.s_expired
    "available" -> R.string.s_available
    "paid" -> R.string.s_paid
    "canceled" -> R.string.s_canceled
    "fulfilled" -> R.string.s_fulfilled
    "refunded" -> R.string.s_refunded
    "service" -> R.string.s_service
    "addon" -> R.string.addon_title
    "digital" -> R.string.s_digital
    "new" -> R.string.s_new
    "working" -> R.string.s_working
    "waiting" -> R.string.s_waiting
    "resolved" -> R.string.s_resolved
    "closed" -> R.string.s_closed
    "credit" -> R.string.s_credit
    "debit" -> R.string.s_debit
    "" -> R.string.s_all
    else -> R.string.s_unknown
})

@Composable internal fun Caption(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable private fun SearchPanel(ui: AuthUi, vm: AuthViewModel) {
    var text by remember(ui.account.search) { mutableStateOf(ui.account.search) }
    val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
    fun apply(kind: String) {
        keyboard?.hide()
        vm.member.search(text, kind)
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        OutlinedTextField(text, { if (it.length <= 100 && it.none(Char::isISOControl)) text = it },
            Modifier.fillMaxWidth(), enabled = !ui.busy, singleLine = true, label = { Text(stringResource(R.string.find_items)) },
            keyboardOptions = KeyboardOptions(imeAction = androidx.compose.ui.text.input.ImeAction.Search),
            keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSearch = { apply(ui.account.kind) }),
            trailingIcon = { TextButton({ apply(ui.account.kind) }, enabled = !ui.busy) { Text(stringResource(R.string.find_now)) } })
        if (ui.portal in setOf(Portal.PRODUCTS, Portal.SUPPORT)) Row(Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (kind in if (ui.portal == Portal.SUPPORT) DeskFilter.ticketStates else listOf("", "digital", "service", "addon")) {
                FilterChip(kind == ui.account.kind, { apply(kind) }, { Text(stateName(kind)) }, enabled = !ui.busy)
            }
        }
    }
}

internal fun LazyListScope.memberItems(ui: AuthUi, vm: AuthViewModel, web: (String) -> Unit) {
    val data = ui.account
    val busy = ui.busy
    when (ui.portal) {
        Portal.CART -> {
            data.cart?.let { cart ->
                item { CartSummary(cart, data.balance, ui, vm) }
                items(cart.lines, key = { it.id }) { line -> CartRow(line, cart, ui, vm) }
                if (cart.lines.size > 1) item {
                    var confirm by remember(cart) { mutableStateOf(false) }
                    TextButton({ confirm = true }, Modifier.fillMaxWidth(), enabled = !busy) {
                        Text(stringResource(R.string.clear_cart))
                    }
                    if (confirm) ConfirmAction(R.string.clear_cart, busy, { confirm = false }, {
                        confirm = false
                        vm.member.clearCart(cart)
                    }) { Text(stringResource(R.string.clear_cart_check)) }
                }
                item { OutlinedButton({ vm.portal(Portal.PRODUCTS) }, Modifier.fillMaxWidth(), enabled = !busy) {
                    Text(stringResource(R.string.continue_shopping))
                } }
            }
        }
        Portal.PRODUCTS -> item {
            MorphePanel {
                PortalRow(R.drawable.ic_morphe_store, stringResource(R.string.cart_title),
                    data.cart?.let { stringResource(R.string.cart_summary, it.quantity, money(it.total)) } ?: "—",
                    !busy) { vm.portal(Portal.CART) }
                SearchPanel(ui, vm)
            }
        }
        Portal.ORDERS -> item { MorphePanel {
            OrderFilters(data.kind, busy) { vm.member.search("", it) }
            PortalRow(R.drawable.ic_layers, stringResource(R.string.purchased_access), enabled = !busy) { vm.portal(Portal.ACCESS) }
        } }
        Portal.WALLET -> item {
            MorpheBanner {
                Text(stringResource(R.string.balance))
                Text(money(data.balance), style = MaterialTheme.typography.headlineLarge)
                Spacer(Modifier.height(12.dp))
                Button({ vm.portal(Portal.DEPOSITS) }, enabled = !busy) { Text(stringResource(R.string.deposit)) }
            }
            Spacer(Modifier.height(8.dp))
            SearchPanel(ui, vm)
        }
        Portal.DEPOSITS -> data.rules?.let { rules -> item { DepositForm(ui, rules, vm) } }
        Portal.AFFILIATE -> data.referral?.let { summary -> item { Referrals(summary) } }
        Portal.ADDONS -> addonItems(ui, vm, web)
        Portal.SUPPORT -> item {
            AuthAction(R.string.new_ticket, true, busy) { vm.portal(Portal.NEW_TICKET) }
            SearchPanel(ui, vm)
        }
        Portal.NEW_TICKET -> item { NewTicketPanel(ui, vm) }
        else -> Unit
    }
    val page = data.page ?: return
    if (page.rows.isEmpty()) item { MorphePanel { Text(stringResource(R.string.no_items)) } }
    items(page.rows) { row ->
        key(row.label, row.orderId, row.ticketId, row.product?.id) {
            MorphePanel {
                if (row.status.isNotEmpty()) {
                    Text(stateName(row.status), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                }
                Text(row.label, style = MaterialTheme.typography.titleMedium)
                if (row.detail.isNotBlank()) Caption(when (ui.portal) {
                    Portal.PRODUCTS, Portal.ACTIVITY -> row.detail
                    Portal.ACCESS -> stringResource(R.string.until_date, localTime(row.detail))
                    else -> localTime(row.detail)
                })
                row.amount?.let {
                    val sign = when (row.status) { "debit" -> "−"; "credit" -> "+"; else -> "" }
                    Text(sign + money(it, row.currency), style = MaterialTheme.typography.titleLarge,
                        color = if (row.status == "debit") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                }
                row.balanceAfter?.let { Caption(stringResource(R.string.balance_after, money(it))) }
                row.product?.let { ProductPanel(ui, vm, it) }
                row.deposit?.let { d ->
                    var open by remember(d) { mutableStateOf(false) }
                    FilledTonalButton({ open = true }, enabled = !busy) { Text(stringResource(R.string.view_details)) }
                    if (open) DepositDialog(d) { open = false }
                }
                row.commission?.let { FeePanel(ui, vm, it) }
                row.orderId?.let { id ->
                    FilledTonalButton({ vm.member.order(id) }, enabled = !busy) { Text(stringResource(R.string.order_details)) }
                }
                row.ticketId?.let { id ->
                    FilledTonalButton({ vm.openTicket(id) }, enabled = !busy) { Text(stringResource(R.string.support_open)) }
                }
            }
        }
    }
    if (page.cursor != null) item {
        OutlinedButton({ vm.loadPortal(true) }, Modifier.fillMaxWidth(), enabled = !busy) { Text(stringResource(R.string.more_items)) }
    }
}

@Composable private fun ProductPanel(ui: AuthUi, vm: AuthViewModel, product: ShopProduct) {
    val cart = ui.account.cart
    val existing = cart?.lines?.find { it.id == product.id }
    val count = existing?.quantity ?: 0
    val full = (cart?.lines?.size ?: 0) >= 20 && count == 0
    Caption(stateName(product.kind) + if (product.days > 0) " · " + pluralStringResource(R.plurals.access_days, product.days, product.days) else "")
    if (product.description.isNotBlank()) Text(product.description)
    if (count != 0) Caption(stringResource(R.string.already_in_cart, count))
    if (full) Caption(stringResource(R.string.cart_limit))
    if (count >= product.limit || full) {
        FilledTonalButton({ vm.portal(Portal.CART) }, enabled = !ui.busy) { Text(stringResource(R.string.cart_title)) }
    } else Button({ if (cart != null) vm.member.changeLine(cart, product.id, count + 1, product) },
        enabled = !ui.busy && cart != null && existing?.available != false) { Text(stringResource(R.string.add_cart)) }
}

@Composable private fun CartSummary(cart: Cart, balance: Long?, ui: AuthUi, vm: AuthViewModel) {
    var confirm by remember(cart, balance) { mutableStateOf(false) }
    MorpheBanner {
        Text(pluralStringResource(R.plurals.cart_total, cart.quantity, cart.quantity))
        Text(money(cart.total), style = MaterialTheme.typography.headlineLarge)
        Text(stringResource(R.string.wallet_available, money(balance)))
        Spacer(Modifier.height(12.dp))
        when {
            cart.lines.isEmpty() -> Text(stringResource(R.string.empty_cart))
            !cart.available -> Text(stringResource(R.string.cart_unavailable))
            balance == null -> Text(stringResource(R.string.portal_error))
            cart.total > balance -> {
                Text(stringResource(R.string.shortfall, money(cart.total - balance)))
                Button({ vm.portal(Portal.DEPOSITS) }, enabled = !ui.busy) { Text(stringResource(R.string.deposit)) }
            }
            else -> Button({ confirm = true }, Modifier.fillMaxWidth(), enabled = !ui.busy) { Text(stringResource(R.string.pay_wallet)) }
        }
    }
    if (confirm) ConfirmAction(R.string.pay_wallet, ui.busy, { confirm = false }, {
        confirm = false
        vm.member.buy(cart)
    }) {
        cart.lines.forEach { Text(it.name + " × " + it.quantity + " · " + money(it.subtotal)) }
        HorizontalDivider()
        Text(stringResource(R.string.charge_amount, money(cart.total)), style = MaterialTheme.typography.titleMedium)
        Text(stringResource(R.string.balance_after, money(balance?.minus(cart.total))))
    }
}

@Composable private fun CartRow(line: Line, cart: Cart, ui: AuthUi, vm: AuthViewModel) {
    var removing by remember(line.id) { mutableStateOf(false) }
    MorphePanel {
        Text(line.name, style = MaterialTheme.typography.titleMedium)
        Caption(money(line.price) + " × " + line.quantity)
        Text(money(line.subtotal), style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.primary)
        if (!line.available) Text(stringResource(R.string.s_unavailable), color = MaterialTheme.colorScheme.error)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (line.kind == "digital" && line.available) {
                val less = stringResource(R.string.fewer_units)
                val more = stringResource(R.string.more_units)
                FilledTonalIconButton({ vm.member.changeLine(cart, line.id, line.quantity - 1) },
                    Modifier.semantics { contentDescription = less }, enabled = !ui.busy && line.quantity > 1) { Text("−") }
                Text(line.quantity.toString(), Modifier.padding(horizontal = 10.dp))
                FilledTonalIconButton({ vm.member.changeLine(cart, line.id, line.quantity + 1) },
                    Modifier.semantics { contentDescription = more }, enabled = !ui.busy && line.quantity < 99) { Text("+") }
            }
            Spacer(Modifier.weight(1f))
            TextButton({ removing = true }, enabled = !ui.busy) { Text(stringResource(R.string.remove_line)) }
        }
    }
    if (removing) ConfirmAction(R.string.remove_line, ui.busy, { removing = false }, {
        removing = false
        vm.member.changeLine(cart, line.id, 0)
    }) { Text(line.name) }
}

@Composable private fun DepositForm(ui: AuthUi, rules: DepositRules, vm: AuthViewModel) {
    var raw by remember(rules, ui.account.receipt) { mutableStateOf("") }
    var note by remember(rules, ui.account.receipt) { mutableStateOf("") }
    var confirm by remember(rules) { mutableStateOf(false) }
    val amount = raw.toLongOrNull()
    MorphePanel {
        Text(stringResource(R.string.deposit), style = MaterialTheme.typography.titleMedium)
        if (!rules.enabled) Caption(stringResource(R.string.deposit_off)) else {
            Caption(pluralStringResource(R.plurals.deposit_range, rules.hours, money(rules.minimum), money(rules.maximum), rules.hours))
            OutlinedTextField(raw, { if (it.length <= 13 && it.all { c -> c in '0'..'9' }) raw = it },
                Modifier.fillMaxWidth(), enabled = !ui.busy, label = { Text(stringResource(R.string.amount_vnd)) },
                singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                isError = amount != null && amount !in rules.minimum..rules.maximum,
                supportingText = { if (amount != null) Text(money(amount)) })
            OutlinedTextField(note, { if (it.length <= 500) note = it }, Modifier.fillMaxWidth(),
                enabled = !ui.busy, label = { Text(stringResource(R.string.optional_note)) }, maxLines = 3)
            AuthAction(R.string.new_deposit, amount != null && amount in rules.minimum..rules.maximum, ui.busy) { confirm = true }
        }
    }
    if (confirm && amount != null) ConfirmAction(R.string.new_deposit, ui.busy, { confirm = false }, {
        confirm = false
        vm.member.deposit(rules, amount, note)
    }) {
        Text(money(amount), style = MaterialTheme.typography.titleLarge)
        if (note.isNotBlank()) Text(note)
        Text(stringResource(R.string.deposit_help))
    }
}

@Composable private fun Referrals(summary: ReferralSummary) {
    val url = "https://" + BuildConfig.SITE_HOST + "/r/" + summary.code
    val context = androidx.compose.ui.platform.LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        MorpheBanner {
            Text(stringResource(R.string.s_available))
            Text(money(summary.available), style = MaterialTheme.typography.headlineLarge)
            Text(stringResource(R.string.pending_sum, money(summary.pending)))
            if (summary.debt > 0) Text(stringResource(R.string.debt_sum, money(summary.debt)))
        }
        MorphePanel {
            Text(stringResource(R.string.invite_stats, summary.clicks, summary.users))
            SelectionContainer { Text(url, color = MaterialTheme.colorScheme.primary) }
            FilledTonalButton({
                val share = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(android.content.Intent.EXTRA_TEXT, url)
                context.startActivity(android.content.Intent.createChooser(share, null))
            }) { Text(stringResource(R.string.share_invite)) }
        }
    }
}

@Composable private fun FeePanel(ui: AuthUi, vm: AuthViewModel, fee: Commission) {
    var confirm by remember(fee) { mutableStateOf(false) }
    val debt = ui.account.referral?.debt
    if (fee.reason.isNotBlank()) Caption(fee.reason)
    if (fee.status == "paid") Caption(stringResource(R.string.paid_net, money(fee.paid), money(fee.offset)))
    if (fee.status == "available" && debt != null) {
        FilledTonalButton({ confirm = true }, enabled = !ui.busy) { Text(stringResource(R.string.transfer_wallet)) }
        if (confirm) ConfirmAction(R.string.transfer_wallet, ui.busy, { confirm = false }, {
            confirm = false
            vm.member.transfer(fee)
        }) {
            Text(fee.reference)
            Text(stringResource(R.string.transfer_net, money(fee.amount), money(minOf(fee.amount, debt)),
                money((fee.amount - debt).coerceAtLeast(0))))
        }
    }
}

private fun LazyListScope.addonItems(ui: AuthUi, vm: AuthViewModel, web: (String) -> Unit) {
    val all = ui.account.addons ?: return
    val search = ui.account.search
    val entries = all.filter { it.name.contains(search.trim(), true) || it.id.contains(search.trim(), true) }
    item {
        OutlinedTextField(search, vm.member::filterAddons, Modifier.fillMaxWidth(), enabled = !ui.busy,
            label = { Text(stringResource(R.string.find_items)) }, singleLine = true)
    }
    if (entries.isEmpty()) item { Caption(stringResource(R.string.no_items)) }
    items(entries, key = { it.id }) { addon ->
        MorphePanel {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(addon.name, style = MaterialTheme.typography.titleMedium)
                    Caption(addon.version)
                }
                Switch(addon.enabled, { vm.member.toggle(addon, AddonOption.ENABLED, it) }, enabled = !ui.busy)
            }
            if (addon.description.isNotEmpty()) Text(addon.description)
            if (addon.enabled) {
                if (LocalTool.forId(addon.id) != null) {
                    Button({ vm.member.openTool(addon.id) }, enabled = !ui.busy, modifier = Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.native_tools))
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    FilterChip(addon.pinned, { vm.member.toggle(addon, AddonOption.PINNED, !addon.pinned) },
                        { Text(stringResource(if (addon.pinned) R.string.unpin_addon else R.string.pin_addon)) }, enabled = !ui.busy)
                    Spacer(Modifier.weight(1f))
                    TextButton({ web("/addons/" + addon.id) }, enabled = !ui.busy) { Text(stringResource(R.string.open_tool_web)) }
                }
            }
        }
    }
}
