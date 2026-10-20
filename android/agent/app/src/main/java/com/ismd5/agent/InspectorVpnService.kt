package com.ismd5.agent

import android.app.*
import android.content.Intent
import android.net.ConnectivityManager
import android.net.VpnService
import android.os.ParcelFileDescriptor
import android.system.Os
import android.system.OsConstants
import android.system.StructPollfd
import hev.htproxy.TProxyService
import java.io.File
import java.io.FileDescriptor
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class InspectorVpnService : VpnService() {
    companion object {
        const val STOP = "com.ismd5.agent.NETWORK_STOP"
        private val lifecycle = java.util.concurrent.locks.ReentrantLock()
    }
    private val alive = AtomicBoolean(false)
    private val worker = Executors.newSingleThreadExecutor()
    private var tun: ParcelFileDescriptor? = null
    private var bridge: FileDescriptor? = null
    private var proxy: InspectorProxy? = null
    private var pcap: PacketCapture? = null
    private fun report(message: String) {
        sendBroadcast(Intent(AgentService.ACTION_STATUS).setPackage(packageName).putExtra(AgentService.EXTRA_MESSAGE, message).putExtra("source","network"))
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) { stopSelf(); return START_NOT_STICKY }
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("network", getString(R.string.network_title), NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 10, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this, 11, Intent(this, InspectorVpnService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        startForeground(8, Notification.Builder(this, "network").setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle(getString(R.string.network_title)).setContentText(getString(R.string.network_active))
            .setContentIntent(open).setOngoing(true).addAction(android.R.drawable.ic_media_pause, getString(R.string.network_stop), stop).build())
        if (!alive.compareAndSet(false, true)) return START_NOT_STICKY
        worker.execute {
            lifecycle.lock()
            try { capture(intent?.getStringArrayListExtra("packages") ?: arrayListOf(intent?.getStringExtra("package") ?: "")) }
            catch (_: Exception) { NetworkCapture.stop(true); report(getString(R.string.network_failed)) }
            finally { cleanup(); lifecycle.unlock(); stopSelf() }
        }
        return START_NOT_STICKY
    }
    private fun capture(packages: List<String>) {
        require(packages.size in 1..50 && packages.all { AgentConfig.validPackage(it) })
        packages.forEach { require(packageManager.getApplicationInfo(it, 0).uid != applicationInfo.uid) }
        check(prepare(this) == null)
        val connectivity = getSystemService(ConnectivityManager::class.java)
        val network = connectivity.activeNetwork ?: error("No underlying network")
        val dns = connectivity.getLinkProperties(network)?.dnsServers.orEmpty()
        require(dns.isNotEmpty())
        val password = ByteArray(24).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
        val relay = InspectorProxy(password, { protect(it) }, { protect(it) }).also { proxy = it; it.start() }
        val builder = Builder().setSession(getString(R.string.network_title) + " • " + packages.size).setMtu(1500)
            .addAddress("198.18.0.1", 32).addRoute("0.0.0.0", 0)
            .addAddress("fd00:1:fd00:1::1", 128).addRoute("::", 0).setBlocking(false)
        packages.forEach { builder.addAllowedApplication(it) }
        dns.forEach { builder.addDnsServer(it) }
        builder.setUnderlyingNetworks(arrayOf(network))
        val fd = builder.establish() ?: error("VPN not authorized")
        tun = fd
        val local = FileDescriptor(); val engine = FileDescriptor()
        Os.socketpair(OsConstants.AF_UNIX, OsConstants.SOCK_DGRAM, 0, local, engine)
        bridge = local
        Os.fcntlInt(local, OsConstants.F_SETFL, OsConstants.O_NONBLOCK)
        val config = File(cacheDir, "inspector-tunnel.yml")
        config.writeText("""
            tunnel:
              mtu: 1500
              ipv4: 198.18.0.1
              ipv6: 'fd00:1:fd00:1::1'
            socks5:
              address: 127.0.0.1
              port: ${relay.port}
              username: agent
              password: '$password'
              udp: udp
            misc:
              max-session-count: 64
              connect-timeout: 10000
              tcp-read-write-timeout: 300000
              udp-read-write-timeout: 60000
              log-level: error
        """.trimIndent())
        // Native code owns and closes its duplicate; Java retains only the pump side.
        val nativeFd = ParcelFileDescriptor.dup(engine).detachFd()
        Os.close(engine)
        if (!TProxyService.TProxyStartService(config.path, nativeFd)) {
            ParcelFileDescriptor.adoptFd(nativeFd).close(); error("Tunnel unavailable")
        }
        NetworkCapture.start(packages)
        val writer = PacketCapture(File(filesDir, "network-last.pcap")).also { pcap = it }
        report(getString(R.string.network_active))
        val polls = arrayOf(StructPollfd().apply { this.fd = fd.fileDescriptor; events = OsConstants.POLLIN.toShort() },
            StructPollfd().apply { this.fd = local; events = OsConstants.POLLIN.toShort() })
        val bytes = ByteArray(65535)
        var ticks = 0
        while (alive.get()) {
            Os.poll(polls, 250)
            for (i in polls.indices) {
                if (polls[i].revents.toInt() and (OsConstants.POLLERR or OsConstants.POLLHUP or OsConstants.POLLNVAL) != 0) error("Tunnel stopped")
                if (polls[i].revents.toInt() and OsConstants.POLLIN == 0) continue
                val count = Os.read(polls[i].fd, bytes, 0, bytes.size)
                if (count <= 0) error("Tunnel closed")
                writer.packet(bytes, count); NetworkCapture.pcapFull = writer.full
                val output = if (i == 0) local else fd.fileDescriptor
                try { Os.write(output, bytes, 0, count) } catch (e: android.system.ErrnoException) {
                    if (e.errno != OsConstants.EAGAIN) throw e
                }
            }
            if (++ticks >= 8) { ticks = 0; check(TProxyService.TProxyIsRunning()) }
        }
    }
    override fun onRevoke() { stopSelf() }
    override fun onDestroy() {
        alive.set(false)
        worker.shutdown()
        super.onDestroy()
    }
    private fun cleanup() {
            runCatching { TProxyService.TProxyStopService() }
            runCatching { bridge?.let { Os.close(it) } }; bridge = null
            runCatching { tun?.close() }; tun = null
            proxy?.close(); proxy = null
            runCatching { pcap?.close() }; pcap = null
            File(cacheDir, "inspector-tunnel.yml").delete()
            if (NetworkCapture.state != "failed") NetworkCapture.stop()
            report(getString(R.string.network_stopped))
    }
}
