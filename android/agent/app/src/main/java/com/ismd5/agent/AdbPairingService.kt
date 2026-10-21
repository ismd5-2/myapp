package com.ismd5.agent

import android.app.*
import android.content.Intent
import android.os.*
import java.io.Closeable
import java.util.UUID

/** Short, user-requested pairing + startup session. Reply text never leaves this process. */
open class AdbPairingService : Service() {
    companion object {
        const val BEGIN="com.ismd5.agent.PAIR_BEGIN"
        const val REPLY="com.ismd5.agent.PAIR_REPLY"
        const val CANCEL="com.ismd5.agent.PAIR_CANCEL"
        const val SESSION="pair_session"
        const val INPUT="pair_input"
        const val CHANNEL="adb_pairing_heads_up_v2"
        private const val LEGACY_CHANNEL="adb_pairing"
        const val ID=107
        const val WINDOW_MS=180000L
        @Volatile var running=false;private set
        fun ensureChannel(context:android.content.Context) {
            val manager=context.getSystemService(NotificationManager::class.java)
            val legacy=manager.getNotificationChannel(LEGACY_CHANNEL)
            val importance=if(legacy?.hasUserSetImportance()==true) legacy.importance else NotificationManager.IMPORTANCE_HIGH
            manager.createNotificationChannel(NotificationChannel(CHANNEL,context.getString(R.string.pair_channel),importance))
        }
        fun notificationsAllowed(context:android.content.Context):Boolean {
            if(Build.VERSION.SDK_INT>=33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED) return false
            val manager=context.getSystemService(NotificationManager::class.java)
            return manager.areNotificationsEnabled() && manager.getNotificationChannel(LEGACY_CHANNEL)?.importance!=NotificationManager.IMPORTANCE_NONE && manager.getNotificationChannel(CHANNEL)?.importance!=NotificationManager.IMPORTANCE_NONE
        }
        // Public Android state can detect app/channel/group blocking and low importance.
        // OEM-specific popup switches are not exposed; HIGH is not a guarantee of a visible heads-up.
        fun headsUpWarning(context:android.content.Context):Int? {
            ensureChannel(context)
            if(!notificationsAllowed(context)) return R.string.pair_popup_required
            val manager=context.getSystemService(NotificationManager::class.java)
            val channel=manager.getNotificationChannel(CHANNEL)
            if(channel==null || channel.importance<NotificationManager.IMPORTANCE_HIGH ||
                channel.group?.let {manager.getNotificationChannelGroup(it)?.isBlocked}==true)
                return R.string.pair_popup_required
            if(manager.currentInterruptionFilter in intArrayOf(NotificationManager.INTERRUPTION_FILTER_NONE,
                NotificationManager.INTERRUPTION_FILTER_ALARMS,NotificationManager.INTERRUPTION_FILTER_PRIORITY) && !channel.canBypassDnd())
                return R.string.pair_popup_dnd
            return null
        }
        internal fun parse(text:CharSequence?):String? =
            text?.toString()?.trim()?.takeIf {Regex("[0-9]{6}").matches(it)}
    }
    private val handler=Handler(Looper.getMainLooper())
    @Volatile private var session:String?=null
    private var deadline=0L
    private var busy=false
    private var paired=false
    private var pairingPort:Int?=null
    private var watcher:Closeable?=null
    private var ownedStart=false
    private var originalControl=false
    private val expiry=Runnable {finish(R.string.pair_expired)}

    // Separate transport boundaries keep lifecycle/notification tests independent of native TLS.
    protected open fun watchPairing(found:(Int?)->Unit):Closeable=LocalAdbDiscovery.watch(this,true,found)
    protected open fun pair(port:Int,code:String,done:(PairFailure?)->Unit) {EmbeddedAdb.pair(this,port,code,done)}
    protected open fun startControl(valid:()->Boolean,done:(Boolean)->Unit) {EmbeddedAdb.start(this,null,valid,done)}
    private fun valid(active:String)=session==active && SystemClock.elapsedRealtime()<deadline &&
        AgentControlPrefs(this).mode==ControlMode.EMBEDDED && notificationsAllowed(this)

    override fun onBind(intent:Intent?)=null
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
        if(intent?.action==BEGIN) {
            if(AgentControlPrefs(this).mode!=ControlMode.EMBEDDED || !notificationsAllowed(this)) {
                finish(null);return START_NOT_STICKY
            }
            clear(true)
            val active=UUID.randomUUID().toString();session=active;running=true
            originalControl=AgentControlPrefs(this).control
            deadline=SystemClock.elapsedRealtime()+WINDOW_MS
            handler.postDelayed(expiry,WINDOW_MS)
            startForeground(ID,notification(R.string.pair_searching,false))
            watcher=watchPairing {port->handler.post {
                if(!valid(active) || paired) return@post
                val changed=pairingPort!=port
                pairingPort=port
                if(!busy) update(if(port!=null) R.string.pair_waiting else R.string.pair_searching,port!=null,changed && port!=null)
            }}
            return START_NOT_STICKY
        }
        val active=session
        if(active==null || intent==null || intent.getStringExtra(SESSION)!=active) {
            if(active==null) stopSelf()
            return START_NOT_STICKY
        }
        if(!valid(active)) {finish(R.string.pair_expired);return START_NOT_STICKY}
        if(intent.action==CANCEL) {finish(null);return START_NOT_STICKY}
        if(intent.action!=REPLY || busy || paired) return START_NOT_STICKY
        val code=parse(RemoteInput.getResultsFromIntent(intent)?.getCharSequence(INPUT))
        val port=pairingPort
        if(port==null) {update(R.string.pair_searching,false);return START_NOT_STICKY}
        if(code==null) {update(R.string.pair_invalid,true);return START_NOT_STICKY}
        busy=true;update(R.string.pair_working,false)
        pair(port,code) {failure->
            if(!valid(active)) return@pair
            if(failure==null) {
                paired=true;watcher?.close();watcher=null
                ownedStart=true;AgentControlPrefs(this).control=true
                update(R.string.pair_starting,false)
                startPaired(active)
            } else {
                busy=false
                update(if(pairingPort!=null) failure.message else R.string.pair_searching,pairingPort!=null,true)
            }
        }
        return START_NOT_STICKY
    }
    private fun startPaired(active:String) {
        if(!valid(active) || !AgentControlPrefs(this).control) {finish(null);return}
        startControl({valid(active) && AgentControlPrefs(this).control}) {ok->
            if(session!=active) return@startControl
            if(!valid(active) || !AgentControlPrefs(this).control) {finish(null);return@startControl}
            if(ok) {
                runCatching {startForegroundService(Intent(this,AgentService::class.java).setAction(AgentService.ACTION_CONTROL))}
                    .onSuccess {ownedStart=false;finish(R.string.control_ready)}
                    .onFailure {finish(R.string.pair_start_service_failed)}
            } else finish(R.string.pair_start_saved)
        }
    }
    private fun pending(action:String,mutable:Boolean):PendingIntent {
        val intent=Intent(this,AdbPairingService::class.java).setAction(action).putExtra(SESSION,session)
            .setData(android.net.Uri.parse("agent-pair://session/"+session+"/"+action))
        return PendingIntent.getService(this,0,intent,PendingIntent.FLAG_UPDATE_CURRENT or
            if(mutable) {if(Build.VERSION.SDK_INT>=31) PendingIntent.FLAG_MUTABLE else 0} else PendingIntent.FLAG_IMMUTABLE)
    }
    internal fun notification(message:Int,reply:Boolean,alert:Boolean=false):Notification {
        ensureChannel(this)
        val builder=Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_agent)
            .setContentTitle(getString(R.string.pair_title)).setContentText(if(message==R.string.pair_start_saved)
                getString(message)+"\n"+getString(EmbeddedAdb.lastStartFailure.message) else getString(message))
            .setStyle(Notification.BigTextStyle().bigText(if(message==R.string.pair_start_saved)
                getString(message)+"\n"+getString(EmbeddedAdb.lastStartFailure.message) else getString(message)))
            .setVisibility(Notification.VISIBILITY_SECRET).setOnlyAlertOnce(!alert)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .setOngoing(session!=null).setShowWhen(false)
        if(Build.VERSION.SDK_INT>=31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        if(reply) {
            val action=Notification.Action.Builder(null,getString(R.string.pair_reply),pending(REPLY,true))
                .addRemoteInput(RemoteInput.Builder(INPUT).setLabel(getString(R.string.pair_input_hint)).build())
                .setAllowGeneratedReplies(false)
            if(Build.VERSION.SDK_INT>=31) action.setAuthenticationRequired(true)
            builder.addAction(action.build())
        }
        if(session!=null) builder.addAction(Notification.Action.Builder(null,getString(R.string.ui_cancel),pending(CANCEL,false)).build())
        if(session==null) builder.setAutoCancel(true).setTimeoutAfter(60000)
        return builder.build()
    }
    private fun update(message:Int,reply:Boolean,alert:Boolean=false) {
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED) {finish(null);return}
        runCatching {getSystemService(NotificationManager::class.java).notify(ID,notification(message,reply,alert))}
            .onFailure {finish(null)}
    }
    private fun clear(rollback:Boolean) {
        session=null;running=false;handler.removeCallbacksAndMessages(null)
        watcher?.close();watcher=null
        if(rollback && ownedStart && !originalControl) {
            AgentControlPrefs(this).control=false;EmbeddedAdb.stop()
        }
        ownedStart=false;busy=false;paired=false;pairingPort=null
    }
    private fun finish(message:Int?) {
        clear(true)
        stopForeground(STOP_FOREGROUND_REMOVE)
        if(message!=null) update(message,false)
        sendBroadcast(Intent(AgentService.ACTION_STATUS).setPackage(packageName))
        stopSelf()
    }
    override fun onDestroy() {
        val wasActive=session!=null
        clear(true)
        if(wasActive) stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
}
