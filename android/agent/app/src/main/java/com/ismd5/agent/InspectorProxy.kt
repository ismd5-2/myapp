package com.ismd5.agent

import java.io.Closeable
import java.io.DataInputStream
import java.io.InputStream
import java.net.*
import java.security.MessageDigest
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicBoolean

/** Authenticated loopback SOCKS5 relay. TLS bytes pass through unchanged. */
class InspectorProxy(private val password: String, private val protectTcp: (Socket) -> Boolean,
    private val protectUdp: (DatagramSocket) -> Boolean) : Closeable {
    private val alive = AtomicBoolean(true)
    private val listener = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
    val port: Int get() = listener.localPort
    private val permits = Semaphore(24)
    private val clients = ConcurrentHashMap.newKeySet<Closeable>()
    private val pool = ThreadPoolExecutor(0, 96, 30, TimeUnit.SECONDS, SynchronousQueue())
    fun start() {
        pool.execute {
            while (alive.get()) {
                val client = runCatching { listener.accept() }.getOrNull() ?: break
                if (!permits.tryAcquire()) { client.close(); continue }
                clients.add(client)
                runCatching { pool.execute { try { serve(client) } catch (_: Exception) {} finally {
                    clients.remove(client); runCatching { client.close() }; permits.release()
                } } }.onFailure { clients.remove(client); client.close(); permits.release() }
            }
        }
    }
    private data class Endpoint(val address: InetAddress, val port: Int)
    private fun endpoint(input: DataInputStream): Endpoint {
        val address = when (input.readUnsignedByte()) {
            1 -> InetAddress.getByAddress(ByteArray(4).also { input.readFully(it) })
            4 -> InetAddress.getByAddress(ByteArray(16).also { input.readFully(it) })
            else -> error("IP address required")
        }
        return Endpoint(address, input.readUnsignedShort())
    }
    private fun reply(client: Socket, port: Int = 0, error: Int = 0) {
        client.getOutputStream().write(byteArrayOf(5, error.toByte(), 0, 1, 127, 0, 0, 1, (port shr 8).toByte(), port.toByte()))
    }
    private fun serve(client: Socket) {
        client.soTimeout = 10000
        val input = DataInputStream(client.getInputStream())
        val output = client.getOutputStream()
        require(input.readUnsignedByte() == 5)
        val methods = ByteArray(input.readUnsignedByte()).also { input.readFully(it) }
        if (!methods.contains(2.toByte())) { output.write(byteArrayOf(5, -1)); return }
        output.write(byteArrayOf(5, 2))
        require(input.readUnsignedByte() == 1)
        val username = ByteArray(input.readUnsignedByte()).also { input.readFully(it) }
        val supplied = ByteArray(input.readUnsignedByte()).also { input.readFully(it) }
        val valid = String(username, Charsets.US_ASCII) == "agent" && MessageDigest.isEqual(supplied, password.toByteArray(Charsets.US_ASCII))
        output.write(byteArrayOf(1, if (valid) 0 else 1)); require(valid)
        require(input.readUnsignedByte() == 5)
        val command = input.readUnsignedByte(); require(input.readUnsignedByte() == 0)
        val target = endpoint(input)
        when (command) {
            1 -> tcp(client, target)
            3 -> udp(client)
            else -> reply(client, error = 7)
        }
    }
    private fun tcp(client: Socket, target: Endpoint) {
        val flow = NetworkCapture.open(target.address.hostAddress ?: "", target.port, "TCP")
        val remote = Socket()
        clients.add(remote)
        try {
            check(protectTcp(remote))
            remote.connect(InetSocketAddress(target.address, target.port), 10000)
            remote.tcpNoDelay = true; client.tcpNoDelay = true
            remote.soTimeout = 300000; client.soTimeout = 300000
            reply(client); NetworkCapture.update(flow, status = "open")
            val downstream = pool.submit {
                runCatching { pipe(remote.getInputStream(), client, flow, true) }.onFailure { runCatching { client.close() } }
            }
            pipe(client.getInputStream(), remote, flow, false)
            downstream.get(305, TimeUnit.SECONDS)
            NetworkCapture.update(flow, status = "closed")
        } catch (_: Exception) { NetworkCapture.update(flow, status = "connection_error") }
        finally { clients.remove(remote); runCatching { remote.close() } }
    }
    private fun pipe(input: InputStream, outputSocket: Socket, id: String, incoming: Boolean) {
        val hello = TlsHello(incoming)
        val buffer = ByteArray(16384)
        val output = outputSocket.getOutputStream()
        while (alive.get()) {
            val count = input.read(buffer)
            if (count < 0) break
            output.write(buffer, 0, count)
            NetworkCapture.update(id, sent = if (incoming) 0 else count, received = if (incoming) count else 0,
                hello = hello.feed(buffer, count), serverHello = incoming)
        }
        runCatching { outputSocket.shutdownOutput() }
    }
    private fun udp(control: Socket) {
        val relay = DatagramSocket(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0))
        val remote = DatagramSocket()
        clients.add(relay); clients.add(remote)
        val flows = ConcurrentHashMap<String, String>()
        val active = AtomicBoolean(true)
        var peer: SocketAddress? = null
        fun key(address: InetAddress, port: Int) = (address.hostAddress ?: "") + ":" + port
        try {
            check(protectUdp(remote)); relay.soTimeout = 1000; remote.soTimeout = 1000
            reply(control, relay.localPort); control.soTimeout = 1000
            val incoming = pool.submit {
                val buffer = ByteArray(65535)
                while (alive.get() && active.get()) {
                    val packet = DatagramPacket(buffer, buffer.size)
                    try { remote.receive(packet) } catch (_: SocketTimeoutException) { continue }
                    val flow = flows[key(packet.address, packet.port)] ?: continue
                    val header = byteArrayOf(0, 0, 0, if (packet.address is Inet6Address) 4 else 1) + packet.address.address +
                        byteArrayOf((packet.port shr 8).toByte(), packet.port.toByte())
                    peer?.let { relay.send(DatagramPacket(header + buffer.copyOf(packet.length), header.size + packet.length, it)) }
                    NetworkCapture.update(flow, received = packet.length)
                }
            }
            val outgoing = pool.submit {
                val buffer = ByteArray(65535)
                while (alive.get() && active.get()) {
                    val packet = DatagramPacket(buffer, buffer.size)
                    try { relay.receive(packet) } catch (_: SocketTimeoutException) { continue }
                    if (!packet.address.isLoopbackAddress) continue
                    if (peer == null) peer = packet.socketAddress
                    if (peer != packet.socketAddress || packet.length < 10 || buffer[0].toInt() != 0 || buffer[1].toInt() != 0 || buffer[2].toInt() != 0) continue
                    runCatching {
                        val bytes = java.io.ByteArrayInputStream(buffer, 3, packet.length - 3)
                        val dest = endpoint(DataInputStream(bytes))
                        val flowKey = key(dest.address, dest.port)
                        if (!flows.containsKey(flowKey) && flows.size >= 32) return@runCatching
                        val flow = flows.computeIfAbsent(flowKey) { NetworkCapture.open(dest.address.hostAddress ?: "", dest.port, "UDP") }
                        val data = bytes.readBytes()
                        remote.send(DatagramPacket(data, data.size, dest.address, dest.port))
                        NetworkCapture.update(flow, sent = data.size, status = "open", dns = if (dest.port == 53) TlsHello.dnsQuestion(data, data.size) else "")
                    }
                }
            }
            val input = control.getInputStream()
            while (alive.get() && !incoming.isDone && !outgoing.isDone) {
                try { if (input.read() < 0) break } catch (_: SocketTimeoutException) {}
            }
        } finally {
            active.set(false); relay.close(); remote.close(); clients.remove(relay); clients.remove(remote)
            flows.values.forEach { NetworkCapture.update(it, status = "closed") }
        }
    }
    override fun close() {
        alive.set(false); runCatching { listener.close() }
        clients.forEach { runCatching { it.close() } }; clients.clear(); pool.shutdownNow()
    }
}
