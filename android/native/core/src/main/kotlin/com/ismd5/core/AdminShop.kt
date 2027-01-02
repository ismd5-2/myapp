package com.ismd5.core

import kotlinx.serialization.json.*

internal fun JsonObject.orderCurrency(): String = text("currency").also {
    if (it !in setOf("VND", "XTR")) throw ProtocolFailure()
}

data class AdminOrder(val order: ShopOrder, val buyer: String, val name: String) {
    fun refundable(access: AdminAccess) = AdminSection.ORDERS.permitted(access) && access.can("commerce.write") &&
        order.status == "fulfilled" && order.currency == "VND"

    companion object {
        internal fun from(data: JsonObject): AdminOrder {
            // Delivery may be a license or account secret. Never retain it in an Admin row.
            val lines = JsonArray(data.items().map { JsonObject(it - "delivery") })
            val order = ShopOrder.from(JsonObject(data + ("items" to lines)))
            return AdminOrder(order, data.id("userId"), data.display("userName", 120))
        }
    }
}

class ShopChanged : java.io.IOException("Refresh the current record")

fun NativeApi.refundOrder(access: AdminAccess, selected: AdminOrder, reason: String): AdminOrder {
    val id = selected.order.id
    require(selected.refundable(access) && objectId.matches(id) && reason.trim().length in 1..500)
    val path = AdminSection.ORDERS.path
    val current = request(path, query = "order" to id, extraQuery = listOf("limit" to "1"))
        .items().singleOrNull()?.let(AdminOrder::from)
    if (current != selected) throw ShopChanged()
    val result = request("$path/$id/refund", buildJsonObject { put("reason", reason.trim()) })
    val refunded = AdminOrder.from(result.obj("order"))
    if (refunded.order.status != "refunded" || refunded.buyer != selected.buyer ||
        refunded.order.id != id || refunded.order.currency != "VND" ||
        refunded.order.total != selected.order.total || refunded.order.reference != selected.order.reference)
        throw ProtocolFailure()
    return refunded
}

data class CatalogItem(val id: String, val sku: String, val name: String, val kind: String, val price: Long,
                       val active: Boolean, val revision: Long, val sales: Long, val description: String,
                       val category: String? = null) {
    companion object {
        internal fun from(row: JsonObject): CatalogItem {
            if (row.text("currency") != "VND" || row.text("kind") !in productKinds) throw ProtocolFailure()
            return CatalogItem(row.id(), row.text("sku"), row.text("name"), row.text("kind"), row.number("price", 1),
                row.flag("active"), row.number("revision"), row.number("sales"), (row["description"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                    .filterNot { it.isISOControl() && it !in "\n\r\t" }.take(2000),
                if ("category" !in row || row["category"] == JsonNull) null else row.id("category"))
        }
    }
}

fun NativeApi.updateCatalogItem(access: AdminAccess, item: CatalogItem, name: String, price: Long,
                                active: Boolean): CatalogItem =
    writeCatalogItem(access,item,name,price,active,item.category)

internal fun NativeApi.writeCatalogItem(access: AdminAccess, item: CatalogItem, name: String, price: Long,
                                        active: Boolean, category: String?,
                                        copy: AdminDrill.EditCopy? = null): CatalogItem {
    require(AdminSection.PRODUCTS.permitted(access) && access.can("commerce.write") && objectId.matches(item.id))
    val label = name.trim()
    require(label.length in 1..160 && label.none(Char::isISOControl) && price in 1..VND_LIMIT)
    require(category == null || objectId.matches(category))
    require(copy != null || label != item.name || price != item.price || active != item.active || category != item.category)
    val path = AdminSection.PRODUCTS.path + "/" + item.id
    val current = request(path)
    if (CatalogItem.from(current) != item) throw ShopChanged()
    // Whitelist the API's required fields. Do not keep delivery text in screen state.
    val body = buildJsonObject {
        put("name", label); put("price", price); put("active", active); put("revision", item.revision)
        if (category != item.category) put("category", category?.let { JsonPrimitive(it) } ?: JsonNull)
        put("sku", item.sku); put("kind", item.kind)
        put("description",if (copy != null && !copy.delivery) copy.value.trim() else current.text("description"))
        put("delivery",if (copy != null && copy.delivery) copy.value.trim() else current.text("delivery"))
        put("addon",current.text("addon"))
        put("days", current.number("days", 0, 3650)); put("requirePurchase", current.flag("requirePurchase"))
    }
    val updated = request(path, body, method = "PUT")
    if (copy != null && (updated.text("description") != body.text("description") ||
            updated.text("delivery") != body.text("delivery"))) throw ProtocolFailure()
    val saved = CatalogItem.from(updated)
    if (saved.id != item.id || saved.sku != item.sku || saved.kind != item.kind || saved.revision <= item.revision ||
        saved.name != label || saved.price != price || saved.active != active || saved.category != category) throw ProtocolFailure()
    return saved
}
