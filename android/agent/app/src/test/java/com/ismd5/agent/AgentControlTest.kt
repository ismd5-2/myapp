package com.ismd5.agent

import android.os.Bundle
import android.os.Looper
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import org.robolectric.util.ReflectionHelpers
import java.time.Duration
import java.util.concurrent.atomic.AtomicReference

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34])
@LooperMode(LooperMode.Mode.PAUSED)
class AgentControlTest {
    @Test fun imageIntervalsRoundTripAndRejectInvalidImports() {
        val base=AgentConfig("https://example.com","a".repeat(24)+"."+"b".repeat(64))
        for(ms in listOf(500,1000,2000,3000,5000,10000)) assertEquals(ms,AgentConfig.parse(base.copy(frameIntervalMs=ms).json().toString()).frameIntervalMs)
        for(value in listOf(0,499,501,10001)) assertThrows(Exception::class.java) {AgentConfig.parse(base.json().put("frameIntervalMs",value).toString())}
        assertThrows(Exception::class.java) {AgentConfig.parse(base.json().put("frameIntervalMs","500").toString())}
        val v2=base.json().put("version",2).apply {remove("frameIntervalMs");remove("controlMode")}
        assertEquals(1000,AgentConfig.parse(v2.toString()).frameIntervalMs)
    }
    @Test fun modeAndExplicitOffSurviveNewInstancesWithoutEnablingOnImport() {
        val context=org.robolectric.RuntimeEnvironment.getApplication()
        val prefs=AgentControlPrefs(context);prefs.remote=false;prefs.control=false
        prefs.mode=ControlMode.ACCESSIBILITY;prefs.frameIntervalMs=3000
        assertEquals(ControlMode.ACCESSIBILITY,AgentControlPrefs(context).mode)
        assertEquals(3000,AgentControlPrefs(context).frameIntervalMs)
        assertFalse(AgentControlPrefs(context).remote);assertFalse(AgentControlPrefs(context).control)
        prefs.remote=true;prefs.control=true
        assertTrue(AgentControlPrefs(context).remote);assertTrue(AgentControlPrefs(context).control)
        prefs.remote=false;prefs.control=false
        assertFalse(AgentControlPrefs(context).control)
    }
    @Test fun hiddenKeyboardCommitsUnicodeOnceAndClosedEditorCannotReceiveLateInput() {
        val controller=Robolectric.buildService(AgentIme::class.java).create();val ime=controller.get()
        val editor=EditText(ime);var commits=0
        val connection=object:BaseInputConnection(editor,true) {
            override fun getEditable()=editor.editableText
            override fun commitText(text:CharSequence?,newCursorPosition:Int):Boolean {commits++;return super.commitText(text,newCursorPosition)}
        }
        ReflectionHelpers.setField(ime,"mStartedInputConnection",connection)
        ime.onStartInput(EditorInfo(),false)
        assertFalse(ime.isInputViewShown)
        val failure=AtomicReference<Throwable?>()
        val thread=Thread {try {AgentIme.commit("Tiếng Việt 👋")} catch(e:Throwable) {failure.set(e)}}
        thread.start()
        repeat(100) {if(thread.isAlive) {Thread.sleep(5);shadowOf(Looper.getMainLooper()).idle()}}
        thread.join(3500);assertFalse(thread.isAlive);assertNull(failure.get())
        assertEquals("Tiếng Việt 👋",editor.text.toString());assertEquals(1,commits)
        ime.onFinishInput()
        val rejected=AtomicReference<Throwable?>()
        val pending=Thread {try {AgentIme.commit("duplicate")} catch(e:Throwable) {rejected.set(e)}}
        pending.start();Thread.sleep(20);shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(3))
        pending.join(3500);assertFalse(pending.isAlive);assertNotNull(rejected.get())
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(10));assertEquals(1,commits)
        controller.destroy()
    }
    @Test fun expiredOldLocatorUsesFreshValidationAndRejectsMovedDisabledOrAmbiguousNodes() {
        val xml="""<hierarchy><node class="Button" resource-id="app:id/action" text="Old" package="app" bounds="[0,0][100,100]" clickable="true" enabled="true"/></hierarchy>"""
        val old=UiParser.parse(xml).copy(capturedAtElapsedMs=-10000)
        assertThrows(IllegalStateException::class.java) {old.tapPosition("e1")}
        val fresh=UiParser.parse(xml.replace("Old","New"))
        assertEquals(50 to 50,fresh.revalidatedPosition(old.elements.single(),true))
        assertThrows(IllegalStateException::class.java) {fresh.revalidatedPosition(old.elements.single(),false)}
        assertThrows(IllegalStateException::class.java) {UiParser.parse(xml.replace("[0,0][100,100]","[1,0][101,100]")).revalidatedPosition(old.elements.single(),true)}
        assertThrows(IllegalStateException::class.java) {UiParser.parse(xml.replace("enabled=\"true\"","enabled=\"false\"")).revalidatedPosition(old.elements.single(),true)}
        assertThrows(IllegalStateException::class.java) {fresh.copy(elements=fresh.elements+fresh.elements.single().copy(id="e2")).revalidatedPosition(old.elements.single(),true)}
    }
    @Test fun accessibilityOffRejectsCommandsBeforeTheyReachUiThread() {
        val controller=Robolectric.buildService(AgentAccessibilityService::class.java).create()
        val prefs=AgentControlPrefs(controller.get());prefs.control=false;prefs.mode=ControlMode.ACCESSIBILITY
        assertThrows(IllegalStateException::class.java) {controller.get().control.dumpUi()}
        controller.destroy()
    }
    @Test fun embeddedProviderRefusesNormalAppUid() {
        val controller=Robolectric.buildContentProvider(EmbeddedShizukuProvider::class.java).create()
        assertThrows(IllegalStateException::class.java) {controller.get().call("attach",null,Bundle())}
        controller.shutdown()
    }
}
