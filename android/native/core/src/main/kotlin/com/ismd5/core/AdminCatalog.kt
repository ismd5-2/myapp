package com.ismd5.core

import kotlinx.serialization.json.*

private fun String.catalogText(max: Int) = length <= max &&
    none { it.isISOControl() && it !in "\r\n\t" }

// A transient command, never a data class or part of an Admin row.
class CatalogDraft(val sku: String, val name: String, val kind: String, val price: Long,
                   val description: String, val delivery: String, val days: Int) {
    fun valid() = sku.matches(Regex("[a-z0-9][a-z0-9_-]{1,59}")) && name.trim().length in 1..160 &&
        name.none(Char::isISOControl) && price in 1..VND_LIMIT && description.catalogText(2000) &&
        delivery.isNotBlank() && delivery.catalogText(10000) && days in 0..3650 &&
        (kind == "service" || kind == "digital" && days == 0)
}

internal fun NativeApi.createDraft(section: AdminSection, access: AdminAccess, draft: CatalogDraft): DrillResult {
    require(section == AdminSection.PRODUCTS && access.can("commerce.write") && draft.valid())
    val data = request(section.path, buildJsonObject {
        put("sku",draft.sku)
        put("name",draft.name.trim())
        put("price",draft.price)
        put("kind",draft.kind)
        put("description",draft.description.trim())
        put("delivery",draft.delivery.trim())
        put("days",draft.days)
        put("active",false)
        put("addon","")
        put("requirePurchase",false)
    })
    val item = CatalogItem.from(data)
    if (item.active || item.revision != 1L || item.sales != 0L || item.category != null ||
        item.kind != draft.kind || item.price != draft.price || item.name != draft.name.trim() ||
        item.sku != draft.sku || data.number("days") != draft.days.toLong() ||
        data.text("description") != draft.description.trim() || data.text("delivery") != draft.delivery.trim())
        throw ProtocolFailure()
    return DrillResult.Updated
}

internal fun NativeApi.editCopy(section: AdminSection, access: AdminAccess, content: AdminContent,
                                command: AdminDrill.EditCopy): DrillResult {
    val item = command.item
    require(section == AdminSection.PRODUCTS && access.can("commerce.write") &&
        content.rows.count { it.product == item } == 1 && item.revision > 0)
    if (command.delivery) require(item.kind in setOf("digital","service") &&
        command.value.isNotBlank() && command.value.catalogText(10000))
    else require(command.value.catalogText(2000) && command.value.trim() != item.description)
    try {
        writeCatalogItem(access,item,item.name,item.price,item.active,item.category,command)
    } catch (_: ShopChanged) { throw DeskChanged() }
    return DrillResult.Updated
}

fun CatalogItem.canArchive() = !active && sales == 0L && revision > 0 && kind in setOf("digital","service")

internal fun NativeApi.archiveListing(section: AdminSection, access: AdminAccess, content: AdminContent,
                                      command: AdminDrill.ArchiveListing, viewer: String): DrillResult {
    require(access.can("commerce.write") && access.can("trash.write"))
    val item = command.item
    val category = command.category
    val (id,revision,resource) = when {
        item != null && category == null -> {
            require(section == AdminSection.PRODUCTS && item.canArchive() &&
                content.rows.count { it.product == item } == 1)
            Triple(item.id,item.revision,"core.products")
        }
        category != null && item == null -> {
            require(section == AdminSection.CATEGORIES && content.rows.count { it.category == category } == 1)
            Triple(category.id,category.revision,"core.product-categories")
        }
        else -> throw IllegalArgumentException()
    }
    require(objectId.matches(id) && revision > 0)
    val receipt = request(section.path+"/"+id,buildJsonObject { put("revision",revision) },method="DELETE")
    if (receipt.text("resource") != resource || receipt.id("actor") != viewer ||
        receipt.text("id").isBlank() || receipt.text("deletedAt").isBlank()) throw ProtocolFailure()
    return DrillResult.Updated
}
