package com.ismd5.agent

import android.inputmethodservice.InputMethodService
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.inputmethod.EditorInfo
import android.widget.Button
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class AgentIme:InputMethodService() {
    private var inputStarted=false
    companion object {
        @Volatile private var active:AgentIme?=null
        fun commit(text:String) {
            check(Looper.myLooper()!=Looper.getMainLooper())
            val done=CountDownLatch(1);val closed=AtomicBoolean(false)
            val handler=Handler(Looper.getMainLooper());val deadline=SystemClock.uptimeMillis()+2200
            var error="INPUT_NOT_FOCUSED"
            val attempt=object:Runnable {
                override fun run() {
                    if(closed.get()) return
                    if(SystemClock.uptimeMillis()>=deadline) {closed.set(true);done.countDown();return}
                    val ime=active
                    val connection=if(ime?.inputStarted==true) ime.currentInputConnection else null
                    if(connection==null) {handler.postDelayed(this,60);return}
                    if(!closed.compareAndSet(false,true)) return
                    try {error=if(connection.commitText(text,1)) "" else "INPUT_REJECTED"}
                    catch(_:Exception) {error="INPUT_RESULT_UNKNOWN"} finally {done.countDown()}
                }
            }
            handler.post(attempt)
            val finished=try {done.await(3,TimeUnit.SECONDS)}
                catch(_:InterruptedException) {Thread.currentThread().interrupt();error("INPUT_RESULT_UNKNOWN")}
                finally {closed.set(true);handler.removeCallbacks(attempt)}
            check(finished) {"INPUT_RESULT_UNKNOWN"};check(error.isEmpty()) {error}
        }
    }
    override fun onCreate() {super.onCreate();active=this}
    override fun onStartInput(info:EditorInfo?,restarting:Boolean) {super.onStartInput(info,restarting);inputStarted=info!=null}
    override fun onFinishInput() {inputStarted=false;super.onFinishInput()}
    override fun onCreateInputView()=Button(this).apply {text=getString(R.string.switch_keyboard);setOnClickListener {(getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager).showInputMethodPicker()}}
    override fun onDestroy() {inputStarted=false;if(active===this) active=null;super.onDestroy()}
}
