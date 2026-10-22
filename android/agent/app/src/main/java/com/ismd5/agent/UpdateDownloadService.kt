package com.ismd5.agent

import android.Manifest
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import java.util.concurrent.atomic.AtomicBoolean

/** Foreground data-sync is started only by a direct in-app Update tap. */
class UpdateDownloadService: Service() {
    companion object {
        private const val CHANNEL = "app_update_progress"
        private const val ID = 715
        private val inProgress = AtomicBoolean(false)
        fun start(context: Context) {
            val intent=Intent(context,UpdateDownloadService::class.java)
            if(Build.VERSION.SDK_INT>=26) context.startForegroundService(intent)
            else context.startService(intent)
        }
    }
    override fun onBind(intent: Intent?)=null
    private fun notification(percent:Int,finished:Boolean=false,success:Boolean=false):Notification {
        val manager=getSystemService(NotificationManager::class.java)
        if(Build.VERSION.SDK_INT>=26) manager.createNotificationChannel(NotificationChannel(
            CHANNEL,getString(R.string.update_download_progress_channel),NotificationManager.IMPORTANCE_LOW))
        val intent=Intent(this,MainActivity::class.java).putExtra("open_update",true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val open=PendingIntent.getActivity(this,715,intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val builder=if(Build.VERSION.SDK_INT>=26) Notification.Builder(this,CHANNEL)
            else Notification.Builder(this)
        return builder.setSmallIcon(if(finished) android.R.drawable.stat_sys_download_done
                         else android.R.drawable.stat_sys_download)
            .setContentTitle(if(finished) {
                if(success) getString(R.string.update_download_ready_title)
                else getString(R.string.update_download_error_title)
            } else getString(R.string.update_download_notification,percent))
            .setContentText(if(finished) {
                if(success) getString(R.string.update_download_ready_explanation)
                else getString(R.string.update_download_error_explanation)
            } else getString(R.string.update_download_explanation))
            .setProgress(100,percent,!finished && percent==0)
            .setOnlyAlertOnce(true).setOngoing(!finished).setContentIntent(open).build()
    }
    private fun notifyProgress(percent:Int) {
        if(percent % 5==0 || percent==100) {
            val manager=getSystemService(NotificationManager::class.java)
            manager.notify(ID,notification(percent))
        }
    }
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
        if(!inProgress.compareAndSet(false,true)) return START_NOT_STICKY
        try {
            val initial=notification(0)
            if(Build.VERSION.SDK_INT>=29) startForeground(ID,initial,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(ID,initial)
        } catch(error:Exception) {
            inProgress.set(false);stopSelf(startId)
            return START_NOT_STICKY
        }
        Thread({
            try {
                val result=AgentUpdateManager.check(applicationContext,download=true,
                    onProgress={runCatching { notifyProgress(it) }})
                val ok=result.ready && AgentUpdateManager.ready(applicationContext)
                stopForeground(STOP_FOREGROUND_REMOVE)
                val allowed=Build.VERSION.SDK_INT<33 ||
                    checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED
                if(allowed) getSystemService(NotificationManager::class.java)
                    .notify(ID,notification(100,finished=true,success=ok))
            } catch(error:Exception) {
                android.util.Log.e("UpdateDownload","Download could not complete",error)
            } finally {
                inProgress.set(false)
                stopSelf(startId)
            }
        },"apk-update-download").start()
        return START_NOT_STICKY
    }
}
