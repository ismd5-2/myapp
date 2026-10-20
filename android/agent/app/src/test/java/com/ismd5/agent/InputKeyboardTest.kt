package com.ismd5.agent

import android.accessibilityservice.InputMethod
import android.os.Looper
import android.provider.Settings
import android.view.inputmethod.TextAttribute
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.LooperMode
import org.robolectric.util.ReflectionHelpers
import java.util.concurrent.atomic.AtomicReference

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34],shadows=[InputKeyboardTest.MethodShadow::class,InputKeyboardTest.ConnectionShadow::class])
@LooperMode(LooperMode.Mode.PAUSED)
class InputKeyboardTest {
    @Implements(InputMethod::class)
    class MethodShadow {
        companion object {var connection:InputMethod.AccessibilityInputConnection?=null}
        @Implementation fun getCurrentInputConnection()=connection
    }
    @Implements(InputMethod.AccessibilityInputConnection::class)
    class ConnectionShadow {
        companion object {val commits=mutableListOf<String>();var fail=false}
        @Implementation fun commitText(text:CharSequence,position:Int,attribute:TextAttribute?) {
            commits.add(text.toString())
            if(fail) throw IllegalStateException("uncertain delivery")
        }
    }
    private fun input(service:AgentAccessibilityService,text:String):Throwable? {
        val failure=AtomicReference<Throwable?>()
        val thread=Thread {try {assertTrue(service.insertText(text))} catch(e:Throwable) {failure.set(e)}}
        thread.start()
        repeat(100) {if(thread.isAlive) {Thread.sleep(5);shadowOf(Looper.getMainLooper()).idle()}}
        thread.join(3500);assertFalse(thread.isAlive)
        return failure.get()
    }
    @org.junit.Before fun reset() {ConnectionShadow.commits.clear();ConnectionShadow.fail=false}
    @org.junit.After fun clear() {MethodShadow.connection=null}
    @Test fun unicodeIsCommittedOnceWithEveryBackendAndSystemKeyboardStaysSelected() {
        val controller=Robolectric.buildService(AgentAccessibilityService::class.java).create();val service=controller.get()
        val method=InputMethod(service)
        val constructor=InputMethod.AccessibilityInputConnection::class.java.declaredConstructors.first {it.parameterTypes.firstOrNull()==InputMethod::class.java}.apply {isAccessible=true}
        MethodShadow.connection=constructor.newInstance(*constructor.parameterTypes.map {if(it==InputMethod::class.java) method else null}.toTypedArray()) as InputMethod.AccessibilityInputConnection
        ReflectionHelpers.setField(service,"mInputMethod",method)
        val keyboard="com.example.keyboard/.Keyboard"
        Settings.Secure.putString(service.contentResolver,Settings.Secure.DEFAULT_INPUT_METHOD,keyboard)
        val prefs=AgentControlPrefs(service);prefs.control=true
        for(mode in ControlMode.entries) {
            prefs.mode=mode
            assertNull(input(service,"Tiếng Việt 👋"))
            assertEquals(keyboard,Settings.Secure.getString(service.contentResolver,Settings.Secure.DEFAULT_INPUT_METHOD))
        }
        assertEquals(listOf("Tiếng Việt 👋","Tiếng Việt 👋","Tiếng Việt 👋"),ConnectionShadow.commits)
        ConnectionShadow.fail=true
        assertEquals("INPUT_RESULT_UNKNOWN",input(service,"once")?.message)
        assertEquals(1,ConnectionShadow.commits.count {it=="once"})
        prefs.control=false
        assertEquals("CONTROL_DISABLED",input(service,"forbidden")?.message)
        assertEquals(4,ConnectionShadow.commits.size)
        controller.destroy()
    }
    @Test fun aTimedOutQueuedEditCannotCommitWhenTheMainThreadResumes() {
        val controller=Robolectric.buildService(AgentAccessibilityService::class.java).create();val service=controller.get()
        AgentControlPrefs(service).apply {control=true;mode=ControlMode.EXTERNAL}
        val failure=AtomicReference<Throwable?>()
        val thread=Thread {try {service.insertText("late")} catch(e:Throwable) {failure.set(e)}}
        thread.start();thread.join(3500);assertFalse(thread.isAlive)
        assertEquals("ACCESSIBILITY_TIMEOUT",failure.get()?.message)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(ConnectionShadow.commits.isEmpty())
        controller.destroy()
    }
}
