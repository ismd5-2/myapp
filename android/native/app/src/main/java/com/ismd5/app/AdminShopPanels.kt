package com.ismd5.app

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ismd5.core.*

@Composable internal fun OrderFilters(current: String, busy: Boolean, filter: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (status in listOf("", "fulfilled", "refunded")) {
            FilterChip(current == status, { filter(status) }, { Text(stateName(status)) }, enabled = !busy)
        }
    }
}

@Composable internal fun ShopFilterPanel(section: AdminSection, current: String, kind: String,
                                         busy: Boolean, filter: (String, String) -> Unit) {
    if (section == AdminSection.ORDERS) {
        OrderFilters(current, busy) { filter(it, "") }
    } else {
        var query by remember(current) { mutableStateOf(current) }
        val keyboard = LocalSoftwareKeyboardController.current
        fun search(next: String) {
            keyboard?.hide()
            filter(query, next)
        }
        OutlinedTextField(query, { if (it.length <= 100 && it.none(Char::isISOControl)) query = it },
            Modifier.fillMaxWidth(), singleLine = true, enabled = !busy, label = { Text(stringResource(R.string.shop_product_query)) },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { search(kind) }),
            trailingIcon = { TextButton({ search(kind) }, enabled = !busy) { Text(stringResource(R.string.find_now)) } })
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (option in listOf("", "digital", "service", "addon")) {
                FilterChip(kind == option, { search(option) }, { Text(stateName(option)) }, enabled = !busy)
            }
        }
    }
}

@Composable internal fun OrderReview(item: AdminOrder, access: AdminAccess, busy: Boolean,
                                    submit: (AdminOrder, String) -> Unit) {
    val order = item.order
    var open by remember(item) { mutableStateOf(false) }
    var confirm by remember(item) { mutableStateOf(false) }
    var reason by remember(item) { mutableStateOf("") }
    val buyer = listOf(item.name, item.buyer).filter(String::isNotBlank).joinToString(" · ")
    val amount = money(order.total, order.currency)
    Text(stateName(order.status), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
    Text(order.reference, style = MaterialTheme.typography.titleMedium)
    Caption(localTime(order.createdAt))
    Text(amount, style = MaterialTheme.typography.titleLarge)
    if (!open) {
        FilledTonalButton({ open = true }, enabled = !busy) { Text(stringResource(R.string.order_details)) }
        return
    }
    HorizontalDivider()
    Caption(stringResource(R.string.order_buyer))
    Text(buyer)
    order.lines.forEach { line ->
        Text(line.name, style = MaterialTheme.typography.titleSmall)
        Caption(money(line.price, order.currency) + " × " + line.quantity + " · " + money(line.subtotal, order.currency))
    }
    if (order.reason.isNotBlank()) Caption(order.reason)
    if (order.currency != "VND") Caption(stringResource(R.string.order_external))
    if (item.refundable(access)) {
        OutlinedTextField(reason, { if (it.length <= 500) reason = it }, Modifier.fillMaxWidth(), enabled = !busy,
            label = { Text(stringResource(R.string.order_reason)) }, maxLines = 4)
        OutlinedButton({ confirm = true }, enabled = !busy && reason.isNotBlank(),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
            Text(stringResource(R.string.order_refund))
        }
        if (confirm) ConfirmAction(R.string.order_refund, busy, { confirm = false }, {
            confirm = false
            submit(item, reason.trim())
            reason = ""
        }) {
            Text(order.reference)
            Text(amount, style = MaterialTheme.typography.headlineSmall)
            Text(buyer)
            Text(reason.trim())
            Text(stringResource(R.string.order_refund_warning), color = MaterialTheme.colorScheme.error)
        }
    }
    TextButton({ open = false; confirm = false; reason = "" }, enabled = !busy) { Text(stringResource(R.string.update_close)) }
}

@Composable internal fun ProductReview(item: CatalogItem, access: AdminAccess, busy: Boolean,
                                      save: (CatalogItem, String, Long, Boolean) -> Unit) {
    var editing by remember(item) { mutableStateOf(false) }
    var confirm by remember(item) { mutableStateOf(false) }
    var name by remember(item) { mutableStateOf(item.name) }
    var rawPrice by remember(item) { mutableStateOf(item.price.toString()) }
    var active by remember(item) { mutableStateOf(item.active) }
    Text(item.name, style = MaterialTheme.typography.titleMedium)
    Caption(item.sku + " · " + stateName(item.kind))
    Text(money(item.price), style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.primary)
    Caption(stringResource(if (item.active) R.string.product_live else R.string.product_hidden) + " · " +
        stringResource(R.string.product_sales, item.sales))
    if (item.description.isNotBlank()) Caption(item.description)
    if (!access.can("commerce.write")) return
    if (!editing) {
        FilledTonalButton({ editing = true }, enabled = !busy) { Text(stringResource(R.string.edit_product)) }
        return
    }
    val price = rawPrice.toLongOrNull()
    val valid = name.isNotBlank() && price != null && price in 1..1_000_000_000_000L &&
        (name.trim() != item.name || price != item.price || active != item.active)
    OutlinedTextField(name, { if (it.length <= 160 && it.none(Char::isISOControl)) name = it },
        Modifier.fillMaxWidth(), singleLine = true, label = { Text(stringResource(R.string.product_name)) }, enabled = !busy)
    OutlinedTextField(rawPrice, { if (it.length <= 13 && it.all { ch -> ch in '0'..'9' }) rawPrice = it },
        Modifier.fillMaxWidth(), singleLine = true, label = { Text(stringResource(R.string.product_price)) },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), enabled = !busy)
    Preference(R.string.product_live, !busy, active) { active = it }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton({
            editing = false; name = item.name; rawPrice = item.price.toString(); active = item.active
        }, enabled = !busy) { Text(stringResource(R.string.admin_cancel)) }
        Button({ confirm = true }, enabled = !busy && valid) { Text(stringResource(R.string.appearance_save)) }
    }
    if (confirm && valid) ConfirmAction(R.string.edit_product, busy, { confirm = false }, {
        confirm = false
        save(item, name.trim(), price, active)
    }) {
        Text(item.sku)
        Text(name.trim(), style = MaterialTheme.typography.titleMedium)
        Text(money(item.price) + " → " + money(price))
        Text(stringResource(if (active) R.string.product_live else R.string.product_hidden))
    }
}
