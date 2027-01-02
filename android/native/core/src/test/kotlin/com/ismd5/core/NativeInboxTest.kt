package com.ismd5.core

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class NativeInboxTest {
    private val row = """{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","category":"security","title":"Sign-in alert","message":"Review your account activity","read":false,"createdAt":"2026-11-13T00:00:00.000Z"}"""
    private fun parse(rows: String = "[$row]", cursor: String = "null", unread: Int = 1) =
        NativeInbox.from(Json.parseToJsonElement("""{"items":$rows,"unread":$unread,"nextCursor":$cursor}""") as JsonObject)
    private fun rejects(block: () -> Unit) {
        try { block(); fail("Expected protocol rejection") } catch (_: ProtocolFailure) {}
    }
    @Test fun onlyTypedImportantNoticesAndOpaqueCursorAreAccepted() {
        val page = parse(cursor = "\"bbbbbbbbbbbbbbbbbbbbbbbb\"")
        assertEquals("security", page.items.single().category)
        assertFalse(page.items.single().read)
        assertEquals("bbbbbbbbbbbbbbbbbbbbbbbb", page.nextCursor)
        assertEquals(1, page.unread)
    }
    @Test fun wrongCategoryDuplicateIdsAndUnsafeCursorAreRejected() {
        rejects { parse("[" + row.replace("security", "messages") + "]") }
        rejects { parse("[$row,$row]") }
        rejects { parse(cursor = "\"../../private\"") }
        rejects { parse(unread = -1) }
        rejects { parse("[" + row.replace("aaaaaaaaaaaaaaaaaaaaaaaa", "not-an-id") + "]") }
    }
    @Test fun baselineReadItemsAndOlderPagesNeverRepeatAnAlert() {
        val first = parse()
        val initial = first.after(null)
        assertFalse(initial.alert)
        assertEquals("a".repeat(24), initial.latest)
        val newer = parse("[" + row.replace(initial.latest, "c".repeat(24)) + ",$row]")
        val change = newer.after(initial.latest)
        assertTrue(change.alert)
        assertFalse(newer.after(change.latest).alert)
        assertEquals(change.latest, first.after(change.latest).latest)
        assertFalse(parse("[" + row.replace("false", "true") + "]").after("").alert)
        assertFalse(first.copy(unread = 0).after("").alert)
        assertTrue(first.after(parse("[]", unread = 0).after(null).latest).alert)
    }
    @Test fun displayTextIsBoundedWithoutInterpretingMarkup() {
        val value = "<script>example</script>" + "x".repeat(3000)
        val source = Json.parseToJsonElement(row) as JsonObject
        val changed = JsonObject(source + ("message" to JsonPrimitive(value)))
        val page = parse("[$changed]")
        assertEquals(2000, page.items.single().message.length)
        assertTrue(page.items.single().message.startsWith("<script>"))
    }
}
