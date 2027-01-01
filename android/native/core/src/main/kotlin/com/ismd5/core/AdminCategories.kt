package com.ismd5.core

import kotlinx.serialization.json.*

data class ShopCategory(val id: String,val slug: String,val name: String,val description: String,val revision: Long) {
    companion object {
        internal fun from(data: JsonObject) = ShopCategory(data.id(),data.text("slug"),data.text("name"),
            data.text("description"),data.number("revision",1))
    }
}
data class CategoryDraft(val before: ShopCategory?,val slug: String,val name: String,val description: String) {
    fun valid() = slug.matches(Regex("[a-z0-9][a-z0-9_-]{1,59}")) && name.trim().length in 1..160 &&
        name.none(Char::isISOControl) && description.trim().length <= 500 &&
        description.none { it.isISOControl() && it != '\n' && it != '\r' && it != '\t' } &&
        (before == null || slug != before.slug || name.trim() != before.name || description.trim() != before.description)
}

internal fun NativeApi.categoryList(cursor: String?): AdminContent {
    require(cursor == null || objectId.matches(cursor))
    val data = request(AdminSection.CATEGORIES.path,extraQuery=buildList {
        add("limit" to "20")
        if (cursor != null) add("cursor" to cursor)
    })
    val items = data.items().map { ShopCategory.from(it) }
    val next = if (data.flag("hasMore")) data.id("nextCursor") else null
    if (items.size > 20 || items.zipWithNext().any { (a,b) -> a.id >= b.id } ||
        (cursor != null && items.any { it.id <= cursor }) ||
        (next != null && (items.size != 20 || next != items.last().id))) throw ProtocolFailure()
    return AdminContent(emptyList(),items.map { AdminRow(it.name,it.slug,category=it) },
        hasNext=next != null,nextCursor=next)
}

internal fun NativeApi.saveCategory(section: AdminSection,access: AdminAccess,content: AdminContent,
                                    draft: CategoryDraft): DrillResult {
    require(section == AdminSection.CATEGORIES && access.can("commerce.write") && draft.valid())
    val prior = draft.before
    if (prior != null) require(objectId.matches(prior.id) && content.rows.count { it.category == prior } == 1)
    val path = if (prior == null) section.path else section.path+"/"+prior.id
    val result = ShopCategory.from(request(path,buildJsonObject {
        put("slug",draft.slug)
        put("name",draft.name.trim())
        put("description",draft.description.trim())
        if (prior != null) put("revision",prior.revision)
    },method=if (prior == null) "POST" else "PUT"))
    if (result.name != draft.name.trim() || result.slug != draft.slug || result.description != draft.description.trim() ||
        (prior != null && (result.id != prior.id || result.revision != prior.revision+1))) throw DeskChanged()
    return DrillResult.Updated
}

internal fun NativeApi.browseCategory(section: AdminSection,content: AdminContent,
                                      query: AdminDrill.CategoryProducts): DrillResult {
    val category = query.category
    require(section == AdminSection.CATEGORIES && objectId.matches(category.id) &&
        content.rows.count { it.category == category } == 1 && query.page in 1..10000 &&
        query.term.length <= 100 && query.term.none(Char::isISOControl))
    val data = request(AdminSection.PRODUCTS.path,extraQuery=listOf("category" to category.id,
        "limit" to "10","page" to query.page.toString(),"q" to query.term.trim()))
    val products = data.items().map { CatalogItem.from(it) }
    if (products.size > 10 || products.any { it.category != category.id }) throw ProtocolFailure()
    return DrillResult.CategoryItems(query,products,data.number("total",products.size.toLong()))
}

internal fun NativeApi.pickCategory(section: AdminSection,access: AdminAccess,content: AdminContent,
                                    command: AdminDrill.PickCategory): DrillResult {
    require(section == AdminSection.PRODUCTS && access.can("commerce.write") &&
        content.rows.count { it.product == command.product } == 1)
    val previous = content.drill as? DrillResult.CategoryPicker
    val cursors = when(command.delta) {
        0 -> emptyList()
        1 -> {
            require(previous != null && previous.product == command.product && previous.next != null)
            previous.cursors + requireNotNull(previous.next)
        }
        -1 -> {
            require(previous != null && previous.product == command.product && previous.cursors.isNotEmpty())
            previous.cursors.dropLast(1)
        }
        else -> throw IllegalArgumentException()
    }
    val page = categoryList(cursors.lastOrNull())
    return DrillResult.CategoryPicker(command.product,page.rows.map { requireNotNull(it.category) },cursors,page.nextCursor)
}

internal fun NativeApi.assignCategory(section: AdminSection,access: AdminAccess,content: AdminContent,
                                      command: AdminDrill.AssignCategory): DrillResult {
    val picker = content.drill as? DrillResult.CategoryPicker ?: throw IllegalArgumentException()
    val item = picker.product
    val target = command.category
    require(section == AdminSection.PRODUCTS && access.can("commerce.write") && command.product == item &&
        content.rows.count { it.product == item } == 1 && item.category != target?.id &&
        (target == null || objectId.matches(target.id) && target in picker.categories))
    if (target != null && categoryList(picker.cursors.lastOrNull()).rows.none { it.category == target }) throw DeskChanged()
    try {
        writeCatalogItem(access,item,item.name,item.price,item.active,target?.id)
    } catch (_: ShopChanged) { throw DeskChanged() }
    return DrillResult.Updated
}
