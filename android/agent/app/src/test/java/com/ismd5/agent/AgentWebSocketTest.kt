package com.ismd5.agent

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.ByteString
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[35],shadows=[NativeTabHostShadow::class,NativeTabSpecShadow::class])
class AgentWebSocketTest {
    private fun await(queue:LinkedBlockingQueue<LocalWebSocketClient.Event>,kind:String):LocalWebSocketClient.Event {
        val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5)
        while(System.nanoTime()<deadline) {
            val event=queue.poll(100,TimeUnit.MILLISECONDS)
            if(event?.kind==kind) return event
        }
        throw AssertionError("Missing event: "+kind)
    }
    private fun url(server:MockWebServer)=server.url("/socket").toString().replaceFirst("http","ws")
    @Test fun textAndBinaryRoundTripWithEnvironmentAndAuthorizationHeader() {
        val server=MockWebServer()
        server.enqueue(MockResponse().withWebSocketUpgrade(object:WebSocketListener() {
            override fun onMessage(ws:WebSocket,text:String) {ws.send("echo:"+text)}
            override fun onMessage(ws:WebSocket,bytes:ByteString) {ws.send(bytes)}
        }))
        server.start()
        val events=LinkedBlockingQueue<LocalWebSocketClient.Event>()
        val client=LocalWebSocketClient {events.add(it)}
        try {
            val request=LocalWebSocketClient.request("{{endpoint}}",JSONObject().put("Authorization","Bearer {{token}}"),
                JSONObject().put("endpoint",url(server)).put("token","fixture-token"))
            client.connect(request)
            assertEquals(101,await(events,"open").code)
            client.send("Xin chào")
            assertEquals("echo:Xin chào",await(events,"received").text)
            client.send("AAEC/w==",true)
            assertEquals("AAEC/w==",await(events,"received_binary").text)
            val handshake=server.takeRequest(2,TimeUnit.SECONDS)!!
            assertEquals("Bearer fixture-token",handshake.getHeader("Authorization"))
            assertEquals("/socket",handshake.path)
        } finally {client.disconnect();server.shutdown()}
    }
    @Test fun disconnectDuringConnectingCannotReopenOrReplayMessages() {
        val server=MockWebServer().apply {
            enqueue(MockResponse().setHeadersDelay(300,TimeUnit.MILLISECONDS).withWebSocketUpgrade(object:WebSocketListener() {}))
            enqueue(MockResponse().withWebSocketUpgrade(object:WebSocketListener() {
                override fun onOpen(ws:WebSocket,response:Response) {ws.send("new-session")}
            }))
            start()
        }
        val events=LinkedBlockingQueue<LocalWebSocketClient.Event>()
        val client=LocalWebSocketClient {events.add(it)}
        try {
            val request=LocalWebSocketClient.request(url(server),JSONObject(),JSONObject())
            client.connect(request)
            assertNotNull(server.takeRequest(2,TimeUnit.SECONDS))
            client.disconnect()
            assertEquals("closed",client.state())
            assertThrows(IllegalStateException::class.java) {client.send("must-not-send")}
            client.connect(request)
            await(events,"open")
            assertEquals("new-session",await(events,"received").text)
            assertEquals("open",client.state())
            assertEquals(2,server.requestCount)
        } finally {client.disconnect();server.shutdown()}
    }
    @Test fun handshakeFailureReportsStatusWithoutResponseBodyOrSecrets() {
        val server=MockWebServer().apply {
            enqueue(MockResponse().setResponseCode(401).setBody("private-token-in-error-body"))
            start()
        }
        val events=LinkedBlockingQueue<LocalWebSocketClient.Event>()
        val client=LocalWebSocketClient {events.add(it)}
        try {
            client.connect(LocalWebSocketClient.request(url(server),JSONObject(),JSONObject()))
            val error=await(events,"error")
            assertEquals(401,error.code)
            assertEquals("",error.text)
            assertEquals("error",client.state())
        } finally {client.disconnect();server.shutdown()}
    }
    @Test fun remoteCloseFinishesAndOversizedIncomingMessageDisconnects() {
        val server=MockWebServer().apply {
            enqueue(MockResponse().withWebSocketUpgrade(object:WebSocketListener() {
                override fun onOpen(ws:WebSocket,response:Response) {ws.close(1000,"done")}
            }))
            enqueue(MockResponse().withWebSocketUpgrade(object:WebSocketListener() {
                override fun onOpen(ws:WebSocket,response:Response) {ws.send("x".repeat(65537))}
            }))
            start()
        }
        val events=LinkedBlockingQueue<LocalWebSocketClient.Event>()
        val client=LocalWebSocketClient {events.add(it)}
        try {
            val request=LocalWebSocketClient.request(url(server),JSONObject(),JSONObject())
            client.connect(request)
            assertEquals(1000,await(events,"closed").code)
            assertEquals("closed",client.state())
            client.connect(request)
            await(events,"limit")
            assertEquals("closed",client.state())
        } finally {client.disconnect();server.shutdown()}
    }
    @Test fun validatesUrlTemplatesHeadersBinaryAndOutgoingSizeBeforeSending() {
        for(url in listOf("https://example.test","file:///tmp/a","ws://user:pass@example.test","wss://example.test/#fragment")) {
            assertThrows(IllegalArgumentException::class.java) {
                LocalWebSocketClient.request(url,JSONObject(),JSONObject())
            }
        }
        for(key in listOf("Host","Connection","Sec-WebSocket-Key","sec-websocket-extensions")) {
            assertThrows(IllegalArgumentException::class.java) {
                LocalWebSocketClient.request("wss://example.test/ws",JSONObject().put(key,"bad"),JSONObject())
            }
        }
        assertThrows(IllegalArgumentException::class.java) {
            LocalWebSocketClient.request("wss://example.test",JSONObject().put("Authorization","{{token}}"),
                JSONObject().put("token","bad\r\nInjected: yes"))
        }
        assertThrows(IllegalArgumentException::class.java) {
            LocalWebSocketClient.request("wss://{{missing}}",JSONObject(),JSONObject())
        }
        assertEquals("https",LocalWebSocketClient.request("wss://example.test/ws",JSONObject(),JSONObject()).url.scheme)
        assertThrows(IllegalArgumentException::class.java) {LocalWebSocketClient.decodeBinary("not base64!")}
        assertThrows(IllegalArgumentException::class.java) {LocalWebSocketClient.decodeBinary("A".repeat(87388))}
        val server=MockWebServer().apply {
            enqueue(MockResponse().withWebSocketUpgrade(object:WebSocketListener() {}));start()
        }
        val events=LinkedBlockingQueue<LocalWebSocketClient.Event>()
        val client=LocalWebSocketClient {events.add(it)}
        try {
            client.connect(LocalWebSocketClient.request(url(server),JSONObject(),JSONObject()))
            await(events,"open")
            assertThrows(IllegalArgumentException::class.java) {client.send("x".repeat(65537))}
            assertThrows(IllegalArgumentException::class.java) {client.send("A".repeat(87388),true)}
        } finally {client.disconnect();server.shutdown()}
    }
    @Test fun redirectsDoNotForwardCredentialsToAnotherHost() {
        val target=MockWebServer().apply {start()}
        val server=MockWebServer().apply {
            enqueue(MockResponse().setResponseCode(302).setHeader("Location",target.url("/unexpected")))
            start()
        }
        val events=LinkedBlockingQueue<LocalWebSocketClient.Event>()
        val client=LocalWebSocketClient {events.add(it)}
        try {
            client.connect(LocalWebSocketClient.request(url(server),
                JSONObject().put("Authorization","Bearer fixture"),JSONObject()))
            assertEquals(302,await(events,"error").code)
            assertNull(target.takeRequest(250,TimeUnit.MILLISECONDS))
        } finally {client.disconnect();server.shutdown();target.shutdown()}
    }
    @Test fun stoppingActivityCancelsOpenConnectionAndResumeDoesNotReconnect() {
        val server=MockWebServer().apply {
            enqueue(MockResponse().withWebSocketUpgrade(object:WebSocketListener() {}));start()
        }
        val controller=Robolectric.buildActivity(LocalWebSocketActivity::class.java).setup()
        try {
            val activity=controller.get()
            val client=org.robolectric.util.ReflectionHelpers.getField<LocalWebSocketClient>(activity,"session")
            client.connect(LocalWebSocketClient.request(url(server),JSONObject(),JSONObject()))
            val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5)
            while(client.state()!="open" && System.nanoTime()<deadline) Thread.sleep(10)
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
            assertEquals("open",client.state())
            val send=descendants(activity.findViewById(android.R.id.content)).filterIsInstance<Button>()
                .single {it.text==activity.getString(R.string.ws_send)}
            assertTrue(send.isEnabled)
            controller.pause().stop()
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
            assertEquals("closed",client.state())
            assertFalse(send.isEnabled)
            controller.restart().start().resume()
            assertEquals("closed",client.state())
            assertEquals(1,server.requestCount)
            controller.pause().stop()
        } finally {controller.destroy();server.shutdown()}
    }
    private fun descendants(view:View):List<View> = listOf(view)+
        if(view is ViewGroup) (0 until view.childCount).flatMap {descendants(view.getChildAt(it))} else emptyList()
    private fun render(label:String,width:Int) {
        val controller=Robolectric.buildActivity(LocalWebSocketActivity::class.java,
            Intent().putExtra("environment_name","default")).setup()
        try {
            val activity=controller.get()
            val root=activity.findViewById<ViewGroup>(android.R.id.content)
            val ui=AgentUi(activity)
            val client=org.robolectric.util.ReflectionHelpers.getField<LocalWebSocketClient>(activity,"session")
            assertEquals("closed",client.state())
            val send=descendants(root).filterIsInstance<Button>().single {it.text==activity.getString(R.string.ws_send)}
            assertFalse(send.isEnabled)
            val tabs=descendants(root).filterIsInstance<android.widget.TabHost>().single()
            for(index in 0..2) {
                tabs.currentTab=index
                root.measure(View.MeasureSpec.makeMeasureSpec(ui.dp(width),View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(ui.dp(850),View.MeasureSpec.EXACTLY))
                root.layout(0,0,ui.dp(width),ui.dp(850))
                val bitmap=Bitmap.createBitmap(root.width,root.height,Bitmap.Config.ARGB_8888)
                root.draw(Canvas(bitmap))
                val file=File("build/reports/agent-ui/websocket-"+label+"-"+index+".png")
                file.parentFile!!.mkdirs();file.outputStream().use {bitmap.compress(Bitmap.CompressFormat.PNG,100,it)}
                bitmap.recycle()
            }
            controller.pause().stop()
            assertEquals("closed",client.state())
        } finally {controller.destroy()}
    }
    @Test @Config(qualifiers="vi-w320dp-h850dp-xhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun vietnameseNarrowScreen() {render("vi-320",320)}
    @Test @Config(qualifiers="en-w390dp-h850dp-night-xhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun englishDarkScreen() {render("en-390-night",390)}
}
