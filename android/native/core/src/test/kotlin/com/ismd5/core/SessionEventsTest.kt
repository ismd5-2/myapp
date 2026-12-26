package com.ismd5.core

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import okhttp3.*
import okhttp3.mockwebserver.*
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.*
import org.junit.Test

class SessionEventsTest {
    @Test fun tlsSocketUsesSameJarAndRevocationEventThenCloses() {
        val server = MockWebServer()
        val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        server.start()
        val trust = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        val jar = SessionCookies(server.url("/"))
        jar.saveFromResponse(server.url("/"), listOf(Cookie.Builder().name("__Host-auth_token").value("fixture-private")
            .hostOnlyDomain("localhost").secure().httpOnly().path("/").build()))
        val owner = "b".repeat(24)
        jar.bindAccount(owner)
        jar.saveFromResponse(server.url("/"), listOf(Cookie.Builder().name("admin_device_$owner").value("a".repeat(64))
            .hostOnlyDomain("localhost").secure().httpOnly().path("/").build()))
        val client = OkHttpClient.Builder().cookieJar(jar).sslSocketFactory(trust.sslSocketFactory(), trust.trustManager).build()
        val revoked = CountDownLatch(1)
        val connected = CountDownLatch(1)
        val closed = CountDownLatch(1)
        server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                closed.countDown()
            }
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send("""0{"sid":"engine-fixture","upgrades":[],"pingInterval":25000,"pingTimeout":20000}""")
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                if (text.startsWith("40")) {
                    webSocket.send("""40{"sid":"socket-fixture"}""")
                    webSocket.send("""42["auth:session-replaced"]""")
                }
            }
        }))
        val observer = sessionObserver(server.url("/").toString(), client, null) {
            if (it == SessionEvent.CONNECTED) connected.countDown()
            if (it == SessionEvent.REVOKED) revoked.countDown()
        }
        try {
            assertTrue("connected", connected.await(10, TimeUnit.SECONDS))
            assertTrue("revoked", revoked.await(10, TimeUnit.SECONDS))
            val request = server.takeRequest(2, TimeUnit.SECONDS)!!
            assertTrue(request.path!!.startsWith("/socket.io/"))
            assertTrue(request.getHeader("Cookie")!!.contains("__Host-auth_token=fixture-private"))
            assertTrue(request.getHeader("Cookie")!!.contains("admin_device_$owner="))
            assertEquals("NativeAndroid/0.4", request.getHeader("User-Agent"))
            assertFalse(request.path!!.contains("fixture-private"))
        } finally {
            try {
                observer.close()
                assertTrue("WebSocket close handshake", closed.await(10, TimeUnit.SECONDS))
            } finally {
                client.connectionPool.evictAll()
                client.dispatcher.executorService.shutdown()
                server.shutdown()
            }
        }
    }
}
