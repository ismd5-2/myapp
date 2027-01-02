package com.ismd5.agent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

/** All lifecycle changes and overlay operations are serialized on the main thread. */
object RecordingSession {
    private const val CHANNEL="agent-recorder"
    private const val NOTICE=302
    private val main=Handler(Looper.getMainLooper())
    private lateinit var app:android.app.Application
    private var overlay:RecorderOverlay?=null
    private var deadline=0L
    private var onClosed:((String)->Unit)?=null
    private var actions=0
    @Volatile var id:String?=null
        private set
    @Volatile var consentVisible=false
    @Volatile var remote=false
        private set
    var paused=false
        private set
    var draft:JSONObject?=null
        private set
    var changed:(()->Unit)?=null

    fun ready(context:Context):Boolean {
        val manager=context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL,context.getString(R.string.quick_record),
            NotificationManager.IMPORTANCE_LOW))
        return manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(CHANNEL)?.importance!=NotificationManager.IMPORTANCE_NONE
    }

    fun notification(context:Context,title:Int,detail:Int):Notification {
        val launch=PendingIntent.getActivity(context,NOTICE,Intent(context,RecorderActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(context,CHANNEL).setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle(context.getString(title)).setContentText(context.getString(detail))
            .setContentIntent(launch).setOngoing(true).setOnlyAlertOnce(true).build()
    }

    fun update() {
        if(id!=null) {
            val title=if(remote) R.string.rec_remote else R.string.local_record_running
            val detail=when {
                paused -> R.string.rec_resume
                VideoCaptureService.active!=null -> R.string.rec_video_running
                else -> R.string.local_record_notice
            }
            app.getSystemService(NotificationManager::class.java).notify(NOTICE,notification(app,title,detail))
            overlay?.render()
        }
        changed?.invoke()
    }

    private val timer=object:Runnable {
        override fun run() {
            if(id==null) return
            val manager=app.getSystemService(NotificationManager::class.java)
            if(!manager.areNotificationsEnabled() ||
                manager.getNotificationChannel(CHANNEL)?.importance==NotificationManager.IMPORTANCE_NONE ||
                (remote && SystemClock.elapsedRealtime()>=deadline) ||
                (!remote && AgentAccessibilityService.active==null)) {
                finish(false)
                return
            }
            overlay?.render()
            main.postDelayed(this,1000)
        }
    }

    private fun start(context:Context,token:String,isRemote:Boolean) {
        app=context.applicationContext as android.app.Application
        id=token
        remote=isRemote
        actions=0
        paused=false
        deadline=SystemClock.elapsedRealtime()+65_000L
        update()
        main.postDelayed(timer,1000)
    }

    fun beginLocal(context:Context):Boolean {
        val service=AgentAccessibilityService.active ?: return false
        if(id!=null || draft!=null || !ready(context) || !LocalActionRecorder.start(context)) return false
        return try {
            overlay=RecorderOverlay(service)
            start(context,UUID.randomUUID().toString(),false)
            true
        } catch(_:Exception) {
            overlay?.close()
            overlay=null
            id=null
            LocalActionRecorder.cancel()
            false
        }
    }

    // Called from the serialized command worker. Never queue a start past loss of the connection.
    fun command(context:Context,token:String,name:String,connected:()->Boolean,closed:(String)->Unit):Boolean {
        val task=FutureTask {
            if(!connected()) false
            else if(name=="record_begin") {
                if(id!=null || !ready(context) || !AutomationGate.recordBegin(token)) false
                else {
                    onClosed=closed
                    try {
                        start(context,token,true)
                        true
                    } catch(_:Exception) {
                        finish(true,false)
                        false
                    }
                }
            } else if(id!=token || !remote) false
            else when(name) {
                "record_pause","record_resume" -> pause(name=="record_pause")
                "record_stop","record_cancel" -> {finish(name=="record_cancel",false);true}
                else -> false
            }
        }
        main.post(task)
        return try {task.get(5,TimeUnit.SECONDS)} finally {task.cancel(false)}
    }

    fun renew(token:String) { main.post {
        if(remote && id==token) deadline=SystemClock.elapsedRealtime()+65_000L
    } }
    fun disconnect(token:String?=id) { main.post {
        if(token!=null && remote && id==token) finish(false,false)
    } }
    fun confirmed(token:String) { main.post {
        if(remote && id==token && !paused) {
            actions++
            VideoCaptureService.active?.mark(actions)
        }
    } }

    fun pause(value:Boolean):Boolean {
        if(id==null) return false
        if(paused==value) return true
        try { VideoCaptureService.active?.pause(value) }
        catch(_:Exception) {finish(false);return false}
        if(!remote) LocalActionRecorder.pause(value)
        paused=value
        update()
        return true
    }

    fun review(context:Context) {
        context.startActivity(Intent(context,LocalToolsActivity::class.java).putExtra("page","scripts")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
    }
    fun takeDraft(value:JSONObject) { if(draft===value) draft=null }

    fun finish(discard:Boolean,notifyRemote:Boolean=true) {
        val token=id ?: return
        id=null
        main.removeCallbacks(timer)
        overlay?.close()
        overlay=null
        val wasRemote=remote
        remote=false
        paused=false
        val callback=onClosed
        onClosed=null
        app.getSystemService(NotificationManager::class.java).cancel(NOTICE)
        VideoCaptureService.active?.end(discard)
        if(wasRemote) {
            AutomationGate.recordEnd(token)
            if(notifyRemote) callback?.invoke(token)
        } else if(discard) LocalActionRecorder.cancel()
        else {
            val script=LocalActionRecorder.stop(app.getString(R.string.local_record_name)+" "+System.currentTimeMillis())
            if(script.getJSONArray("steps").length()>0) {
                draft=script
                Toast.makeText(app,R.string.rec_stopped,Toast.LENGTH_LONG).show()
                runCatching {review(app)}
            } else Toast.makeText(app,R.string.local_record_empty,Toast.LENGTH_LONG).show()
        }
        changed?.invoke()
    }
}

private class RecorderOverlay(private val service:AgentAccessibilityService) {
    private val wm=service.getSystemService(WindowManager::class.java)
    private val layout=WindowManager.LayoutParams(-2,-2,WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_SECURE,PixelFormat.TRANSLUCENT)
    private val bar=LinearLayout(service)
    private fun dp(n:Int)=(n*service.resources.displayMetrics.density).toInt()
    private fun control(label:Int,action:()->Unit)=TextView(service).apply {
        contentDescription=service.getString(label)
        textSize=13f
        gravity=Gravity.CENTER
        setTextColor(Color.WHITE)
        minWidth=dp(48)
        minHeight=dp(48)
        setPadding(dp(6),0,dp(6),0)
        setOnClickListener {action()}
        bar.addView(this)
    }
    private fun open(discard:Boolean) {
        service.startActivity(Intent(service,RecorderActivity::class.java)
            .putExtra("discard",discard).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    private val status=control(R.string.rec_overlay) {open(false)}
    private val pause=control(R.string.rec_pause) {RecordingSession.pause(!RecordingSession.paused)}
    private var warned=false
    init {
        layout.gravity=Gravity.TOP or Gravity.START
        layout.y=dp(96)
        bar.background=GradientDrawable().apply {setColor(Color.rgb(32,32,44));cornerRadius=dp(24).toFloat()}
        control(R.string.rec_stop) {RecordingSession.finish(false)}.apply {text="■";textSize=20f;setTextColor(0xffff8d92.toInt())}
        control(R.string.local_record_cancel) {open(true)}.apply {text="×";textSize=22f}
        var dx=0f
        var dy=0f
        var moved=false
        status.setOnTouchListener {view,event->
            when(event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {dx=event.rawX-layout.x;dy=event.rawY-layout.y;moved=false}
                MotionEvent.ACTION_MOVE -> {
                    val bounds=wm.currentWindowMetrics.bounds
                    layout.x=(event.rawX-dx).toInt().coerceIn(0,maxOf(0,bounds.width()-bar.width))
                    layout.y=(event.rawY-dy).toInt().coerceIn(0,maxOf(0,bounds.height()-bar.height))
                    wm.updateViewLayout(bar,layout)
                    moved=true
                }
                MotionEvent.ACTION_UP -> if(!moved) view.performClick()
            }
            true
        }
        wm.addView(bar,layout)
    }
    fun render() {
        val count=LocalActionRecorder.size()
        val seconds=LocalActionRecorder.elapsed()/1000
        val mode=if(VideoCaptureService.active!=null) service.getString(R.string.rec_video_badge) else "●"
        status.text=service.getString(R.string.rec_counter,mode,seconds/60,seconds%60,count)
        status.setTextColor(if(RecordingSession.paused) Color.LTGRAY else 0xffffa4a4.toInt())
        status.contentDescription=mode+" · "+service.getString(R.string.rec_status,count)
        pause.text=if(RecordingSession.paused) "▶" else "Ⅱ"
        pause.contentDescription=service.getString(if(RecordingSession.paused) R.string.rec_resume else R.string.rec_pause)
        if(count>=180 && !warned) {
            warned=true
            Toast.makeText(service,R.string.rec_limit,Toast.LENGTH_LONG).show()
        }
    }
    fun close() {runCatching {wm.removeViewImmediate(bar)}}
}
