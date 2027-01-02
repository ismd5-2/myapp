package com.ismd5.core

import kotlinx.serialization.json.*

internal val productKinds = setOf("digital", "service", "addon")
internal const val VND_LIMIT = 1_000_000_000_000L
internal fun JsonObject.number(key: String, min: Long = 0L, max: Long = VND_LIMIT) =
    amount(key)?.takeIf { it in min..max } ?: throw ProtocolFailure()

internal fun JsonObject.checkOwner(owner: String) {
    if (id("userId") != owner) throw HttpFailure(401)
    if (text("currency") != "VND") throw ProtocolFailure()
}

data class ShopProduct(val id: String, val sku: String, val name: String, val description: String,
                       val kind: String, val price: Long, val days: Int) {
    val limit get() = if (kind == "digital") 99 else 1
    companion object {
        internal fun from(item: JsonObject): ShopProduct {
            if (item.text("currency") != "VND" || item.text("kind") !in productKinds || !item.flag("active"))
                throw ProtocolFailure()
            return ShopProduct(item.id(), item.text("sku"), item.text("name"), item.display("description", 2000),
                item.text("kind"), item.number("price", 1), item.number("days", 0, 3650).toInt())
        }
    }
}

data class Line(val id: String, val name: String, val kind: String, val quantity: Int,
                val price: Long, val subtotal: Long, val available: Boolean, val delivery: String = "",
                val expires: String = "") {
    companion object {
        internal fun read(entry: JsonObject, orderStatus: String? = null): Line {
            val ok = orderStatus != null || entry.flag("available")
            val kind = entry.display("kind")
            val quantity = entry.number("quantity", 1, 99).toInt()
            val price = entry.number("price", if (ok) 1 else 0)
            val subtotal = entry.number("subtotal", 0, VND_LIMIT * 99)
            if (price * quantity != subtotal || ok && (kind !in productKinds || kind != "digital" && quantity != 1))
                throw ProtocolFailure()
            return Line(entry.id("productId"), entry.text("name"), kind, quantity, price, subtotal, ok,
                if (orderStatus == "fulfilled") entry["delivery"]?.let {
                    if (it == JsonNull) "" else entry.text("delivery").take(10000)
                }.orEmpty() else "", entry.display("expiresAt"))
        }
    }
    override fun toString() = "Line(id=$id, quantity=$quantity)"
}

private fun JsonObject.checkedLines(orderStatus: String? = null, currency: String = "VND"): List<Line> {
    val lines = items().map { Line.read(it, orderStatus) }
    if (text("currency") != currency || lines.size > 20 || lines.distinctBy { it.id }.size != lines.size ||
        lines.sumOf { it.subtotal } != number("total", 0, VND_LIMIT * 1980)) throw ProtocolFailure()
    return lines
}

@ConsistentCopyVisibility
data class Cart internal constructor(val owner: String, val revision: Long, val lines: List<Line>, val total: Long,
                                     val available: Boolean, internal val quote: String) {
    val quantity get() = lines.sumOf { it.quantity }
    companion object {
        fun from(data: JsonObject, owner: String): Cart {
            data.checkOwner(owner)
            val lines = data.checkedLines()
            val hash = data.text("quoteHash")
            val total = lines.sumOf { it.subtotal }
            val available = data.flag("available")
            if (!Regex("[a-f0-9]{64}").matches(hash) ||
                available && (lines.isEmpty() || total !in 1..VND_LIMIT || data.flag("limitsExceeded") || lines.any { !it.available }))
                throw ProtocolFailure()
            return Cart(owner, data.number("revision"), lines, total, available, hash)
        }
    }
    internal fun edit(id: String, quantity: Int, product: ShopProduct? = null): JsonObject {
        val old = lines.singleOrNull { it.id == id }
        require(objectId.matches(id) && (old != null || product?.id == id))
        val digital = (old?.kind ?: product?.kind) == "digital"
        require(quantity in 0..(if (digital) 99 else 1))
        require(quantity == 0 && old != null || quantity > 0 && old?.available != false)
        val next = lines.associate { it.id to it.quantity }.toMutableMap()
        if (quantity == 0) next.remove(id) else next[id] = quantity
        require(next.size <= 20)
        return buildJsonObject {
            put("revision", revision)
            putJsonArray("items") {
                next.forEach { (productId, count) ->
                    add(buildJsonObject { put("productId", productId); put("quantity", count) })
                }
            }
        }
    }
}

data class ShopOrder(val id: String, val reference: String, val status: String, val createdAt: String,
                     val total: Long, val lines: List<Line>, val reason: String, val currency: String = "VND") {
    companion object {
        internal fun from(data: JsonObject): ShopOrder {
            val status = data.text("status")
            if (status !in setOf("fulfilled", "refunded")) throw ProtocolFailure()
            val currency = data.orderCurrency()
            val lines = data.checkedLines(status, currency)
            if (lines.isEmpty()) throw ProtocolFailure()
            return ShopOrder(data.id(), data.text("reference"), status, data.text("createdAt"),
                data.number("total", 1), lines, data.display("refundReason", 500), currency)
        }
    }
}

fun NativeApi.cart(owner: String) = Cart.from(request("/api/shop/cart"), owner)
fun NativeApi.editCart(cart: Cart, id: String, quantity: Int, product: ShopProduct? = null): Cart {
    val next = Cart.from(request("/api/shop/cart", cart.edit(id, quantity, product), method = "PUT"), cart.owner)
    if (next.revision <= cart.revision) throw ProtocolFailure()
    return next
}

fun NativeApi.clearCart(cart: Cart): Cart {
    require(cart.lines.isNotEmpty())
    val body = buildJsonObject { put("revision", cart.revision); putJsonArray("items") {} }
    val next = Cart.from(request("/api/shop/cart", body, method = "PUT"), cart.owner)
    if (next.revision <= cart.revision || next.lines.isNotEmpty()) throw ProtocolFailure()
    return next
}

fun NativeApi.checkout(cart: Cart): ShopOrder {
    require(cart.available && cart.total in 1..VND_LIMIT)
    val data = request("/api/shop/checkout", buildJsonObject {
        put("revision", cart.revision)
        put("quoteHash", cart.quote)
        // The server quote already binds owner, revision, prices and quantities.
        // The same confirmed quote always uses the same request key, even after process death.
        put("idempotencyKey", cart.quote)
    })
    val order = ShopOrder.from(data.obj("order"))
    if (order.currency != "VND" || order.total != cart.total || order.lines.map { Triple(it.id, it.quantity, it.price) } !=
        cart.lines.map { Triple(it.id, it.quantity, it.price) }) throw ProtocolFailure()
    return order
}

fun NativeApi.order(id: String): ShopOrder {
    require(objectId.matches(id))
    return ShopOrder.from(request("/api/shop/orders/$id")).also { if (it.id != id) throw ProtocolFailure() }
}

data class ReauthMethods(val recent: Boolean, val password: Boolean, val otp: Boolean, val passkey: Boolean)
fun NativeApi.reauthMethods(): ReauthMethods {
    val data = request("/api/auth/reauth-status")
    return ReauthMethods(data.flag("recent"), data.flag("passwordAvailable"), data.flag("twoFactorRequired"), data.flag("passkey"))
}
fun NativeApi.verifyPurchase(challenge: NativePasskeyChallenge, assertion: String) {
    require(assertion.length in 1..131072)
    val response = Json.parseToJsonElement(assertion) as? JsonObject ?: throw ProtocolFailure()
    val result = request("/api/auth/reauthenticate", buildJsonObject {
        put("method", "passkey")
        put("challengeId", challenge.id)
        put("response", response)
    }, nativePasskey = true)
    if (!result.flag("recent")) throw ProtocolFailure()
}
