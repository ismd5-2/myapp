package com.ismd5.agent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.Bundle
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.util.Xml
import java.io.StringWriter
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/** Enabled explicitly in Android Settings; no exported command receiver. */
class AgentAccessibilityService:AccessibilityService() {
    companion object {
        @Volatile var active:AgentAccessibilityService?=null;private set
        fun selected(service:AgentAccessibilityService):Boolean {
            val prefs=AgentControlPrefs(service)
            return prefs.control && prefs.mode==ControlMode.ACCESSIBILITY
        }
    }
    private val images=java.util.concurrent.Executors.newSingleThreadExecutor()
    private val main=Handler(Looper.getMainLooper())
    override fun onServiceConnected() {
        active=this
        if(android.os.Build.VERSION.SDK_INT>=33) serviceInfo=serviceInfo.apply {flags=flags or android.accessibilityservice.AccessibilityServiceInfo.FLAG_INPUT_METHOD_EDITOR}
        sendBroadcast(android.content.Intent(AgentService.ACTION_STATUS).setPackage(packageName))
    }
    override fun onAccessibilityEvent(event:AccessibilityEvent?) {
        if(LocalActionRecorder.isRecording()) LocalActionRecorder.accept(event)
    }
    override fun onInterrupt() {}
    override fun onDestroy() {
        if(active===this && LocalActionRecorder.isRecording()) RecordingSession.finish(false)
        if(active===this) active=null
        images.shutdown();super.onDestroy()
    }
    private fun allowed(input:Boolean=false) {check(if(input) AgentControlPrefs(this).control else selected(this)) {"CONTROL_DISABLED"}}
    private fun <T> onMain(action:Boolean=false,input:Boolean=false, task:()->T):T {
        allowed(input);check(Looper.myLooper()!=Looper.getMainLooper())
        val started=AtomicBoolean(false);val closed=AtomicBoolean(false)
        val result=AtomicReference<T>();val failure=AtomicReference<Throwable?>()
        val done=CountDownLatch(1)
        val runnable=Runnable {
            if(!closed.compareAndSet(false,true)) return@Runnable
            started.set(true)
            try {allowed(input);result.set(task())} catch(e:Throwable) {failure.set(e)} finally {done.countDown()}
        }
        main.post(runnable)
        try {
            if(!done.await(2500,TimeUnit.MILLISECONDS))
                error(if(action && started.get()) "ACTION_RESULT_UNKNOWN" else "ACCESSIBILITY_TIMEOUT")
        } catch(_:InterruptedException) {
            Thread.currentThread().interrupt()
            error(if(action && started.get()) "ACTION_RESULT_UNKNOWN" else "ACCESSIBILITY_TIMEOUT")
        } finally {closed.set(true);main.removeCallbacks(runnable)}
        failure.get()?.let {throw it}
        return result.get()
    }
    val control=object:IUiShell.Stub() {
        // Crash diagnostics are available only with an authenticated shell UID 2000 binder.
        override fun diagnoseApp(packageName:String):String=error("ADB_SHELL_REQUIRED")
        override fun launchApp(packageName:String):String=error("ADB_SHELL_REQUIRED")
        override fun shellUid()=Process.myUid()
        override fun dumpUi():String=onMain {
            val root=rootInActiveWindow ?: error("ACCESSIBILITY_NO_WINDOW")
            val out=StringWriter();val xml=Xml.newSerializer();xml.setOutput(out)
            xml.startDocument("UTF-8",true);xml.startTag("","hierarchy")
            var count=0
            fun visit(node:AccessibilityNodeInfo,depth:Int) {
                check(++count<=2500 && depth<=100) {"UI_TOO_LARGE"}
                val bounds=Rect();node.getBoundsInScreen(bounds)
                xml.startTag("","node")
                fun att(name:String,value:Any?) {xml.attribute("",name,value?.toString().orEmpty().filter {it>=' ' || it=='\n' || it=='\t'})}
                att("class",node.className);att("resource-id",node.viewIdResourceName);att("package",node.packageName)
                att("text",if(node.isPassword) "" else node.text);att("content-desc",if(node.isPassword) "" else node.contentDescription)
                att("password",node.isPassword);att("clickable",node.isClickable);att("enabled",node.isEnabled)
                att("scrollable",node.isScrollable);att("focused",node.isFocused)
                att("bounds",if(node.isVisibleToUser) "[${bounds.left.coerceAtLeast(0)},${bounds.top.coerceAtLeast(0)}][${bounds.right.coerceAtLeast(0)},${bounds.bottom.coerceAtLeast(0)}]" else "[0,0][0,0]")
                for(i in 0 until node.childCount) node.getChild(i)?.let {child -> try {visit(child,depth+1)} finally {child.recycle()}}
                xml.endTag("","node")
            }
            try {visit(root,0)} finally {root.recycle()}
            xml.endTag("","hierarchy");xml.endDocument()
            out.toString().also {check(it.toByteArray(Charsets.UTF_8).size<700000) {"UI_TOO_LARGE"}}
        }
        override fun capture():String = captureFrame(false)
        override fun captureSized(maxWidth:Int)=captureFrame(false,maxWidth)
        override fun captureForOcr():String = captureFrame(true)
        private fun captureFrame(ocr:Boolean,maxWidth:Int=480):String {
            allowed()
            val done=CountDownLatch(1);val result=AtomicReference<String?>();val failure=AtomicReference<String?>()
            takeScreenshot(Display.DEFAULT_DISPLAY,images,object:TakeScreenshotCallback {
                override fun onSuccess(screenshot:ScreenshotResult) {
                    val buffer=screenshot.hardwareBuffer
                    try {
                        val bitmap=Bitmap.wrapHardwareBuffer(buffer,screenshot.colorSpace) ?: error("CAPTURE_UNAVAILABLE")
                        try {
                            val software=bitmap.copy(Bitmap.Config.ARGB_8888,false) ?: error("CAPTURE_UNAVAILABLE")
                            try {result.set(if(ocr) FrameEncoder.encodeForOcr(software) else FrameEncoder.encode(software,maxWidth))}
                            finally {software.recycle()}
                        } finally {bitmap.recycle()}
                    } catch(_:Exception) {failure.set("CAPTURE_UNAVAILABLE")} finally {buffer.close();done.countDown()}
                }
                override fun onFailure(errorCode:Int) {failure.set("CAPTURE_UNAVAILABLE");done.countDown()}
            })
            check(done.await(2500,TimeUnit.MILLISECONDS)) {"ACCESSIBILITY_TIMEOUT"}
            failure.get()?.let {error(it)};return result.get() ?: error("CAPTURE_UNAVAILABLE")
        }
        override fun tap(x:Int,y:Int):String {require(x in 0..12000 && y in 0..12000);return gesture(x,y,x,y,50)}
        override fun swipe(x1:Int,y1:Int,x2:Int,y2:Int,durationMs:Int):String {
            require(listOf(x1,y1,x2,y2).all {it in 0..12000} && durationMs in 100..3000)
            return gesture(x1,y1,x2,y2,durationMs)
        }
        override fun keyEvent(keyCode:Int):String=onMain(true) {
            val action=when(keyCode) {3->GLOBAL_ACTION_HOME;4->GLOBAL_ACTION_BACK;187->GLOBAL_ACTION_RECENTS;else->error("INVALID_ACTION")}
            check(performGlobalAction(action)) {"ACTION_REJECTED"};""
        }
        override fun selectAgentIme():String=error("IME_NOT_SELECTED")
        override fun destroy() {}
    }
    private fun gesture(x1:Int,y1:Int,x2:Int,y2:Int,duration:Int):String {
        val done=CountDownLatch(1);val completed=AtomicBoolean(false)
        onMain(true) {
            val path=Path().apply {moveTo(x1.toFloat(),y1.toFloat());if(x1!=x2 || y1!=y2) lineTo(x2.toFloat(),y2.toFloat())}
            val gesture=GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path,0,duration.toLong())).build()
            check(dispatchGesture(gesture,object:GestureResultCallback() {
                override fun onCompleted(g:GestureDescription) {completed.set(true);done.countDown()}
                override fun onCancelled(g:GestureDescription) {done.countDown()}
            },main)) {"ACTION_REJECTED"}
        }
        check(done.await(duration+2500L,TimeUnit.MILLISECONDS) && completed.get()) {"ACTION_RESULT_UNKNOWN"}
        return ""
    }
    fun insertText(text:String):Boolean=onMain(true,true) {
        require(text.isNotEmpty() && text.length<=4000 && !text.contains('\u0000'))
        if(android.os.Build.VERSION.SDK_INT>=33) {
            val connection=inputMethod?.currentInputConnection
            if(connection!=null) {
                try {connection.commitText(text,1,null)} catch(_:Exception) {error("INPUT_RESULT_UNKNOWN")}
                return@onMain true
            }
        }
        val root=rootInActiveWindow ?: error("INPUT_NOT_FOCUSED")
        val focus=try {root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)} finally {root.recycle()}
            ?: error("INPUT_NOT_FOCUSED")
        try {
            if(!focus.isEditable || focus.isPassword || !focus.actionList.contains(AccessibilityNodeInfo.AccessibilityAction.ACTION_SET_TEXT)) return@onMain false
            val before=focus.text?.toString().orEmpty()
            val start=focus.textSelectionStart.takeIf {it in 0..before.length} ?: before.length
            val end=focus.textSelectionEnd.takeIf {it in start..before.length} ?: start
            val args=Bundle().apply {putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,before.substring(0,start)+text+before.substring(end))}
            check(focus.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,args)) {"INPUT_REJECTED"}
            true
        } finally {focus.recycle()}
    }
}
