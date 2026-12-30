package com.ismd5.core

import kotlinx.serialization.json.*
import okio.ByteString.Companion.decodeBase64
import okio.ByteString.Companion.encodeUtf8
import java.io.ByteArrayOutputStream
import java.text.SimpleDateFormat
import java.util.*

enum class ToolAction {
    FORMAT, MINIFY, SORT, ENCODE, DECODE, UPPER, LOWER, TRIM, UNIQUE, UUID, NANOID, TO_DATE, TO_UNIX, QR
}

enum class LocalTool(val addon: String, vararg val actions: ToolAction) {
    JSON("json-tools", ToolAction.FORMAT, ToolAction.MINIFY, ToolAction.SORT),
    BASE64("base64-tools", ToolAction.ENCODE, ToolAction.DECODE),
    URL("url-codec", ToolAction.ENCODE, ToolAction.DECODE),
    TEXT("text-tools", ToolAction.UPPER, ToolAction.LOWER, ToolAction.TRIM, ToolAction.UNIQUE, ToolAction.SORT),
    IDS("uuid-generator", ToolAction.UUID, ToolAction.NANOID),
    DATES("timestamp-converter", ToolAction.TO_DATE, ToolAction.TO_UNIX),
    CODE("qr-studio", ToolAction.QR);

    companion object {
        const val MAX_INPUT = 32_768
        fun forId(id: String) = entries.firstOrNull { it.addon == id }
    }

    fun transform(input: String, action: ToolAction): String {
        require(action in actions && input.length <= MAX_INPUT)
        val result = when (this) {
            JSON -> formatJson(input, action)
            TEXT -> when (action) {
                ToolAction.UPPER -> input.uppercase(Locale.ROOT)
                ToolAction.LOWER -> input.lowercase(Locale.ROOT)
                ToolAction.TRIM -> input.lines().joinToString("\n") { it.trim() }
                ToolAction.UNIQUE -> input.lines().distinct().joinToString("\n")
                else -> input.lines().sorted().joinToString("\n")
            }
            BASE64 -> if (action == ToolAction.ENCODE) input.encodeUtf8().base64()
                else requireNotNull(input.trim().decodeBase64()).toByteArray().decodeToString(throwOnInvalidSequence = true)
            URL -> component(input, action == ToolAction.ENCODE)
            IDS -> {
                val count = input.trim().toIntOrNull() ?: throw IllegalArgumentException()
                require(count in 1..100)
                val alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-"
                val random = java.security.SecureRandom()
                List(count) {
                    if (action == ToolAction.UUID) UUID.randomUUID().toString()
                    else buildString { repeat(21) { append(alphabet[random.nextInt(alphabet.length)]) } }
                }.joinToString("\n")
            }
            DATES -> date(input.trim(), action)
            CODE -> input.also { require(it.isNotBlank() && it.toByteArray().size <= 1800) }
        }
        if (result.length > MAX_INPUT * 3) throw ToolLimit()
        return result
    }
}

class ToolLimit : IllegalArgumentException()

private fun date(input: String, action: ToolAction): String {
    val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US).apply {
        isLenient = false
        timeZone = TimeZone.getTimeZone("UTC")
    }
    if (action == ToolAction.TO_DATE) {
        require(Regex("-?(?:[0-9]{1,10}|[0-9]{13})").matches(input))
        val ms = if (input.removePrefix("-").length == 13) input.toLong() else input.toLong() * 1000L
        return iso.format(Date(ms))
    }
    require(Regex("""\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})""").matches(input))
    val normalized = if ('.' in input) input else input.take(19) + ".000" + input.drop(19)
    return requireNotNull(iso.parse(normalized)).time.toString()
}

// URL components use UTF-8. A literal plus stays a plus, unlike form encoding.
private fun component(input: String, encode: Boolean): String {
    val bytes = input.toByteArray()
    val hex = "0123456789ABCDEF"
    if (encode) return buildString {
        for (byte in bytes) {
            val n = byte.toInt() and 255
            val c = n.toChar()
            if (c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9' || c in "-_.!~*'()") append(c)
            else append('%').append(hex[n shr 4]).append(hex[n and 15])
        }
    }
    val out = ByteArrayOutputStream()
    var i = 0
    while (i < bytes.size) {
        val n = bytes[i++].toInt() and 255
        if (n == 37) {
            require(i + 2 <= bytes.size)
            fun nibble() = bytes[i++].toInt().toChar().digitToInt(16)
            out.write(nibble() * 16 + nibble())
        } else out.write(n)
    }
    return out.toByteArray().decodeToString(throwOnInvalidSequence = true)
}

private val numberToken = Regex("""-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?""")
private val prettyJson = Json { prettyPrint = true }

private fun formatJson(input: String, action: ToolAction): String {
    var quoted = false
    var escaped = false
    var level = 0
    for (c in input) {
        if (escaped) escaped = false
        else if (quoted && c == '\\') escaped = true
        else if (c == '"') quoted = !quoted
        else if (quoted) require(c >= ' ')
        else if (c == '[' || c == '{') {
            if (++level > 48) throw ToolLimit()
        } else if (c == ']' || c == '}') require(--level >= 0)
    }
    require(!quoted && level == 0)
    fun checked(item: JsonElement): JsonElement = when (item) {
        is JsonArray -> JsonArray(item.map(::checked))
        is JsonObject -> {
            val children = item.mapValues { checked(it.value) }
            JsonObject(if (action == ToolAction.SORT) children.toSortedMap() else children)
        }
        is JsonPrimitive -> item.also {
            require(it.isString || it == JsonNull || it.content == "true" || it.content == "false" || numberToken.matches(it.content))
        }
    }
    val data = checked(Json.parseToJsonElement(input))
    return if (action == ToolAction.MINIFY) data.toString()
    else prettyJson.encodeToString(JsonElement.serializer(), data)
}
