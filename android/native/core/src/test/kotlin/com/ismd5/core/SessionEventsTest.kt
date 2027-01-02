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
    @Test fun invalidWatchIsNotRejectionAndExplicitVerdictsRemainDistinct() {
        val server = MockWebServer()
        val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(cert).build().sslSocketFactory(), false)
        val trust = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        val client = OkHttpClient.Builder().sslSocketFactory(trust.sslSocketFactory(), trust.trustManager).build()
        val challenge = "a".repeat(64)
        val events = java.util.concurrent.LinkedBlockingQueue<SessionEvent>()
        val closed = CountDownLatch(1)
        server.enqueue(MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                ws.send("""0{"sid":"fixture","upgrades":[],"pingInterval":25000,"pingTimeout":20000}""")
            }
            override fun onMessage(ws: WebSocket, text: String) {
                if (text.startsWith("40")) ws.send("""40{"sid":"fixture"}""")
                if (text.startsWith("42") && text.contains("auth:approval-watch") && text.contains(challenge)) {
                    val ackId = text.substring(2).substringBefore('[')
                    ws.send("""43${ackId}[{"state":"invalid"}]""")
                    ws.send("""42["auth:approval-state",{"state":"approved"}]""")
                    ws.send("""42["auth:approval-state",{"state":"rejected"}]""")
                    ws.send("""42["auth:approval-state",{"state":"expired"}]""")
                }
            }
            override fun onClosing(ws: WebSocket, code: Int, reason: String) { ws.close(1000, null) }
            override fun onClosed(ws: WebSocket, code: Int, reason: String) { closed.countDown() }
        }))
        val observer = sessionObserver(server.url("/").toString(), client, PendingChallenge(ChallengeKind.APPROVAL, challenge)) {
            events.add(it)
        }
        try {
            for (expected in listOf(SessionEvent.CONNECTED, SessionEvent.APPROVED, SessionEvent.REJECTED, SessionEvent.EXPIRED))
                assertEquals(expected, events.poll(10, TimeUnit.SECONDS))
            val handshake = server.takeRequest()
            assertEquals(NATIVE_AGENT, handshake.getHeader("User-Agent"))
            assertFalse(handshake.path!!.contains(challenge))
        } finally {
            observer.close()
            closed.await(5, TimeUnit.SECONDS)
            client.connectionPool.evictAll()
            client.dispatcher.executorService.shutdown()
            server.shutdown()
        }
    }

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
            assertEquals(NATIVE_AGENT, request.getHeader("User-Agent"))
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
