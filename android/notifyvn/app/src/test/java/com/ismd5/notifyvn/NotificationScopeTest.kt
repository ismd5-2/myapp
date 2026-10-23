package com.ismd5.notifyvn

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationScopeTest {
    private val selected = setOf("com.zing.zalo", "com.facebook.orca")
    private val self = "com.ismd5.notifyvn"

    @Test fun allModeReadsOtherApps() {
        assertTrue(NotificationScope.allows(true, selected, "com.openai.chatgpt", self))
        assertTrue(NotificationScope.allows(true, emptySet(), "com.zing.zalo", self))
    }
    @Test fun selectedModeOnlyReadsEnabledApps() {
        assertTrue(NotificationScope.allows(false, selected, "com.zing.zalo", self))
        assertFalse(NotificationScope.allows(false, selected, "com.openai.chatgpt", self))
    }
    @Test fun blacklistOverridesBothModes() {
        val excluded = setOf("com.facebook.orca")
        assertFalse(NotificationScope.allows(true,selected,"com.facebook.orca",self,excluded))
        assertTrue(NotificationScope.allows(true,selected,"com.zing.zalo",self,excluded))
        assertTrue(NotificationScope.allows(false,selected,"com.zing.zalo",self,excluded))
        assertFalse(NotificationScope.allows(false,selected,"com.facebook.orca",self,excluded))
    }
    @Test fun doNotReadOwnOrBlankNotificationInEitherMode() {
        assertFalse(NotificationScope.allows(true, selected, self, self))
        assertFalse(NotificationScope.allows(false, selected, self, self))
        assertFalse(NotificationScope.allows(true, selected, "", self))
    }
}
