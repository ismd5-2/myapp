package com.ismd5.agent

import android.app.*
import android.content.ComponentName
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.*
import io.socket.client.IO
import io.socket.client.Socket
import org.json.JSONObject
import java.net.URI
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import rikka.shizuku.Shizuku

/** User-visible session. Connection drafts are encrypted on device; sessions require explicit reconnect. */
class AgentService : Service() {
    companion object {
        @Volatile var connectionEnabled = false; private set
        @Volatile var connected = false; private set
        const val ACTION_CONNECT = "com.ismd5.agent.CONNECT"
        const val ACTION_INSPECT = "com.ismd5.agent.INSPECT"
        const val ACTION_STOP = "com.ismd5.agent.STOP"
        const val ACTION_STATUS = "com.ismd5.agent.STATUS"
        const val EXTRA_URL = "url"
        const val EXTRA_TOKEN = "token"
        const val EXTRA_MESSAGE = "message"
        const val EXTRA_PREVIEW = "preview"
    }
    private val worker = Executors.newSingleThreadExecutor()
    private val scheduler = Executors.newSingleThreadScheduledExecutor()
    private val captureQueued = AtomicBoolean(false)
    private var socket: Socket? = null
    @Volatile private var shell: IUiShell? = null
    @Volatile private var readySent = false
    @Volatile private var observing = false
    @Volatile private var stopped = false
    private var isBound = false
    private var snapshot: UiSnapshot? = null
    @Volatile private var sessionOrigin = ""
    @Volatile private var sessionToken = ""
    private var pendingUrl: String? = null
    private var pendingToken: String? = null
    private var pendingInspect = false
    // Request deduplication is independent of the connection; never repeat an action on reconnect.
    private val completed = LinkedHashMap<String, JSONObject>()
    private val serviceArgs by lazy {
        Shizuku.UserServiceArgs(ComponentName(this, UiShellService::class.java))
            .daemon(false).processNameSuffix("ui_shell").tag("ui_shell").version(2)
    }
    private val binderDead = Shizuku.OnBinderDeadListener {
        shell = null; isBound = false; observing = false
        report(getString(R.string.shizuku_stopped))
    }
    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            shell = IUiShell.Stub.asInterface(binder)
            report(getString(R.string.shizuku_connected))
            if (pendingInspect) inspectLocal()
            connectIfReady()
        }
        override fun onServiceDisconnected(name: ComponentName?) {
            binderDead.onBinderDead()
        }
    }
    override fun onCreate() {
        super.onCreate()
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel("remote", getString(R.string.app_name), NotificationManager.IMPORTANCE_LOW))
        Shizuku.addBinderDeadListener(binderDead)
        scheduler.scheduleWithFixedDelay({
            if (observing && socket?.connected() == true && shell != null && captureQueued.compareAndSet(false, true)) {
                worker.execute { try { sendFrame(socket) } catch (e: Exception) { report("Capture unavailable: ${e.message}") } finally { captureQueued.set(false) } }
            }
            val current = socket
            if (current?.connected() == true && readySent && !stopped) {
                NotificationRelay.batch(sessionOrigin, sessionToken)?.let { batch ->
                    current.emit("notifications", batch, io.socket.client.Ack { values ->
                        val response = values.firstOrNull() as? JSONObject
                        if (response?.optBoolean("ok") == true) {
                            val ids = response.optJSONArray("accepted")
                            if (ids != null) NotificationRelay.acknowledge((0 until ids.length()).map { ids.optString(it) })
                        }
                    })
                }
            }
            if (current?.connected() == true && readySent && !stopped) NetworkCapture.batch()?.let { current.emit("network", it) }
        }, 1, 2, TimeUnit.SECONDS)
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { stopSelf(); return START_NOT_STICKY }
        val launch = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, AgentService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        startForeground(7, Notification.Builder(this, "remote").setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle(getString(R.string.app_name)).setContentText(getString(R.string.notification))
            .setOngoing(true).setContentIntent(launch).addAction(android.R.drawable.ic_media_pause, "Stop", stop).build())
        if (intent?.action == ACTION_CONNECT) {
            connectionEnabled = true
            report(getString(R.string.starting))
            pendingUrl = intent.getStringExtra(EXTRA_URL); pendingToken = intent.getStringExtra(EXTRA_TOKEN)
            connectIfReady()
        } else if (intent?.action == ACTION_INSPECT) {
            pendingInspect = true
            if (shell == null) bindShell() else inspectLocal()
        }
        return START_NOT_STICKY
    }
    private fun bindShell() {
        if (isBound) return
        try {
            check(Shizuku.pingBinder() && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED) { "Grant Shizuku permission first" }
            isBound = true; Shizuku.bindUserService(serviceArgs, connection)
        } catch (e: Exception) { isBound = false; report("Shizuku unavailable: ${e.message}") }
    }
    private fun inspectLocal() {
        pendingInspect = false
        worker.execute { runCatching { inspect().json().toString(2).take(4000) }.onSuccess { report("UI inspected", it) }.onFailure { report("Inspect failed: ${it.message}") } }
    }
    private fun connectIfReady() {
        if (shell == null && runCatching { Shizuku.pingBinder() && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED }.getOrDefault(false)) bindShell()
        val url = pendingUrl ?: return
        val token = pendingToken ?: return
        try {
            val uri = URI(url)
            require(uri.scheme == "https" && uri.host != null && uri.userInfo == null && (uri.path.isNullOrEmpty() || uri.path == "/") && uri.query == null && uri.fragment == null) { "Enter HTTPS server origin only" }
            require(Regex("[a-f0-9]{24}\\.[a-f0-9]{64}").matches(token)) { "Use the device token from Dashboard" }
            readySent = false; connected = false
            sessionOrigin = url; sessionToken = token
            socket?.off(); socket?.disconnect()
            val opts = IO.Options.builder().setAuth(mapOf("token" to token)).setTransports(arrayOf("websocket"))
                .setReconnection(true).setReconnectionDelay(1000).setReconnectionDelayMax(15000).setTimeout(20000).build()
            val current = IO.socket(URI(url.trimEnd('/') + "/android-agent"), opts)
            socket = current; pendingToken = null
            current.on(Socket.EVENT_CONNECT) {
                connected = true; observing = false
                // Queue READY behind any old command still finishing after a transport loss.
                worker.execute { if (socket === current && current.connected() && !stopped) {
                    current.emit("ready", JSONObject().put("model", Build.MODEL).put("androidSdk", Build.VERSION.SDK_INT)); NetworkCapture.resend(); readySent = true; report(getString(R.string.connected))
                } }
            }
            current.on(Socket.EVENT_DISCONNECT) { connected = false; readySent = false; observing = false; snapshot = null; report(getString(R.string.disconnected)) }
            current.on(Socket.EVENT_CONNECT_ERROR) { connected = false; report(getString(R.string.connect_failed)) }
            current.on("observe") { values -> observing = values.firstOrNull() == true }
            current.on("command") { values ->
                val payload = values.firstOrNull() as? JSONObject
                if (payload != null) worker.execute { if (socket === current && !stopped) processCommand(current, payload) }
            }
            current.connect()
        } catch (e: Exception) { connectionEnabled = false; report("Connect failed: ${e.message}") }
    }
    private fun inspect(): UiSnapshot {
        val active = shell ?: error("Shizuku offline")
        check(active.shellUid() == 2000) { "ADB shell mode required" }
        return UiParser.parse(active!!.dumpUi()).also { snapshot = it }
    }
    private fun sendFrame(current: Socket?) {
        if (current == null || !current.connected() || socket !== current || stopped) return
        val data = JSONObject((shell ?: error("Shizuku offline")).capture())
        if (socket === current && current.connected()) current.emit("frame", data)
    }
    private fun processCommand(current: Socket, payload: JSONObject) {
        val requestId = payload.optString("requestId")
        if (!Regex("[a-fA-F0-9-]{36}").matches(requestId)) return
        completed[requestId]?.let { current.emit("result", it); return }
        NetworkCapture.markAction(requestId)
        val response = JSONObject().put("requestId", requestId)
        try {
            val active = shell
            if (payload.getString("name") != "network_stop" && active == null) error("Shizuku offline")
            val args = payload.optJSONObject("args") ?: JSONObject()
            val data = when (payload.getString("name")) {
                "network_stop" -> { stopService(Intent(this, InspectorVpnService::class.java)); JSONObject() }
                "inspect" -> inspect().json()
                "capture" -> { sendFrame(current); JSONObject() }
                "tap_element" -> {
                    val old = snapshot ?: error("Inspect first")
                    check(old.id == args.getString("snapshotId")) { "Snapshot changed" }
                    val id = args.getString("elementId"); old.tapPosition(id)
                    val previous = old.elements.first { it.id == id }
                    val latest = UiParser.parse(active!!.dumpUi())
                    val found = latest.elements.filter { it.className == previous.className && it.resourceId == previous.resourceId && it.text == previous.text && it.description == previous.description && it.x1 == previous.x1 && it.y1 == previous.y1 && it.x2 == previous.x2 && it.y2 == previous.y2 }
                    check(found.size == 1) { "UI changed; inspect again" }
                    val (x, y) = latest.tapPosition(found.single().id); active!!.tap(x, y); snapshot = null; JSONObject()
                }
                "tap" -> { active!!.tap(args.getInt("x"), args.getInt("y")); snapshot = null; JSONObject() }
                "swipe" -> { active!!.swipe(args.getInt("x1"), args.getInt("y1"), args.getInt("x2"), args.getInt("y2"), args.optInt("durationMs", 350)); snapshot = null; JSONObject() }
                "back" -> { active!!.keyEvent(4); snapshot = null; JSONObject() }
                "home" -> { active!!.keyEvent(3); snapshot = null; JSONObject() }
                "recent" -> { active!!.keyEvent(187); snapshot = null; JSONObject() }
                "text" -> {
                    val text = args.getString("text"); require(text.isNotEmpty() && text.length <= 4000 && !text.contains('\u0000'))
                    AgentIme.commit(text); snapshot = null; JSONObject()
                }
                else -> error("Unsupported command")
            }
            response.put("ok", true).put("data", data)
        } catch (e: Exception) { response.put("ok", false); report("Action failed: ${e.message}") }
        completed[requestId] = response
        while (completed.size > 256) completed.remove(completed.keys.first())
        current.emit("result", response)
    }
    private fun report(message: String, preview: String? = null) {
        sendBroadcast(Intent(ACTION_STATUS).setPackage(packageName).putExtra(EXTRA_MESSAGE, message).putExtra(EXTRA_PREVIEW, preview))
    }
    override fun onDestroy() {
        connectionEnabled = false; connected = false; report(getString(R.string.ui_session_off))
        stopped = true; observing = false; scheduler.shutdownNow()
        socket?.off(); socket?.disconnect(); socket = null
        Shizuku.removeBinderDeadListener(binderDead)
        if (isBound) runCatching { Shizuku.unbindUserService(serviceArgs, connection, true) }
        worker.shutdownNow(); pendingToken = null; super.onDestroy()
    }
    override fun onBind(intent: Intent?): IBinder? = null
}
