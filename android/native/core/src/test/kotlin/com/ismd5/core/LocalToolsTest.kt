package com.ismd5.core

import org.junit.Assert.*
import org.junit.Test

class LocalToolsTest {
    @Test fun acceptsOnlyKnownAddonsAndCommands() {
        assertEquals(7, LocalTool.entries.map { it.addon }.toSet().size)
        assertEquals(LocalTool.CODE, LocalTool.forId("qr-studio"))
        assertNull(LocalTool.forId("qr-studio/../../"))
        assertThrows(IllegalArgumentException::class.java) { LocalTool.JSON.transform("test", ToolAction.ENCODE) }
        assertThrows(IllegalArgumentException::class.java) { LocalTool.CODE.transform("ê".repeat(901), ToolAction.QR) }
        assertThrows(IllegalArgumentException::class.java) {
            LocalTool.TEXT.transform("a".repeat(LocalTool.MAX_INPUT + 1), ToolAction.UPPER)
        }
    }

    @Test fun preservesUnicodeAndLiteralPlusSigns() {
        val text = "Tin nhắn 🔔 + % /"
        for (tool in listOf(LocalTool.BASE64, LocalTool.URL)) {
            val encoded = tool.transform(text, ToolAction.ENCODE)
            assertEquals(text, tool.transform(encoded, ToolAction.DECODE))
        }
        assertEquals("%2B%20%3A%2F", LocalTool.URL.transform("+ :/", ToolAction.ENCODE))
        assertEquals("++", LocalTool.URL.transform("+%2b", ToolAction.DECODE))
        for (bad in listOf("%", "%fa", "%A0", "%GG", "%0"))
            assertThrows(Exception::class.java) { LocalTool.URL.transform(bad, ToolAction.DECODE) }
        assertThrows(java.nio.charset.CharacterCodingException::class.java) {
            LocalTool.BASE64.transform("/w==", ToolAction.DECODE)
        }
    }

    @Test fun sortsNestedJsonKeysButPreservesArrayOrderAndNumbers() {
        val input = """{ "z":[2,1,{"b":true,"a":null}], "a":"[{" }"""
        val sorted = LocalTool.JSON.transform(input, ToolAction.SORT)
        assertEquals("""{"a":"[{","z":[2,1,{"a":null,"b":true}]}""",
            LocalTool.JSON.transform(sorted, ToolAction.MINIFY))
        for (bad in listOf("true false", "{a:2}", "NaN", "[01]", "TRUE", """{"a":}""", "[false,]"))
            assertThrows(IllegalArgumentException::class.java) { LocalTool.JSON.transform(bad, ToolAction.FORMAT) }
        assertThrows(ToolLimit::class.java) { LocalTool.JSON.transform("[".repeat(49) + "]".repeat(49), ToolAction.FORMAT) }
    }

    @Test fun timesUseStrictIsoWithExplicitZone() {
        val iso = LocalTool.DATES.transform("1700000000", ToolAction.TO_DATE)
        assertEquals("2023-11-14T22:13:20.000Z", iso)
        assertEquals("1700000000000", LocalTool.DATES.transform(iso, ToolAction.TO_UNIX))
        assertEquals("0", LocalTool.DATES.transform("1970-01-01T07:00:00+07:00", ToolAction.TO_UNIX))
        assertThrows(java.text.ParseException::class.java) {
            LocalTool.DATES.transform("2026-02-30T00:00:00Z", ToolAction.TO_UNIX)
        }
    }

    @Test fun textOperationsAndIdCountsAreBounded() {
        assertEquals("a\nb", LocalTool.TEXT.transform("a\r\nb\na", ToolAction.UNIQUE))
        assertEquals("ĐIỆN THOẠI", LocalTool.TEXT.transform("điện thoại", ToolAction.UPPER))
        val ids = LocalTool.IDS.transform("100", ToolAction.NANOID).lines()
        assertEquals(100, ids.distinct().size)
        assertTrue(ids.all { Regex("[a-zA-Z0-9_-]{21}").matches(it) })
        assertEquals(4, java.util.UUID.fromString(LocalTool.IDS.transform("1", ToolAction.UUID)).version())
        assertThrows(IllegalArgumentException::class.java) { LocalTool.IDS.transform("101", ToolAction.UUID) }
    }
}
