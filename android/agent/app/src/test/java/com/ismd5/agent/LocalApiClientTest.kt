package com.ismd5.agent

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35])
class LocalApiClientTest {
    @Test fun sendsVariableBearingJsonAndBearerTokenWithoutAdmin() {
        val server=MockWebServer()
        server.enqueue(MockResponse().setResponseCode(201)
            .setHeader("Content-Type","application/json")
            .setBody("""{"result":"Đã nhận"}"""))
        server.start()
        try {
            val req=JSONObject().put("method","POST")
                .put("url",server.url("/v1/").toString() + "{{item}}")
                .put("headers",JSONObject().put("X-Demo","Viet Nam"))
                .put("body","""{"product":"{{item}}"}""")
                .put("auth","bearer").put("credential","{{token}}")
            val vars=JSONObject().put("item","nuoc_mia").put("token","example-token")
            val response=LocalApiClient.execute(req,vars)
            assertEquals(201,response.getInt("status"))
            assertTrue(response.getString("body").contains("Đã nhận"))
            val recorded=server.takeRequest(3,TimeUnit.SECONDS)!!
            assertEquals("/v1/nuoc_mia",recorded.path)
            assertEquals("POST",recorded.method)
            assertEquals("Bearer example-token",recorded.getHeader("Authorization"))
            assertTrue(recorded.body.readUtf8().contains("nuoc_mia"))
        } finally {server.shutdown()}
    }
}
