package com.ismd5.agent

import android.content.Context
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35])
class AgentPostmanRecorderTest {
    @Test fun recorderNeverStartsWhenAdminOrLocalAutomationHoldsTheDevice() {
        AutomationGate.reset()
        try {
            assertTrue(AutomationGate.adminBegin())
            assertFalse(LocalActionRecorder.start(RuntimeEnvironment.getApplication()))
            AutomationGate.adminEnd()
            assertTrue(AutomationGate.localAcquire())
            assertFalse(LocalActionRecorder.start(RuntimeEnvironment.getApplication()))
        } finally {
            LocalActionRecorder.cancel()
            AutomationGate.reset()
        }
    }
    @Test fun roundTripPostmanV21CollectionWithBearerAndJsonBody() {
        val requests=JSONArray().put(JSONObject().put("name","Create order")
            .put("method","POST").put("url","https://example.com/orders")
            .put("auth","bearer").put("credential","{{token}}")
            .put("headers",JSONObject().put("X-Demo","yes"))
            .put("bodyMode","json").put("body", """{"total":10}"""))
        val exported=PostmanCollectionCompat.export(requests)
        val imported=PostmanCollectionCompat.import(exported)
        assertEquals(1,imported.length())
        val request=imported.getJSONObject(0)
        assertEquals("POST",request.getString("method"))
        assertEquals("bearer",request.getString("auth"))
        assertEquals("{{token}}",request.getString("credential"))
        assertEquals("json",request.getString("bodyMode"))
        assertEquals("yes",request.getJSONObject("headers").getString("X-Demo"))
    }
    @Test fun queryParamsApiKeyAndUrlEncodedFormSentCorrectly() {
        val server=MockWebServer().apply {
            enqueue(MockResponse().setResponseCode(202).setBody("""{"data":{"id":"order-25","ok":true}}"""))
            start()
        }
        try {
            val request=JSONObject().put("name","Order").put("method","POST")
                .put("url",server.url("/orders").toString())
                .put("query",JSONObject().put("lang","vi"))
                .put("auth","apikey").put("apiKeyName","api_key")
                .put("apiKeyLocation","query").put("credential","{{token}}")
                .put("bodyMode","form")
                .put("formFields",JSONObject().put("name","Cà phê"))
                .put("expectedStatus",202)
                .put("assertPath","$.data.id").put("assertEquals","order-25")
                .put("extractPath","$.data.id").put("extractVar","last_order")
            val variables=JSONObject().put("token","testtoken")
            val response=LocalApiClient.execute(request,variables)
            assertTrue(LocalApiAssertions.evaluate(request,response,variables).getBoolean("passed"))
            assertEquals("order-25",variables.getString("last_order"))
            val recorded=server.takeRequest(3,TimeUnit.SECONDS)!!
            assertTrue(recorded.path!!.contains("lang=vi"))
            assertTrue(recorded.path!!.contains("api_key=testtoken"))
            assertEquals("Cà phê",java.net.URLDecoder.decode(
                recorded.body.readUtf8().substringAfter("name="),"UTF-8"))
        } finally {server.shutdown()}
    }
    @Test fun rejectsHeaderInjectionAndUnsupportedUrl() {
        assertThrows(IllegalArgumentException::class.java) {
            LocalApiClient.validate(JSONObject().put("method","POST")
                .put("url","https://example.com")
                .put("headers",JSONObject().put("Injected","ok\r\nX-Attack: yes")))
        }
        assertThrows(IllegalArgumentException::class.java) {
            LocalApiClient.execute(JSONObject().put("method","GET").put("url","file:///etc/passwd"))
        }
    }
}
