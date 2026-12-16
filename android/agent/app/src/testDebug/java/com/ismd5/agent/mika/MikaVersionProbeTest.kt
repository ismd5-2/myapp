package com.ismd5.agent.mika

import com.ismd5.agent.BuildConfig
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class MikaVersionProbeTest {
    @Test fun readsOnlyThisInstallation() {
        val app = RuntimeEnvironment.getApplication()
        assertTrue(MikaVersionProbe.read(app, BuildConfig.VERSION_NAME).matches)
        assertFalse(MikaVersionProbe.read(app, "99.99.99").matches)
    }

    @Test fun handlesPreReleaseAndBuildMetadata() {
        assertTrue(MikaVersionProbe.verify("v1.2.3+5", "1.2.3").matches)
        assertFalse(MikaVersionProbe.verify("1.2.3-beta", "1.2.3").matches)
        assertThrows(IllegalArgumentException::class.java) {
            MikaVersionProbe.verify("unexpected", "0.0")
        }
    }
}
