package com.ismd5.notifyvn

import org.junit.Assert.*
import org.junit.Test

class FeedPageTest {
    private fun notice(i: Int) = QuangItNotice(i.toString(16).padStart(24, '0'), 1000L, "Tin", "Nội dung")
    private val start = notice(0).position.toString()
    private val now = 4000000L

    @Test fun oldBacklogAndStaleFcmPage() {
        val page = FeedPage(now, (1..20).map { notice(it) }, notice(20).position, true, start)
        page.validate()
        assertTrue(page.shouldDeliver(notice(1), null, 1, emptySet(), null))
        val partial = notice(7).position
        val pending = page.items.filter { page.shouldDeliver(it, partial, 1, emptySet(), null) }
        assertEquals((8..20).map { notice(it) }, pending)
        val newer = notice(245).position
        assertFalse(page.shouldDeliver(notice(1), newer, 1, emptySet(), null))
        assertEquals(newer, page.finish(newer))
        assertEquals(page.cursor, page.finish(partial))
    }

    @Test fun sameMillisecondAndIndependentTestSignal() {
        val test = notice(500).copy(at = now, test = true)
        val page = FeedPage(now, listOf(notice(2), test), notice(2).position, false, start)
        page.validate()
        assertTrue(page.shouldDeliver(notice(2), notice(1).position, 1, emptySet(), null))
        assertFalse(page.shouldDeliver(notice(2), null, 1, setOf(notice(2).id), null))
        assertTrue(page.shouldDeliver(test, page.cursor, 1, emptySet(), null))
        assertFalse(page.shouldDeliver(test, page.cursor, 1, emptySet(), test.id))
        assertEquals(notice(2).position, page.finish(null))
    }

    @Test fun rejectInvalidOrNonAdvancingPages() {
        val page = FeedPage(now, listOf(notice(2), notice(1)), notice(2).position, true, start)
        assertThrows(IllegalArgumentException::class.java) { page.validate() }
        assertThrows(IllegalArgumentException::class.java) {
            page.copy(items = emptyList(), cursor = notice(0).position).validate()
        }
        assertThrows(IllegalArgumentException::class.java) { FeedPosition.parse("bad") }
        val filtered = page.copy(items = emptyList())
        filtered.validate()
        assertEquals(page.cursor, filtered.finish(null))
    }

    @Test fun legacyWindowAndConcurrentBootstrap() {
        val legacy = FeedPage(now, listOf(notice(1)), null, false, "recent")
        assertFalse(legacy.shouldDeliver(notice(1), null, 1, emptySet(), null))
        val init = FeedPage(now, emptyList(), notice(5).position, false, "init")
        init.validate()
        assertEquals(notice(1).position, init.finish(notice(1).position))
    }
}
