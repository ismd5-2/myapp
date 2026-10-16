package pro.quangit.core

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
        jar.saveFromResponse(server.url("/"), listOf(Cookie.Builder().name("auth_token").value("fixture-private")
            .hostOnlyDomain("localhost").secure().httpOnly().path("/").build()))
        val client = OkHttpClient.Builder().cookieJar(jar).sslSocketFactory(trust.sslSocketFactory(), trust.trustManager).build()
        val revoked = CountDownLatch(1)
        val connected = CountDownLatch(1)
        server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(socket: WebSocket, response: Response) {
                socket.send("""0{"sid":"engine-fixture","upgrades":[],"pingInterval":25000,"pingTimeout":20000}""")
            }
            override fun onMessage(socket: WebSocket, text: String) {
                if (text.startsWith("40")) {
                    socket.send("""40{"sid":"socket-fixture"}""")
                    socket.send("""42["auth:session-replaced"]""")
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
            assertTrue(request.getHeader("Cookie")!!.contains("auth_token=fixture-private"))
            assertEquals("QuangIT-Native/0.2 Android", request.getHeader("User-Agent"))
            assertFalse(request.path!!.contains("fixture-private"))
        } finally {
            observer.close()
            client.connectionPool.evictAll()
            client.dispatcher.executorService.shutdown()
            server.shutdown()
        }
    }
}
