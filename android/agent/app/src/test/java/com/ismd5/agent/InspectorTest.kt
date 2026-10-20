package com.ismd5.agent

import org.junit.Assert.*
import org.junit.Test
import java.net.*
import java.io.*
import java.nio.*

class InspectorTest {
    @Test fun configurationRoundTripAndValidation() {
        val config = AgentConfig("https://example.com:8443", "a".repeat(24) + "." + "b".repeat(64), "com.example.target")
        assertEquals(config, AgentConfig.parse(config.json().toString()))
        for (origin in listOf("http://example.com", "https://u:p@example.com", "https://example.com/path", "https://example.com?token=1"))
            assertThrows(Exception::class.java) { config.copy(origin = origin).validate() }
        assertThrows(Exception::class.java) { AgentConfig.parse(config.json().put("unknown", true).toString()) }
        assertThrows(Exception::class.java) { AgentConfig.parse("x".repeat(17000)) }
        assertThrows(Exception::class.java) { AgentConfig.parse(config.json().put("token", 123).toString()) }
        assertEquals(AgentConfig("https://", "partial", ""), AgentConfig.parse(AgentConfig("https://", "partial", "").json().toString(), false))
    }
    @Test fun tlsHelloAcrossTcpChunksAndMalformedLengths() {
        fun u16(n: Int) = byteArrayOf((n shr 8).toByte(), n.toByte())
        val name = "api.example.com".toByteArray()
        val names = byteArrayOf(0) + u16(name.size) + name
        val sni = u16(names.size) + names
        val extensions = u16(0) + u16(sni.size) + sni + u16(43) + u16(5) + byteArrayOf(4, 3, 4, 3, 3)
        val hello = byteArrayOf(3, 3) + ByteArray(32) + byteArrayOf(0, 0, 2, 0x13, 1, 1, 0) + u16(extensions.size) + extensions
        val handshake = byteArrayOf(1, 0) + u16(hello.size) + hello
        val record = byteArrayOf(22, 3, 1) + u16(handshake.size) + handshake
        val parser = TlsHello()
        assertNull(parser.feed(record.copyOfRange(0, 7), 7))
        val result = parser.feed(record.copyOfRange(7, record.size), record.size - 7)!!
        assertEquals("api.example.com", result.hostname); assertEquals("TLS1.3", result.version)
        assertNull(parser.feed(record, record.size))
        assertNull(TlsHello().feed(byteArrayOf(22, 3, 3, 127, -1), 5))
        assertNull(TlsHello().feed(ByteArray(40000), 40000))
        assertNull(TlsHello().feed("GET / HTTP/1.1".toByteArray(), 14))
    }
    @Test fun pcapHasRawIpRecordsAndStopsAtLimit() {
        val file = File.createTempFile("agent", ".pcap")
        try {
            PacketCapture(file, 64).use { p -> p.packet(byteArrayOf(0x45, 0, 0, 4), 4); p.packet(ByteArray(40), 40); assertTrue(p.full) }
            val data = ByteBuffer.wrap(file.readBytes()).order(ByteOrder.LITTLE_ENDIAN)
            assertEquals(0xa1b2c3d4.toInt(), data.int); data.position(20); assertEquals(101, data.int)
            data.position(32); assertEquals(4, data.int); assertEquals(4, data.int); assertEquals(44, file.length())
        } finally { file.delete() }
    }
    private fun authenticated(proxy: InspectorProxy): Socket {
        val socket = Socket("127.0.0.1", proxy.port).apply { soTimeout = 3000 }
        val out = socket.getOutputStream(); val input = DataInputStream(socket.getInputStream())
        out.write(byteArrayOf(5, 1, 2)); assertEquals(5, input.readUnsignedByte()); assertEquals(2, input.readUnsignedByte())
        out.write(byteArrayOf(1, 5) + "agent".toByteArray() + byteArrayOf(6) + "secret".toByteArray())
        assertEquals(1, input.readUnsignedByte()); assertEquals(0, input.readUnsignedByte()); return socket
    }
    @Test fun realLoopbackTcpRelayAndAuthentication() {
        val echo = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val thread = Thread { echo.accept().use { client -> val bytes = ByteArray(5); DataInputStream(client.getInputStream()).readFully(bytes); client.getOutputStream().write(bytes) } }.apply { start() }
        val proxy = InspectorProxy("secret", { true }, { true }); proxy.start()
        NetworkCapture.start("com.example.target")
        try {
            authenticated(proxy).use { socket ->
                socket.getOutputStream().write(byteArrayOf(5, 1, 0, 1, 127, 0, 0, 1, (echo.localPort shr 8).toByte(), echo.localPort.toByte()))
                val input = DataInputStream(socket.getInputStream()); val reply = ByteArray(10); input.readFully(reply); assertEquals(0, reply[1].toInt())
                socket.getOutputStream().write("hello".toByteArray()); val received = ByteArray(5); input.readFully(received); assertEquals("hello", String(received))
            }
            Socket("127.0.0.1", proxy.port).use { s -> s.soTimeout = 3000; s.getOutputStream().write(byteArrayOf(5, 1, 0)); assertEquals(5, s.getInputStream().read()); assertEquals(255, s.getInputStream().read()) }
            assertTrue(NetworkCapture.batch()!!.getJSONArray("flows").length() > 0)
        } finally { proxy.close(); echo.close(); thread.join(3000); NetworkCapture.stop() }
    }
    @Test fun realLoopbackUdpRelay() {
        val echo = DatagramSocket(0, InetAddress.getByName("127.0.0.1")).apply { soTimeout = 3000 }
        val thread = Thread { val p = DatagramPacket(ByteArray(1024), 1024); echo.receive(p); echo.send(p) }.apply { start() }
        val proxy = InspectorProxy("secret", { true }, { true }); proxy.start(); NetworkCapture.start("com.example.target")
        try {
            authenticated(proxy).use { control ->
                control.getOutputStream().write(byteArrayOf(5, 3, 0, 1, 0, 0, 0, 0, 0, 0))
                val input = DataInputStream(control.getInputStream()); val response = ByteArray(10); input.readFully(response)
                val port = ((response[8].toInt() and 255) shl 8) or (response[9].toInt() and 255)
                DatagramSocket().use { socket ->
                    socket.soTimeout = 3000
                    val payload = byteArrayOf(0, 0, 0, 1, 127, 0, 0, 1, (echo.localPort shr 8).toByte(), echo.localPort.toByte()) + "udp-test".toByteArray()
                    socket.send(DatagramPacket(payload, payload.size, InetAddress.getByName("127.0.0.1"), port))
                    val packet = DatagramPacket(ByteArray(1024), 1024); socket.receive(packet)
                    assertEquals("udp-test", String(packet.data, 10, packet.length - 10))
                }
            }
        } finally { proxy.close(); echo.close(); thread.join(3000); NetworkCapture.stop() }
    }
}
