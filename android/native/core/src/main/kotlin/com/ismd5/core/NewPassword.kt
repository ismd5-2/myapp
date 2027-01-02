package com.ismd5.core

// Visible format rules shared with services/passwordPolicy.js. The server also checks common and personal values.
private val groups = listOf(Regex("""\p{Ll}"""), Regex("""\p{Lu}"""), Regex("""\p{N}"""), Regex("""[^\p{L}\p{N}]"""))
class NewPassword(value: String) {
    val longEnough = value.codePointCount(0, value.length) >= 10
    val bytes = value.toByteArray(Charsets.UTF_8).size
    val present = groups.map { it.containsMatchIn(value) }
    val valid = longEnough && bytes <= 72 && present.count { it } >= 2
}
