package com.ismd5.agent

import android.app.Activity
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.WindowManager
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal object RecordingFiles {
    fun root(context:Context)=File(context.noBackupFilesDir,"recordings").also {it.mkdirs()}
    fun markers(clip:File)=File(clip.parentFile,clip.nameWithoutExtension+".json")
    fun clips(context:Context)=root(context).listFiles().orEmpty().filter {it.extension=="mp4" && it.isFile}
        .sortedByDescending {it.lastModified()}
    fun delete(clip:File):Boolean {
        val times=markers(clip)
        return (!times.exists() || times.delete()) && clip.delete()
    }
}

/** An explicit, single-use MediaProjection grant. No audio source or network sink. */
class VideoCaptureService:Service() {
    companion object {
        var active:VideoCaptureService?=null
            private set
        private const val RESERVE=32L*1024*1024
        private const val FOREGROUND_ID=303
    }
    private var token:String?=null
    private var projection:MediaProjection?=null
    private var display:VirtualDisplay?=null
    private var recorder:MediaRecorder?=null
    private var partial:File?=null
    private var startedAt=0L
    private var pausedAt=0L
    private var pausedMs=0L
    private var ending=false
    private val markers=JSONArray()
    private val main=Handler(Looper.getMainLooper())
    private val callback=object:MediaProjection.Callback() {
        override fun onStop() {interrupted()}
    }
    private val checkSpace=object:Runnable {
        override fun run() {
            if(ending) return
            if((partial?.parentFile?.usableSpace ?: 0)<RESERVE) interrupted()
            else main.postDelayed(this,2000)
        }
    }

    override fun onBind(intent:Intent?)=null

    @Suppress("DEPRECATION")
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
        if(active!=null) return START_NOT_STICKY
        val session=intent?.getStringExtra("session")
        val grant=intent?.getParcelableExtra<Intent>("grant")
        if(session==null || session!=RecordingSession.id || grant==null || ending) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        token=session
        active=this
        try {
            startForeground(FOREGROUND_ID,RecordingSession.notification(this,R.string.rec_video_running,
                R.string.local_record_notice),ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
            val dir=RecordingFiles.root(this)
            dir.listFiles()?.filter {it.extension=="part"}?.forEach {it.delete()}
            check(dir.usableSpace>RESERVE*2)
            val file=File(dir,UUID.randomUUID().toString()+".part")
            partial=file
            val screen=getSystemService(WindowManager::class.java).currentWindowMetrics.bounds
            val factor=minOf(1.0,1280.0/maxOf(screen.width(),screen.height()))
            fun scale(px:Int)=maxOf(16,(px*factor).toInt()/16*16)
            val width=scale(screen.width())
            val height=scale(screen.height())
            val media=MediaRecorder()
            recorder=media
            media.apply {
                setVideoSource(MediaRecorder.VideoSource.SURFACE)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setOutputFile(file.absolutePath)
                setVideoEncoder(MediaRecorder.VideoEncoder.H264)
                setVideoSize(width,height)
                setVideoFrameRate(30)
                setVideoEncodingBitRate(3_500_000)
                setMaxFileSize(minOf(dir.usableSpace-RESERVE,2_000_000_000L))
                setOnErrorListener {_,_,_->interrupted()}
                setOnInfoListener {_,info,_->
                    if(info==MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_APPROACHING ||
                        info==MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED) interrupted()
                }
                prepare()
            }
            val capture=checkNotNull(getSystemService(MediaProjectionManager::class.java)
                .getMediaProjection(Activity.RESULT_OK,grant))
            projection=capture
            capture.registerCallback(callback,main)
            display=checkNotNull(capture.createVirtualDisplay("Android Agent",width,height,
                resources.displayMetrics.densityDpi,DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,media.surface,null,main))
            media.start()
            startedAt=SystemClock.elapsedRealtime()
            if(RecordingSession.paused) pause(true)
            main.postDelayed(checkSpace,2000)
            RecordingSession.update()
        } catch(_:Exception) {interrupted()}
        return START_NOT_STICKY
    }

    fun mark(step:Int):Long? {
        if(ending || startedAt==0L || pausedAt!=0L || RecordingSession.id!=token) return null
        val ms=SystemClock.elapsedRealtime()-startedAt-pausedMs
        markers.put(JSONObject().put("step",step).put("ms",ms))
        return ms
    }

    fun pause(value:Boolean) {
        if(value && pausedAt==0L) {
            recorder?.pause()
            pausedAt=SystemClock.elapsedRealtime()
        } else if(!value && pausedAt!=0L) {
            recorder?.resume()
            pausedMs+=SystemClock.elapsedRealtime()-pausedAt
            pausedAt=0L
        }
    }

    private fun interrupted() {
        if(ending) return
        if(token!=null && token==RecordingSession.id) RecordingSession.finish(false)
        else end(true)
    }

    fun end(discard:Boolean) {
        if(ending) return
        ending=true
        active=null
        main.removeCallbacksAndMessages(null)
        runCatching {projection?.unregisterCallback(callback)}
        val valid=startedAt>0 && runCatching {recorder?.stop()}.isSuccess
        runCatching {display?.release()}
        runCatching {recorder?.release()}
        runCatching {projection?.stop()}
        val file=partial
        val saved=runCatching {
            if(discard || !valid || file==null || file.length()==0L) false
            else {
                val clip=File(file.parentFile,file.nameWithoutExtension+".mp4")
                check(file.renameTo(clip))
                RecordingFiles.markers(clip).writeText(markers.toString())
                true
            }
        }.getOrDefault(false)
        file?.delete()
        if(!discard) Toast.makeText(this,if(saved) R.string.rec_video_saved else R.string.rec_video_error,Toast.LENGTH_LONG).show()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        if(!ending && active===this) interrupted()
        super.onDestroy()
    }
}
