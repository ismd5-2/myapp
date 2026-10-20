package com.ismd5.agent

import android.inputmethodservice.InputMethodService
import android.os.Handler
import android.os.Looper
import android.widget.Button
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Explicitly selected by the device owner. Uses InputConnection for Vietnamese/Unicode input. */
class AgentIme : InputMethodService() {
    companion object {
        @Volatile private var active: AgentIme? = null
        fun commit(text: String) {
            val done = CountDownLatch(1)
            var success = false
            Handler(Looper.getMainLooper()).post {
                try {
                    val ime = active
                    if (ime != null && ime.isInputViewShown) success = ime.currentInputConnection?.commitText(text, 1) == true
                } finally { done.countDown() }
            }
            check(done.await(3, TimeUnit.SECONDS) && success) { "Select Agent keyboard and focus an editable field" }
        }
    }
    override fun onCreate() { super.onCreate(); active = this }
    override fun onCreateInputView() = Button(this).apply { text = getString(R.string.switch_keyboard); setOnClickListener { (getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager).showInputMethodPicker() } }
    override fun onDestroy() { if (active === this) active = null; super.onDestroy() }
}
