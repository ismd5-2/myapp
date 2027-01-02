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

/** User-visible session. Connection drafts are encrypted on device; session intent is restored when the owner opens the app. */
class AgentService : Service() {
    companion object {
        @Volatile var connectionEnabled = false; private set
        @Volatile var connected = false; private set
        const val ACTION_CONNECT = "com.ismd5.agent.CONNECT"
        const val ACTION_CONTROL = "com.ismd5.agent.CONTROL"
        const val ACTION_INSPECT = "com.ismd5.agent.INSPECT"
        const val ACTION_STOP = "com.ismd5.agent.STOP"
        const val ACTION_LOCAL_RUN = "com.ismd5.agent.LOCAL_RUN"
        const val ACTION_LOCAL_STOP = "com.ismd5.agent.LOCAL_STOP"
        const val EXTRA_STEP="single_step"
        private const val ACTION_SKIP="com.ismd5.agent.SKIP_STEP"
        const val EXTRA_LOCAL_NAME = "local_name"
        const val ACTION_STATUS = "com.ismd5.agent.STATUS"
        const val EXTRA_URL = "url"
        const val EXTRA_TOKEN = "token"
        const val EXTRA_MESSAGE = "message"
        const val EXTRA_PREVIEW = "preview"
    }
    private val worker = Executors.newSingleThreadExecutor()
    private val localWorker = Executors.newSingleThreadExecutor()
    private val localCancelled = AtomicBoolean(false)
    @Volatile private var localTask: java.util.concurrent.Future<*>? = null
    @Volatile private var skipDecision:java.util.concurrent.CompletableFuture<Boolean>?=null
    @Volatile private var decisionId:String?=null
    private fun askSkip(index:Int):Boolean {
        val manager=getSystemService(NotificationManager::class.java)
        if(!manager.areNotificationsEnabled()) return false
        val token=UUID.randomUUID().toString()
        val decision=java.util.concurrent.CompletableFuture<Boolean>()
        decisionId=token
        skipDecision=decision
        fun choice(skip:Boolean)=PendingIntent.getService(this,if(skip) 611 else 612,
            Intent(this,AgentService::class.java).setAction(ACTION_SKIP).setData(android.net.Uri.parse("agent:decision/$token"))
                .putExtra("skip",skip),PendingIntent.FLAG_IMMUTABLE)
        val message=getString(R.string.step_error,index)
        report(message)
        return try {
            manager.notify(611,Notification.Builder(this,"remote").setSmallIcon(R.drawable.ic_agent)
                .setContentTitle(message).setOngoing(true)
                .addAction(0,getString(R.string.step_skip),choice(true))
                .addAction(0,getString(R.string.local_script_stop),choice(false)).build())
            runCatching {decision.get(60,TimeUnit.SECONDS)}.getOrDefault(false)
        } finally {
            decisionId=null
            skipDecision=null
            manager.cancel(611)
        }
    }
    private val frames=Executors.newSingleThreadExecutor()
    private val commandPending=AtomicBoolean(false)
    private val prefs by lazy {AgentControlPrefs(this)}
    private val adaptive=AdaptiveFrames()
    @Volatile private var lastFrameAt=0L
    @Volatile private var epoch=0L
    private var nextRestore=0L
    private var attempts=0
    private fun restoreBridge(now:Long) {
        if(stopped || !connectionEnabled || !prefs.reconnect || !prefs.control || prefs.mode!=ControlMode.EMBEDDED) return
        if(EmbeddedAdb.control()!=null) {attempts=0;return}
        if(attempts>=3 || now<nextRestore || EmbeddedAdb.isBusy() || AdbPairingService.running) return
        nextRestore=now+(3000L shl attempts++)
        EmbeddedAdb.start(applicationContext,null,{!stopped && connectionEnabled && prefs.reconnect && prefs.control}) {ok->
            if(!stopped) report(getString(if(ok) R.string.control_ready else R.string.control_needs_setup))
        }
    }
    private var lastFlushAt=0L
    private val scheduler = Executors.newSingleThreadScheduledExecutor()
    private val captureQueued = AtomicBoolean(false)
    @Volatile private var socket: Socket? = null
    @Volatile private var shell: IUiShell? = null
    @Volatile private var readySent = false
    @Volatile private var observing = false
    @Volatile private var stopped = false
    @Volatile private var isBound = false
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
            .daemon(false).processNameSuffix("ui_shell").tag("ui_shell").version(5)
    }
    private val binderDead = Shizuku.OnBinderDeadListener {
        shell = null; isBound = false
        report(getString(R.string.shizuku_stopped))
    }
    private val binderReceived=Shizuku.OnBinderReceivedListener {
        if(prefs.control && prefs.mode==ControlMode.EXTERNAL && !stopped) bindShell()
    }
    private fun activeControl():IUiShell? {
        if(!prefs.control) return null
        return when(prefs.mode) {
            ControlMode.ACCESSIBILITY -> AgentAccessibilityService.active?.control
            ControlMode.EMBEDDED -> EmbeddedAdb.control()
            ControlMode.EXTERNAL -> shell
        }
    }
    private fun queueFrame() {
        val now=SystemClock.elapsedRealtime()
        val wait=if(prefs.adaptive) adaptive.delay(now) else prefs.frameIntervalMs
        val current=socket
        val stamp=epoch
        if(!stopped && !RecordingSession.consentVisible && readySent && observing && !commandPending.get() && now-lastFrameAt>=wait &&
            current?.connected()==true && activeControl()!=null && captureQueued.compareAndSet(false,true)) {
            lastFrameAt=now
            frames.execute {
                try { if(!commandPending.get() && observing) sendFrame(current,stamp,true) }
                catch(_:Exception) { /* Transient capture rejection. Retry on the next tick. */ }
                finally {captureQueued.set(false)}
            }
        }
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
        Shizuku.addBinderReceivedListenerSticky(binderReceived)
        scheduler.scheduleWithFixedDelay({
            queueFrame()
            if(prefs.control && prefs.mode==ControlMode.EXTERNAL && shell==null && !isBound && !stopped &&
                runCatching {Shizuku.pingBinder() && Shizuku.checkSelfPermission()==PackageManager.PERMISSION_GRANTED}.getOrDefault(false))
                Handler(Looper.getMainLooper()).post {if(!stopped) bindShell()}
            val current = socket
            if(SystemClock.elapsedRealtime()-lastFlushAt<1000) return@scheduleWithFixedDelay
            lastFlushAt=SystemClock.elapsedRealtime()
            restoreBridge(lastFlushAt)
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
        }, 100, 100, TimeUnit.MILLISECONDS)
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if(intent?.action==ACTION_SKIP) {
            if(decisionId!=null && intent.data?.schemeSpecificPart=="decision/$decisionId")
                skipDecision?.complete(intent.getBooleanExtra("skip",false))
            if(skipDecision==null && !connectionEnabled && !prefs.control && AutomationGate.current()=="idle") stopSelf()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_STOP) {
            prefs.remote=false
            epoch++
            RecordingSession.disconnect()
            socket?.off(); socket?.disconnect()
            socket=null;readySent=false;observing=false;connected=false
            AutomationGate.adminEnd()
            connectionEnabled=false
            if(AutomationGate.current()!="local") stopSelf()
            return START_NOT_STICKY
        }
        val launch = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, AgentService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        startForeground(7, Notification.Builder(this, "remote").setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle(getString(R.string.app_name)).setContentText(getString(R.string.notification))
            .setOngoing(true).setContentIntent(launch).addAction(android.R.drawable.ic_media_pause, "Stop", stop).build())
        if(intent?.action == ACTION_LOCAL_STOP) {
            localCancelled.set(true)
            skipDecision?.complete(false)
            report(getString(R.string.local_script_stopping))
            if(AutomationGate.current()!="local" && !connectionEnabled && !prefs.remote) stopSelf()
        } else if(intent?.action == ACTION_LOCAL_RUN) {
            val preview=intent.getStringExtra(EXTRA_STEP)
            val name=intent.getStringExtra(EXTRA_LOCAL_NAME)?.take(80).orEmpty()
            if(!prefs.control) report(getString(R.string.local_control_required))
            else if(!AutomationGate.localAcquire()) report(getString(R.string.local_automation_busy))
            else {
                localCancelled.set(false)
                localTask=localWorker.submit {
                    try {
                        val script=if(preview!=null) JSONObject(preview) else LocalToolStore(applicationContext,"scripts").get(name)
                            ?: error("Script not found")
                        val control=activeControl() ?: error("Control is not ready")
                        val count=LocalAutomation.run(script,control,{localCancelled.get()}, {progress->
                            report(getString(R.string.local_script_running),progress)
                        },::askSkip,{i->report(getString(R.string.step_skipped,i))}) {requestName->
                            val req=LocalToolStore(applicationContext,"api").get(requestName)
                                ?: error("API request not found")
                            val vars=LocalToolStore(applicationContext,"environment").get("default")
                                ?.optJSONObject("variables") ?: JSONObject()
                            LocalApiClient.execute(req,vars,applicationContext).getInt("status")
                        }
                        report(getString(R.string.local_script_completed,count))
                    } catch(e:Exception) {
                        if(localCancelled.get() || e is java.util.concurrent.CancellationException ||
                            e is InterruptedException) report(getString(R.string.local_script_stopped))
                        else report(getString(R.string.local_script_failed,e.message?.take(100).orEmpty()))
                    } finally {
                        AutomationGate.localRelease()
                        if(!connectionEnabled && !prefs.remote) stopSelf()
                    }
                }
            }
        } else if (intent?.action == ACTION_CONNECT) {
            prefs.remote=true
            connectionEnabled = true
            report(getString(R.string.starting))
            pendingUrl = intent.getStringExtra(EXTRA_URL); pendingToken = intent.getStringExtra(EXTRA_TOKEN)
            connectIfReady()
        } else if(intent?.action==ACTION_CONTROL) {
            socket?.io()?.reconnection(prefs.reconnect)
            snapshot=null
            if(activeControl()!=null) {
                report(getString(R.string.control_ready))
                if(pendingInspect) inspectLocal()
                connectIfReady()
            }
            if(prefs.control && prefs.mode==ControlMode.EXTERNAL) bindShell()
            if(!prefs.control) {
                RecordingSession.disconnect()
                if(isBound) runCatching {Shizuku.unbindUserService(serviceArgs,connection,true)}
                isBound=false;shell=null
                if(prefs.mode==ControlMode.EMBEDDED && EmbeddedAdb.attached) EmbeddedAdb.stop()
                if(!connectionEnabled) stopSelf()
            }
        } else if (intent?.action == ACTION_INSPECT) {
            pendingInspect = true
            if (activeControl()==null) bindShell() else inspectLocal()
        }
        return START_NOT_STICKY
    }
    private fun bindShell() {
        if(isBound || !prefs.control || prefs.mode!=ControlMode.EXTERNAL || stopped) return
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
        if(prefs.control && prefs.mode==ControlMode.EXTERNAL && shell == null && runCatching { Shizuku.pingBinder() && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED }.getOrDefault(false)) bindShell()
        val url = pendingUrl ?: return
        val token = pendingToken ?: return
        try {
            val uri = URI(url)
            require(uri.scheme == "https" && uri.host != null && uri.userInfo == null && (uri.path.isNullOrEmpty() || uri.path == "/") && uri.query == null && uri.fragment == null) { "Enter HTTPS server origin only" }
            require(Regex("[a-f0-9]{24}\\.[a-f0-9]{64}").matches(token)) { "Use the device token from Dashboard" }
            readySent = false; connected = false
            sessionOrigin = url; sessionToken = token
            RecordingSession.disconnect()
            socket?.off(); socket?.disconnect()
            val opts = IO.Options.builder().setAuth(mapOf("token" to token)).setTransports(arrayOf("websocket"))
                .setReconnection(prefs.reconnect).setReconnectionAttempts(10).setReconnectionDelay(1000)
                .setReconnectionDelayMax(HotUpdate.parameter(this,15000).toLong()).setTimeout(20000).build()
            attempts=0
            nextRestore=0
            val current = IO.socket(URI(url.trimEnd('/') + "/android-agent"), opts)
            socket = current; pendingToken = null
            current.on(Socket.EVENT_CONNECT) {
                if(socket!==current || stopped) return@on
                val stamp=++epoch
                adaptive.reset()
                connected = true; observing = false
                // Queue READY behind any old command still finishing after a transport loss.
                worker.execute { if (socket === current && current.connected() && stamp==epoch && !stopped) {
                    current.emit("ready", JSONObject().put("model", Build.MODEL).put("androidSdk", Build.VERSION.SDK_INT)); NetworkCapture.resend(); readySent = true; report(getString(R.string.connected))
                } }
            }
            current.on(Socket.EVENT_DISCONNECT) {
                if(socket!==current) return@on
                epoch++
                if(!prefs.reconnect) {prefs.remote=false;connectionEnabled=false}
                connected=false;readySent=false;observing=false;snapshot=null
                RecordingSession.disconnect()
                AutomationGate.adminEnd()
                report(getString(R.string.disconnected))
            }
            fun retriesEnded() {
                Handler(Looper.getMainLooper()).post {
                    if(socket!==current || current.connected() || stopped) return@post
                    epoch++
                    connectionEnabled=false
                    prefs.remote=false
                    readySent=false
                    connected=false
                    observing=false
                    RecordingSession.disconnect()
                    current.off()
                    current.disconnect()
                    socket=null
                    report(getString(R.string.connect_failed))
                    if(!prefs.control && AutomationGate.current()=="idle") stopSelf()
                }
            }
            current.io().on(io.socket.client.Manager.EVENT_RECONNECT_FAILED) {retriesEnded()}
            current.on(Socket.EVENT_CONNECT_ERROR) {
                if(socket!==current) return@on
                connected=false
                if(!prefs.reconnect) retriesEnded() else report(getString(R.string.connect_failed))
            }
            current.on("revoked") {
                if(socket===current) {RecordingSession.disconnect();prefs.remote=false;stopSelf()}
            }
            current.on("recorder_end") {values ->
                if(socket===current) (values.firstOrNull() as? String)?.let {RecordingSession.disconnect(it)}
            }
            current.on("recorder_hold") {values ->
                val token=values.firstOrNull() as? String
                Handler(Looper.getMainLooper()).post {
                    if(socket===current && token!=null && RecordingSession.remote && RecordingSession.id==token)
                        RecordingSession.pause(true)
                }
            }
            current.on("recorder_renew") {values ->
                if(socket===current) (values.firstOrNull() as? String)?.let {RecordingSession.renew(it)}
            }
            current.on("observe") { values ->
                if(socket===current) {
                    observing = values.firstOrNull() == true
                    if(!observing) adaptive.reset()
                }
            }
            current.on("frame_ack") { values ->
                val ack=values.firstOrNull() as? JSONObject
                if(ack!=null && socket===current) adaptive.displayed(ack.optLong("seq"),SystemClock.elapsedRealtime(),ack.optBoolean("ok"))
            }
            current.on("command") { values ->
                val payload = values.firstOrNull() as? JSONObject
                val stamp=epoch
                if(payload!=null && readySent) {
                    commandPending.set(true)
                    worker.execute {
                        try {
                            if(socket===current && stamp==epoch && !stopped && current.connected()) processCommand(current,payload,stamp)
                        } finally {
                            adaptive.wake()
                            lastFrameAt=0
                            commandPending.set(false)
                        }
                    }
                }
            }
            current.connect()
        } catch (e: Exception) { connectionEnabled = false; report("Connect failed: ${e.message}") }
    }
    private fun inspect(): UiSnapshot {
        val active=activeControl() ?: error("CONTROL_OFFLINE")
        check(prefs.mode==ControlMode.ACCESSIBILITY || active.shellUid()==2000) { "ADB shell mode required" }
        return UiParser.parse(active!!.dumpUi()).also { snapshot = it }
    }
    private fun sendFrame(current: Socket,stamp:Long=epoch,auto:Boolean=false) {
        if (RecordingSession.consentVisible || !current.connected() || socket !== current || stopped || epoch!=stamp) return
        val control=activeControl() ?: error("CONTROL_OFFLINE")
        val adjust=auto && prefs.adaptive
        val data=JSONObject(if(adjust) control.captureSized(adaptive.width()) else control.capture())
        if(auto && (!observing || commandPending.get())) return
        if (prefs.control && !stopped && !RecordingSession.consentVisible && epoch==stamp && socket === current && current.connected()) {
            if(adjust) {
                val jpeg=data.getString("jpeg")
                data.put("seq",adaptive.sent(SystemClock.elapsedRealtime(),jpeg.hashCode(),jpeg.length))
            }
            current.emit("frame", data)
        }
    }
    private fun processCommand(current: Socket, payload: JSONObject,stamp:Long) {
        val requestId = payload.optString("requestId")
        if (!Regex("[a-fA-F0-9-]{36}").matches(requestId)) return
        completed[requestId]?.let { current.emit("result", it); return }
        NetworkCapture.markAction(requestId)
        val response = JSONObject().put("requestId", requestId)
        var remoteEntered=false
        try {
            val name=payload.getString("name")
            val token=payload.optString("recordId").takeIf {it.isNotBlank()}
            val recording=name in setOf("record_begin","record_pause","record_resume","record_cancel","record_stop")
            if(RecordingSession.consentVisible && !recording && name !in setOf("automation_end","network_stop"))
                error("ON_DEVICE_CONFIRMATION")
            if(recording) {
                if(name=="record_begin") check(activeControl()!=null && prefs.control) {"CONTROL_OFFLINE"}
                check(token!=null && RecordingSession.command(this,token,name,
                    {socket===current && stamp==epoch && current.connected() && !stopped},
                    {if(current.connected()) current.emit("recorder_closed",it)})) {"AUTOMATION_BUSY"}
            } else if(name=="automation_begin") {
                check(AutomationGate.adminBegin()) {"AUTOMATION_BUSY"}
            } else if(name=="automation_end") {
                AutomationGate.adminEnd()
            } else if(name=="automation_renew") {
                check(AutomationGate.adminRenew()) {"AUTOMATION_BUSY"}
            } else {
                check(AutomationGate.remoteEnter(token)) {"AUTOMATION_BUSY"}
                remoteEntered=true
            }
            val active=activeControl()
            if(!recording && name !in listOf("network_stop","text","automation_begin","automation_end","automation_renew") && active==null)
                error("CONTROL_OFFLINE")
            val args = payload.optJSONObject("args") ?: JSONObject()
            val data = when (name) {
                "record_begin","record_pause","record_resume","record_cancel","record_stop",
                "automation_begin", "automation_end", "automation_renew" -> JSONObject()
                "network_stop" -> { stopService(Intent(this, InspectorVpnService::class.java)); JSONObject() }
                "app_launch" -> {
                    val pkg=AppCrashDiagnostics.validatePackage(args.getString("packageName"))
                    JSONObject(active!!.launchApp(pkg))
                }
                "app_diagnose" -> {
                    val pkg=AppCrashDiagnostics.validatePackage(args.getString("packageName"))
                    JSONObject(active!!.diagnoseApp(pkg))
                }
                "inspect" -> inspect().json()
                "capture" -> { sendFrame(current); JSONObject() }
                "ocr" -> { AgentOcr.read(active!!.captureForOcr()) }
                "tap_element" -> {
                    val old = snapshot ?: error("INSPECT_REQUIRED")
                    check(old.id == args.getString("snapshotId")) { "SNAPSHOT_CHANGED" }
                    val id = args.getString("elementId")
                    val previous = old.elements.first { it.id == id }
                    val latest = UiParser.parse(active!!.dumpUi())
                    val uniqueId=previous.resourceId.isNotEmpty() &&
                        old.elements.count {it.packageName==previous.packageName && it.resourceId==previous.resourceId}==1 &&
                        latest.elements.count {it.packageName==previous.packageName && it.resourceId==previous.resourceId}==1
                    val (x,y)=latest.revalidatedPosition(previous,uniqueId)
                    active!!.tap(x,y);snapshot=null;JSONObject()
                }
                "tap" -> { active!!.tap(args.getInt("x"), args.getInt("y")); snapshot = null; JSONObject() }
                "swipe" -> { active!!.swipe(args.getInt("x1"), args.getInt("y1"), args.getInt("x2"), args.getInt("y2"), args.optInt("durationMs", 350)); snapshot = null; JSONObject() }
                "back" -> { active!!.keyEvent(4); snapshot = null; JSONObject() }
                "home" -> { active!!.keyEvent(3); snapshot = null; JSONObject() }
                "recent" -> { active!!.keyEvent(187); snapshot = null; JSONObject() }
                "text" -> {
                    val text = args.getString("text"); require(text.isNotEmpty() && text.length <= 4000 && !text.contains('\u0000'))
                    check(prefs.control) {"CONTROL_DISABLED"}
                    val input=AgentAccessibilityService.active ?: error("INPUT_ACCESS_REQUIRED")
                    check(input.insertText(text)) {"INPUT_UNSUPPORTED"}
                    snapshot = null; JSONObject()
                }
                else -> error("Unsupported command")
            }
            if(token!=null && name in setOf("tap","swipe","back","home","recent"))
                RecordingSession.confirmed(token)
            response.put("ok", true).put("data", data)
        } catch(e:Exception) {
            val codes=setOf("CONTROL_OFFLINE","CONTROL_DISABLED","INSPECT_REQUIRED","SNAPSHOT_CHANGED","SNAPSHOT_EXPIRED","UI_CHANGED","ELEMENT_MISSING","ELEMENT_UNAVAILABLE","ELEMENT_NOT_CLICKABLE","ELEMENT_INVISIBLE","IME_NOT_ENABLED","IME_NOT_SELECTED","INPUT_ACCESS_REQUIRED","INPUT_UNSUPPORTED","INPUT_NOT_FOCUSED","INPUT_REJECTED","INPUT_RESULT_UNKNOWN","ACTION_RESULT_UNKNOWN","ACCESSIBILITY_TIMEOUT","ACCESSIBILITY_NO_WINDOW","ACTION_REJECTED","ADB_SHELL_REQUIRED","APP_NOT_INSTALLED","APP_LAUNCH_FAILED","APP_PACKAGE_INVALID","APP_DIAGNOSTICS_FAILED","APP_DIAGNOSTICS_TIMEOUT","OCR_INVALID_IMAGE","OCR_IMAGE_TOO_LARGE","OCR_UNAVAILABLE","OCR_TIMEOUT","CAPTURE_UNAVAILABLE","AUTOMATION_BUSY","ON_DEVICE_CONFIRMATION")
            val code=e.message?.takeIf {it in codes} ?: "ACTION_FAILED"
            response.put("ok",false).put("errorCode",code)
            if(code.endsWith("RESULT_UNKNOWN")) response.put("unknown",true)
            report(code)
        } finally {
            if(remoteEntered) AutomationGate.remoteExit()
        }
        completed[requestId] = response
        while (completed.size > 256) completed.remove(completed.keys.first())
        if(socket===current && stamp==epoch && current.connected() && !stopped) current.emit("result", response)
    }
    private fun report(message: String, preview: String? = null) {
        sendBroadcast(Intent(ACTION_STATUS).setPackage(packageName).putExtra(EXTRA_MESSAGE, message).putExtra(EXTRA_PREVIEW, preview))
    }
    override fun onDestroy() {
        connectionEnabled = false; connected = false; report(getString(R.string.ui_session_off))
        stopped = true; observing = false; scheduler.shutdownNow();frames.shutdownNow()
        socket?.off(); socket?.disconnect(); socket = null
        Shizuku.removeBinderDeadListener(binderDead)
        Shizuku.removeBinderReceivedListener(binderReceived)
        if (isBound) runCatching { Shizuku.unbindUserService(serviceArgs, connection, true) }
        localCancelled.set(true)
        skipDecision?.complete(false)
        localWorker.shutdown()
        RecordingSession.disconnect()
        AutomationGate.adminEnd()
        worker.shutdownNow(); pendingToken = null; super.onDestroy()
    }
    override fun onBind(intent: Intent?): IBinder? = null
}
