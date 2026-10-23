package com.ismd5.agent

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35])
class LocalToolsTest {
    @Test fun scriptAllowsFiniteAndContinuousRunsButRejectsUnsafeOperations() {
        val normal=JSONObject("""{"name":"Order flow","repeat":2,"steps":[
            {"type":"wait","ms":150},{"type":"tapText","value":"Đặt món"},
            {"type":"ocrContains","value":"Thành công"},{"type":"back"}]}""")
        assertEquals(4, LocalAutomation.validate(normal).getJSONArray("steps").length())
        normal.put("repeat","forever")
        assertEquals("forever",LocalAutomation.validate(normal).getString("repeat"))
        assertThrows(IllegalArgumentException::class.java) {
            LocalAutomation.validate(JSONObject("""{"name":"Bad","steps":[{"type":"shell","command":"su"}]}"""))
        }
        assertThrows(IllegalArgumentException::class.java) {
            LocalAutomation.validate(JSONObject("""{"name":"Bad","steps":[{"type":"tap","x":-1,"y":4}]}"""))
        }
    }
    @Test fun sharedAutomationGateNeverRunsAdminAndLocalScriptsTogether() {
        AutomationGate.reset()
        try {
            assertTrue(AutomationGate.localAcquire())
            assertFalse(AutomationGate.adminBegin())
            assertFalse(AutomationGate.remoteEnter())
            assertFalse(AutomationGate.localAcquire())
            AutomationGate.localRelease()
            assertTrue(AutomationGate.adminBegin())
            assertFalse(AutomationGate.localAcquire())
            assertTrue(AutomationGate.remoteEnter())
            AutomationGate.adminEnd()
            assertFalse(AutomationGate.localAcquire())
            AutomationGate.remoteExit()
            assertTrue(AutomationGate.localAcquire())
        } finally {AutomationGate.reset()}
    }
    @Test fun postmanVariablesAndHeaderValidation() {
        val vars=JSONObject("""{"host":"api.example.com","token":"abc"}""")
        assertEquals("https://api.example.com/v1",LocalApiClient.substitute("https://{{host}}/v1",vars))
        assertThrows(IllegalArgumentException::class.java) {
            LocalApiClient.substitute("{{missing}}",vars)
        }
        val request=JSONObject().put("method","POST").put("url","https://api.example.com/data")
            .put("body","{}").put("headers",JSONObject().put("X-Request","ok"))
        assertSame(request,LocalApiClient.validate(request))
        assertThrows(IllegalArgumentException::class.java) {
            LocalApiClient.validate(JSONObject().put("method","POST").put("url","https://api.example.com")
                .put("headers",JSONObject().put("X-Bad","\r\nInjected: true")))
        }
    }
}
