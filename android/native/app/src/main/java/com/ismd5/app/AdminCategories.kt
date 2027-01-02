package com.ismd5.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.ismd5.core.*

@Composable internal fun CategoryCard(item: ShopCategory?,access: AdminAccess,busy: Boolean,
                                      drill: (AdminDrill?) -> Unit) {
    if (item != null) {
        Text(item.name,style=MaterialTheme.typography.titleMedium)
        Caption(item.slug)
        if (item.description.isNotBlank()) Text(item.description)
        OutlinedButton({ drill(AdminDrill.CategoryProducts(item)) },enabled=!busy) {
            Text(stringResource(R.string.cat_list))
        }
    }
    if (!access.can("commerce.write")) return
    key(item,access) {
        var editing by remember { mutableStateOf(false) }
        var name by remember { mutableStateOf(item?.name.orEmpty()) }
        var slug by remember { mutableStateOf(item?.slug.orEmpty()) }
        var description by remember { mutableStateOf(item?.description.orEmpty()) }
        var confirm by remember { mutableStateOf(false) }
        val title = if (item == null) R.string.cat_new else R.string.cat_edit
        if (!editing) {
            FilledTonalButton({ editing = true },enabled=!busy) { Text(stringResource(title)) }
        } else {
            Text(stringResource(title),style=MaterialTheme.typography.titleMedium)
            OutlinedTextField(name,{ if (it.length <= 160 && it.none(Char::isISOControl)) name = it },
                Modifier.fillMaxWidth(),singleLine=true,enabled=!busy,label={ Text(stringResource(R.string.cat_name)) })
            OutlinedTextField(slug,{ if (it.length <= 60) slug = it },Modifier.fillMaxWidth(),singleLine=true,
                enabled=!busy,label={ Text(stringResource(R.string.cat_slug)) },
                supportingText={ Caption(stringResource(R.string.cat_help)) })
            OutlinedTextField(description,{ if (it.length <= 500) description = it },Modifier.fillMaxWidth(),maxLines=6,
                enabled=!busy,label={ Text(stringResource(R.string.cat_desc)) })
            val draft = CategoryDraft(item,slug,name,description)
            OutlinedButton({ confirm = true },enabled=!busy && draft.valid()) { Text(stringResource(title)) }
            TextButton({
                editing = false
                name = item?.name.orEmpty()
                slug = item?.slug.orEmpty()
                description = item?.description.orEmpty()
            },enabled=!busy) { Text(stringResource(R.string.admin_cancel)) }
            if (confirm) ConfirmAction(title,busy,{ confirm=false },{
                confirm=false
                drill(AdminDrill.SaveCategory(draft))
            }) {
                Text(name.trim())
                Caption(slug)
                Text(description.trim())
                Caption(stringResource(R.string.cat_note))
            }
        }
    }
}

@Composable internal fun CategoryProductsDialog(result: DrillResult.CategoryItems,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    val query = result.query
    key(query) {
        var term by remember { mutableStateOf(query.term) }
        fun load(page: Int) = drill(AdminDrill.CategoryProducts(query.category,page,term.trim()))
        DetailDialog(query.category.name,{ if (!busy) drill(null) }) {
            OutlinedTextField(term,{ if (it.length <= 100 && it.none(Char::isISOControl)) term = it },
                Modifier.fillMaxWidth(),enabled=!busy,singleLine=true,label={ Text(stringResource(R.string.desk_search)) },
                trailingIcon={ TextButton({ load(1) },enabled=!busy) { Text(stringResource(R.string.find_now)) } })
            Text(stringResource(R.string.cat_count,result.total))
            for (item in result.items) {
                Text(item.name,style=MaterialTheme.typography.titleMedium)
                Caption(item.sku+" · "+money(item.price))
                Caption(stringResource(if (item.active) R.string.product_live else R.string.product_hidden))
                HorizontalDivider()
            }
            Text(stringResource(R.string.admin_page,query.page))
            Row {
                TextButton({ load(query.page-1) },enabled=!busy && query.page > 1 && term.trim() == query.term) {
                    Text(stringResource(R.string.admin_previous))
                }
                TextButton({ load(query.page+1) },enabled=!busy && query.page < 10000 &&
                    query.page*10 < result.total && term.trim() == query.term) { Text(stringResource(R.string.admin_next)) }
            }
        }
    }
}

@Composable internal fun CategoryPickerDialog(result: DrillResult.CategoryPicker,busy: Boolean,drill: (AdminDrill?) -> Unit) {
    val product = result.product
    var pending by remember(result) { mutableStateOf<AdminDrill.AssignCategory?>(null) }
    DetailDialog(product.name,{ if (!busy) drill(null) }) {
        Caption(product.sku)
        Text(stringResource(R.string.cat_select))
        if (product.category != null) TextButton({ pending = AdminDrill.AssignCategory(product,null) },enabled=!busy) {
            Text(stringResource(R.string.cat_clear))
        }
        if (result.categories.isEmpty()) Caption(stringResource(R.string.admin_empty))
        for (category in result.categories) {
            val selected = category.id == product.category
            TextButton({ pending=AdminDrill.AssignCategory(product,category) },enabled=!busy && !selected) {
                Text((if (selected) "✓ " else "")+category.name+" · "+category.slug)
            }
        }
        Text(stringResource(R.string.admin_page,result.cursors.size+1))
        Row {
            TextButton({ drill(AdminDrill.PickCategory(product,-1)) },enabled=!busy && result.cursors.isNotEmpty()) {
                Text(stringResource(R.string.admin_previous))
            }
            TextButton({ drill(AdminDrill.PickCategory(product,1)) },enabled=!busy && result.next != null) {
                Text(stringResource(R.string.admin_next))
            }
        }
    }
    pending?.let { choice ->
        ConfirmAction(R.string.cat_confirm,busy,{ pending=null },{
            pending=null
            drill(choice)
        }) {
            Text(product.name+" · "+product.sku)
            Text(choice.category?.let { it.name+" · "+it.slug } ?: stringResource(R.string.cat_clear))
            Caption(stringResource(R.string.cat_note))
        }
    }
}
