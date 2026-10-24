package com.ismd5.notifyvn

/** Keep filtering independent of Android services so both modes can be unit-tested. */
object NotificationScope {
    fun allows(all: Boolean, selected: Set<String>, source: String, self: String,
               excluded: Set<String> = emptySet()): Boolean =
        source.isNotBlank() && source != self && source !in excluded &&
            (all || source in selected)
}
