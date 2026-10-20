package com.ismd5.agent

import android.app.*
import android.content.Intent
import android.os.*
import java.util.UUID
import java.util.concurrent.Executors

/** A short, explicitly requested local pairing session. Never persists or forwards reply text. */
class AdbPairingService : Service() {
    companion object {
        const val BEGIN="com.ismd5.agent.PAIR_BEGIN"
        const val REPLY="com.ismd5.agent.PAIR_REPLY"
        const val CANCEL="com.ismd5.agent.PAIR_CANCEL"
        const val SESSION="pair_session"
        const val INPUT="pair_input"
        const val CHANNEL="adb_pairing"
        const val ID=107
        const val WINDOW_MS=180000L
        fun notificationsAllowed(context:android.content.Context):Boolean {
            if(Build.VERSION.SDK_INT>=33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED) return false
            val manager=context.getSystemService(NotificationManager::class.java)
            return manager.areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL)?.importance!=NotificationManager.IMPORTANCE_NONE
        }
        internal fun parse(text:CharSequence?):Pair<Int?,String>? {
            val raw=text?.toString()?.trim() ?: return null
            if(raw.length>12) return null
            val match=Regex("(?:(\\d{1,5})[ :]+)?([0-9]{6})").matchEntire(raw) ?: return null
            val port=match.groupValues[1].takeIf {it.isNotEmpty()}?.toIntOrNull()
            if(port!=null && port !in 1..65535) return null
            return port to match.groupValues[2]
        }
    }
    private val handler=Handler(Looper.getMainLooper())
    private val worker=Executors.newSingleThreadExecutor()
    private var session:String?=null
    private var deadline=0L
    private var busy=false
    private val expiry=Runnable {finish(R.string.pair_expired)}

    override fun onBind(intent:Intent?)=null
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
        if(intent?.action==BEGIN) {
            if(AgentControlPrefs(this).mode!=ControlMode.EMBEDDED || !notificationsAllowed(this)) {
                stopSelf();return START_NOT_STICKY
            }
            // Supersede all old reply/cancel PendingIntents, including deliveries already queued.
            session=UUID.randomUUID().toString();busy=false
            deadline=SystemClock.elapsedRealtime()+WINDOW_MS
            handler.removeCallbacks(expiry);handler.postDelayed(expiry,WINDOW_MS)
            startForeground(ID,notification(R.string.pair_waiting,true))
            return START_NOT_STICKY
        }
        val active=session
        if(active==null || intent?.getStringExtra(SESSION)!=active) {
            if(active==null) stopSelf()
            return START_NOT_STICKY
        }
        if(SystemClock.elapsedRealtime()>=deadline) {finish(R.string.pair_expired);return START_NOT_STICKY}
        if(intent.action==CANCEL || AgentControlPrefs(this).mode!=ControlMode.EMBEDDED) {
            finish(null);return START_NOT_STICKY
        }
        if(intent.action!=REPLY || busy) return START_NOT_STICKY
        val input=parse(RemoteInput.getResultsFromIntent(intent)?.getCharSequence(INPUT))
        // Immediately replace RemoteInput's notification, clearing the typed code/draft.
        if(input==null) {update(R.string.pair_invalid,true);return START_NOT_STICKY}
        busy=true;update(R.string.pair_working,false)
        worker.execute {
            val port=runCatching {input.first ?: LocalAdbDiscovery.find(this,8000,true)}.getOrNull()
            handler.post {
                if(session!=active) return@post
                if(SystemClock.elapsedRealtime()>=deadline || AgentControlPrefs(this).mode!=ControlMode.EMBEDDED) {
                    finish(R.string.pair_expired);return@post
                }
                if(port==null) {busy=false;update(R.string.pair_discovery_failed,true);return@post}
                EmbeddedAdb.pair(this,port,input.second) {ok ->
                    if(session==active) {
                        if(ok) finish(R.string.control_pair_done)
                        else {busy=false;update(R.string.control_pair_failed,true)}
                    }
                }
            }
        }
        return START_NOT_STICKY
    }
    private fun pending(action:String,mutable:Boolean):PendingIntent {
        val intent=Intent(this,AdbPairingService::class.java).setAction(action).putExtra(SESSION,session)
            .setData(android.net.Uri.parse("agent-pair://session/"+session+"/"+action))
        return PendingIntent.getService(this,0,intent,PendingIntent.FLAG_UPDATE_CURRENT or
            if(mutable) {if(Build.VERSION.SDK_INT>=31) PendingIntent.FLAG_MUTABLE else 0} else PendingIntent.FLAG_IMMUTABLE)
    }
    internal fun notification(message:Int,reply:Boolean):Notification {
        val manager=getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL,getString(R.string.pair_channel),NotificationManager.IMPORTANCE_DEFAULT))
        val builder=Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_agent)
            .setContentTitle(getString(R.string.pair_title)).setContentText(getString(message))
            .setStyle(Notification.BigTextStyle().bigText(getString(message)))
            .setVisibility(Notification.VISIBILITY_SECRET).setOnlyAlertOnce(true)
            .setOngoing(session!=null).setShowWhen(false)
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
    private fun update(message:Int,reply:Boolean) {
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED) {finish(null);return}
        runCatching {getSystemService(NotificationManager::class.java).notify(ID,notification(message,reply))}
            .onFailure {finish(null)}
    }
    private fun finish(message:Int?) {
        session=null;busy=false;handler.removeCallbacks(expiry)
        stopForeground(STOP_FOREGROUND_REMOVE)
        if(message!=null) update(message,false)
        stopSelf()
    }
    override fun onDestroy() {
        val wasActive=session!=null
        session=null;handler.removeCallbacksAndMessages(null);worker.shutdownNow()
        if(wasActive) stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
}
