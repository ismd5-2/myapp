package com.ismd5.notifyvn

internal data class FeedPosition(val at: Long, val id: String) : Comparable<FeedPosition> {
    init {
        require(at > 0 && id.matches(Regex("[a-f0-9]{24}")))
    }

    override fun compareTo(other: FeedPosition) = compareValuesBy(this, other, { it.at }, { it.id })
    override fun toString() = "$at:$id"

    companion object {
        fun parse(raw: String): FeedPosition {
            require(raw.matches(Regex("[1-9][0-9]{0,14}:[a-f0-9]{24}")))
            return FeedPosition(raw.substringBefore(':').toLong(), raw.substringAfter(':'))
        }
    }
}

internal data class FeedPage(
    val now: Long, val items: List<QuangItNotice>, val cursor: FeedPosition?,
    val more: Boolean, val requested: String
) {
    fun validate() {
        if (cursor == null) {
            require(!more)
            return // Previous server version.
        }
        var previous = if (requested == "init" || requested == "recent") null else FeedPosition.parse(requested)
        require(cursor.at <= now && (previous == null || cursor >= previous))
        require(!more || (previous != null && cursor > previous))
        for (item in items) {
            val pos = item.position
            require(pos.at <= now && item.title.length <= 90 && item.message.length <= 350)
            if (item.test) continue
            require(requested != "init" && pos <= cursor && (previous == null || pos > previous))
            previous = pos
        }
    }

    fun shouldDeliver(item: QuangItNotice, saved: FeedPosition?, start: Long,
                      seen: Set<String>, lastTest: String?): Boolean {
        if (item.test) return item.id != lastTest && item.fresh(start, now, seen)
        if (cursor == null && !item.fresh(start, now, seen)) return false
        if (item.id in seen || (saved != null && item.position <= saved)) return false
        if (requested == "recent") return item.fresh(start, now, seen)
        return true
    }

    fun finish(saved: FeedPosition?): FeedPosition? {
        // Two simultaneous first requests must not move an established baseline.
        if (cursor == null || (saved != null && (requested == "init" || cursor <= saved))) return saved
        return cursor
    }
}
