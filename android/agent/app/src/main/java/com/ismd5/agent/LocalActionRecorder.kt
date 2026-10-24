package com.ismd5.agent

import android.graphics.Rect
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.view.inputmethod.InputMethodManager
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent
import org.json.JSONArray
import org.json.JSONObject

/**
 * Explicit, on-device-only demonstration recording. Captures screen coordinates,
 * never text, typed values, screenshots, window content, or accessibility tree.
 * Requires enabled Accessibility and the exclusive local automation gate.
 */
object LocalActionRecorder {
    private val events = mutableListOf<JSONObject>()
    private var startedAt = 0L
    private var lastAt = 0L
    private var lastKey = ""
    private var application:Context?=null
    private var keyboardPackages:Set<String> = emptySet()
    private fun announce() {
        val context=application ?: return
        val manager=context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("agent-recorder",
            context.getString(R.string.local_record_title),NotificationManager.IMPORTANCE_LOW))
        val intent=Intent(context,LocalToolsActivity::class.java).putExtra("page","scripts")
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pending=PendingIntent.getActivity(context,302,intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        manager.notify(302,NotificationCompat.Builder(context,"agent-recorder")
            .setSmallIcon(R.drawable.ic_agent)
            .setContentTitle(context.getString(R.string.local_record_running))
            .setContentText(context.getString(R.string.local_record_notice))
            .setContentIntent(pending).setOngoing(true).setOnlyAlertOnce(true).build())
    }
    private fun dismiss() {
        application?.getSystemService(NotificationManager::class.java)?.cancel(302)
        application=null
    }
    @Synchronized fun isRecording():Boolean = startedAt>0
    @Synchronized fun start(context:Context):Boolean {
        if (startedAt>0 || !AutomationGate.localAcquire()) return false
        val manager=context.getSystemService(NotificationManager::class.java)
        if(!manager.areNotificationsEnabled()) {
            AutomationGate.localRelease()
            return false
        }
        keyboardPackages=context.getSystemService(InputMethodManager::class.java)
            .inputMethodList.map {it.packageName}.toSet()
        events.clear()
        startedAt=SystemClock.elapsedRealtime()
        lastAt=0;lastKey=""
        application=context.applicationContext
        announce()
        return true
    }
    @Synchronized fun stop(name:String):JSONObject {
        check(startedAt>0) {"Recording not started"}
        startedAt=0
        dismiss()
        AutomationGate.localRelease()
        return JSONObject().put("name",name.take(80).ifBlank {"Recorded flow"})
            .put("repeat",1).put("steps",JSONArray().also {arr->events.forEach {arr.put(it)}})
    }
    @Synchronized fun cancel() {
        if(startedAt>0) AutomationGate.localRelease()
        startedAt=0;events.clear();lastKey=""
        dismiss()
    }
    @Synchronized fun size():Int=events.size
    @Synchronized fun accept(event:AccessibilityEvent?) {
        if(startedAt==0L || event==null || events.size>=200) return
        val sourcePackage=event.packageName?.toString().orEmpty()
        if(sourcePackage=="com.ismd5.agent" || sourcePackage in keyboardPackages) return
        val type=event.eventType
        if(type!=AccessibilityEvent.TYPE_VIEW_CLICKED &&
           type!=AccessibilityEvent.TYPE_VIEW_SCROLLED) return
        val source=event.source ?: return
        try {
            if (!source.isVisibleToUser || source.isPassword || source.isEditable) return
            val bounds=Rect().also {source.getBoundsInScreen(it)}
            if(bounds.width()<2 || bounds.height()<2 ||
                bounds.left<0 || bounds.top<0 || bounds.right>12000 || bounds.bottom>12000) return
            val now=SystemClock.elapsedRealtime()
            val step=when(type) {
                AccessibilityEvent.TYPE_VIEW_CLICKED -> JSONObject().put("type","tap")
                    .put("x",bounds.centerX()).put("y",bounds.centerY())
                AccessibilityEvent.TYPE_VIEW_SCROLLED -> {
                    val delta=event.scrollDeltaY
                    if(delta==0) return
                    val distance=(bounds.height()/3).coerceIn(80,600)
                    val center=bounds.centerY()
                    val up=delta>0
                    JSONObject().put("type","swipe").put("x1",bounds.centerX())
                        .put("y1",center+(if(up) distance/2 else -distance/2))
                        .put("x2",bounds.centerX())
                        .put("y2",center+(if(up) -distance/2 else distance/2))
                        .put("durationMs",350)
                }
                else -> return
            }
            val key=step.toString()
            if(key==lastKey && now-lastAt<600) return
            if(type==AccessibilityEvent.TYPE_VIEW_SCROLLED && now-lastAt<400) return
            // Preserve meaningful pauses, but do not record personal text.
            val gap=if(lastAt>0) now-lastAt else 0
            if(gap in 900..15000 && events.size<199)
                events.add(JSONObject().put("type","wait").put("ms",gap.toInt()))
            events.add(step);lastAt=now;lastKey=key
        } finally {source.recycle()}
    }
}
