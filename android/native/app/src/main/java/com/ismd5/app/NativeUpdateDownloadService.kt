package com.ismd5.app

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.os.Build
import java.util.concurrent.atomic.AtomicBoolean

class NativeUpdateDownloadService: Service() {
    companion object {
        private const val CHANNEL="native_update_download"
        private const val ID=712
        private val running=AtomicBoolean(false)
        fun start(context: Context) {
            val intent=Intent(context,NativeUpdateDownloadService::class.java)
            if(Build.VERSION.SDK_INT>=26) context.startForegroundService(intent) else context.startService(intent)
        }
    }
    private var worker: Thread?=null
    override fun onBind(intent: Intent?)=null
    private fun notification(percent: Int,finished: Boolean=false): Notification {
        val manager=getSystemService(NotificationManager::class.java)
        if(Build.VERSION.SDK_INT>=26) manager.createNotificationChannel(NotificationChannel(
            CHANNEL,getString(R.string.update_title),NotificationManager.IMPORTANCE_LOW))
        val open=PendingIntent.getActivity(this,ID,
            Intent(this,MainActivity::class.java).putExtra("open_update",true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val builder=if(Build.VERSION.SDK_INT>=26) Notification.Builder(this,CHANNEL) else Notification.Builder(this)
        return builder.setSmallIcon(if(finished) android.R.drawable.stat_sys_download_done else android.R.drawable.stat_sys_download)
            .setContentTitle(getString(if(finished) R.string.update_ready else R.string.update_downloading))
            .setContentText(getString(R.string.update_percent,percent))
            .setProgress(100,percent,!finished && percent==0)
            .setContentIntent(open).setOnlyAlertOnce(true).setOngoing(!finished).build()
    }
    override fun onStartCommand(intent: Intent?,flags: Int,startId: Int): Int {
        if(!running.compareAndSet(false,true)) return START_NOT_STICKY
        try {
            if(Build.VERSION.SDK_INT>=29) startForeground(ID,notification(0),ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(ID,notification(0))
        } catch(_: Exception) {
            NativeUpdateManager.prefs(this).edit().putString("phase","error").putString("error","download").apply()
            running.set(false);stopSelf(startId);return START_NOT_STICKY
        }
        worker=Thread {
            try {
                NativeUpdateManager.download(applicationContext) {percent ->
                    if(percent%5==0) runCatching {
                        getSystemService(NotificationManager::class.java).notify(ID,notification(percent))
                    }
                }
                stopForeground(STOP_FOREGROUND_REMOVE)
                if(NativeUpdateManager.state(this).phase=="ready" &&
                    (Build.VERSION.SDK_INT<33 || checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)==android.content.pm.PackageManager.PERMISSION_GRANTED))
                    getSystemService(NotificationManager::class.java).notify(ID,notification(100,true))
            } finally {running.set(false);stopSelf(startId)}
        }.apply {name="native-apk-download";start()}
        return START_NOT_STICKY
    }
    override fun onTimeout(startId: Int,fgsType: Int) {
        worker?.interrupt()
        NativeUpdateManager.prefs(this).edit().putString("phase","error").putString("error","download").apply()
        stopForeground(STOP_FOREGROUND_REMOVE);stopSelf(startId)
    }
}

class NativeUpdateCleanupReceiver: BroadcastReceiver() {
    override fun onReceive(context: Context,intent: Intent) {
        if(intent.action==Intent.ACTION_MY_PACKAGE_REPLACED) NativeUpdateManager.cleanup(context)
    }
}
