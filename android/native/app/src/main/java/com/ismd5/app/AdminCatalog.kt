package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import com.ismd5.core.*

private enum class CatalogAction(val title: Int) {
    CREATE(R.string.catalog_draft), DESCRIPTION(R.string.catalog_description),
    DELIVERY(R.string.catalog_delivery), ARCHIVE(R.string.catalog_archive)
}

@Composable internal fun CatalogTools(access: AdminAccess, busy: Boolean, drill: (AdminDrill?) -> Unit,
                                      item: CatalogItem? = null, category: ShopCategory? = null) {
    if (!access.can("commerce.write")) return
    key(item,category,access) {
        var action by remember { mutableStateOf<CatalogAction?>(null) }
        val archive = access.can("trash.write") && (category != null || item?.canArchive() == true)
        val options = buildList {
            if (item == null && category == null) add(CatalogAction.CREATE)
            if (item != null) {
                add(CatalogAction.DESCRIPTION)
                if (item.kind in setOf("digital","service")) add(CatalogAction.DELIVERY)
            }
            if (archive) add(CatalogAction.ARCHIVE)
        }
        for (option in options) {
            OutlinedButton({ action = option },enabled = !busy) {
                Text(stringResource(option.title))
            }
        }
        val selected = action
        if (selected == CatalogAction.ARCHIVE && archive) {
            ConfirmAction(selected.title,busy,{ action = null },{
                action = null
                drill(AdminDrill.ArchiveListing(item,category))
            }) {
                Text(item?.name ?: category?.name.orEmpty())
                Caption(item?.sku ?: category?.slug.orEmpty())
                Text(stringResource(if (item == null) R.string.catalog_empty_only else R.string.catalog_unsold_only))
            }
        } else if (selected != null && selected in options) {
            CatalogEditor(selected,item,busy,{ action = null }) {
                action = null
                drill(it)
            }
        }
    }
}

@Composable private fun CatalogEditor(action: CatalogAction, item: CatalogItem?, busy: Boolean,
                                      close: () -> Unit, submit: (AdminDrill) -> Unit) {
    val create = action == CatalogAction.CREATE
    val replacing = action == CatalogAction.DELIVERY
    var sku by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var price by remember { mutableStateOf("") }
    var service by remember { mutableStateOf(false) }
    var days by remember { mutableStateOf("0") }
    var description by remember { mutableStateOf(item?.description.orEmpty()) }
    var delivery by remember { mutableStateOf("") }
    var visible by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    val draft = CatalogDraft(sku,name,if (service) "service" else "digital",price.toLongOrNull() ?: 0,
        description,delivery,if (service) days.toIntOrNull() ?: -1 else 0)
    val valid = when {
        create -> draft.valid()
        replacing -> delivery.isNotBlank()
        else -> description.trim() != item?.description
    }
    DetailDialog(stringResource(action.title),{ if (!busy) close() }) {
        if (item != null) Text(item.name+" · "+item.sku)
        if (create) {
            Caption(stringResource(R.string.catalog_hidden))
            OutlinedTextField(sku,{ if (it.length <= 60) sku=it },Modifier.fillMaxWidth(),
                singleLine=true,label={ Text(stringResource(R.string.catalog_sku)) },
                supportingText={ Caption(stringResource(R.string.cat_help)) })
            OutlinedTextField(name,{ if (it.length <= 160 && it.none(Char::isISOControl)) name=it },
                Modifier.fillMaxWidth(),singleLine=true,label={ Text(stringResource(R.string.product_name)) })
            OutlinedTextField(price,{ if (it.length <= 13 && it.all { c -> c in '0'..'9' }) price=it },
                Modifier.fillMaxWidth(),singleLine=true,label={ Text(stringResource(R.string.product_price)) },
                keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number))
            Row {
                FilterChip(!service,{ service=false },{ Text(stateName("digital")) })
                FilterChip(service,{ service=true },{ Text(stateName("service")) })
            }
            if (service) OutlinedTextField(days,{ if (it.length <= 4 && it.all { c -> c in '0'..'9' }) days=it },
                Modifier.fillMaxWidth(),singleLine=true,label={ Text(stringResource(R.string.catalog_days)) },
                keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number))
        }
        if (!replacing) OutlinedTextField(description,{
            if (it.length <= 2000 && it.none { c -> c.isISOControl() && c !in "\n\r\t" }) description=it
        },Modifier.fillMaxWidth(),maxLines=6,label={ Text(stringResource(R.string.catalog_description)) })
        if (create || replacing) {
            Caption(stringResource(R.string.catalog_future))
            OutlinedTextField(delivery,{
                if (it.length <= 10000 && it.none { c -> c.isISOControl() && c !in "\n\r\t" }) delivery=it
            },Modifier.fillMaxWidth(),maxLines=6,label={ Text(stringResource(R.string.catalog_contents)) },
                visualTransformation=if (visible) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password))
            TextButton({ visible = !visible }) {
                Text(stringResource(if (visible) R.string.catalog_hide else R.string.catalog_show))
            }
        }
        Button({ visible=false; confirm=true },enabled=!busy && valid) {
            Text(stringResource(R.string.appearance_save))
        }
    }
    if (confirm && valid) ConfirmAction(action.title,busy,{ confirm=false },{
        val command = if (create) AdminDrill.CreateDraft(draft)
            else AdminDrill.EditCopy(requireNotNull(item),if (replacing) delivery else description,replacing)
        delivery = ""
        confirm = false
        submit(command)
    }) {
        Text((item?.name ?: name.trim())+" · "+(item?.sku ?: sku))
        if (create) {
            Text(stateName(draft.kind)+" · "+money(draft.price))
            if (service) Caption(stringResource(R.string.catalog_duration,draft.days))
            Caption(stringResource(R.string.catalog_hidden))
        }
        if (!replacing) Text(description.trim().ifBlank { stringResource(R.string.catalog_blank) })
        if (create || replacing) Text(stringResource(R.string.catalog_future))
    }
}
