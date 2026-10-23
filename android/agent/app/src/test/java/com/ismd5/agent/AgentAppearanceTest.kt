package com.ismd5.agent

import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34])
class AgentAppearanceTest {
    @Test fun themeOverrideAndAccentPersistWithoutChangingDeviceConfig() {
        val c=RuntimeEnvironment.getApplication()
        val before=AgentConfigStore(c).load()
        AgentAppearance.setMode(c,"dark")
        assertTrue(AgentAppearance.isDark(AgentAppearance.wrap(c)))
        AgentAppearance.setMode(c,"light")
        assertFalse(AgentAppearance.isDark(AgentAppearance.wrap(c)))
        assertTrue(AgentAppearance.setAccent(c,"#12AA99"))
        assertEquals("#12AA99",AgentAppearance.hex(c))
        assertFalse(AgentAppearance.setAccent(c,"broken"))
        assertEquals("#12AA99",AgentAppearance.hex(c))
        assertEquals(before,AgentConfigStore(c).load())
    }
}
