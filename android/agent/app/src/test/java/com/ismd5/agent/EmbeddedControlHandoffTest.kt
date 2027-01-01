package com.ismd5.agent

import android.os.Binder
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34])
@LooperMode(LooperMode.Mode.PAUSED)
class EmbeddedControlHandoffTest {
    private fun ui(uid:Int=2000)=object:IUiShell.Stub() {
        override fun dumpUi()="<hierarchy/>"
        override fun capture()="{}"
        override fun captureSized(maxWidth:Int)=capture()
        override fun captureForOcr()="{}"
        override fun tap(x:Int,y:Int)=""
        override fun swipe(x1:Int,y1:Int,x2:Int,y2:Int,durationMs:Int)=""
        override fun keyEvent(keyCode:Int)=""
        override fun diagnoseApp(packageName:String)="{}"
        override fun launchApp(packageName:String)="{}"
        override fun shellUid()=uid
        override fun selectAgentIme()=error("IME_SWITCH_DISABLED")
        override fun destroy() {}
    }
    @Test fun embeddedCommandsUseVerifiedHandoffWithoutSdkUserServiceConnection() {
        EmbeddedAdb.stop()
        val prefs=AgentControlPrefs(RuntimeEnvironment.getApplication())
        prefs.mode=ControlMode.EMBEDDED;prefs.control=true
        val remote=ui()
        EmbeddedAdb.received(Binder(),remote.asBinder())
        val controller=Robolectric.buildService(AgentService::class.java).create()
        try {
            val service=controller.get()
            val shell=AgentService::class.java.getDeclaredField("shell").apply {isAccessible=true}
            assertNull(shell.get(service))
            val active=AgentService::class.java.getDeclaredMethod("activeControl").apply {isAccessible=true}
            assertSame(remote,active.invoke(service))
            val activityController=Robolectric.buildActivity(MainActivity::class.java).setup()
            try {
                val ready=MainActivity::class.java.getDeclaredMethod("controlReady").apply {isAccessible=true}
                assertEquals(true,ready.invoke(activityController.get()))
            } finally {activityController.pause().stop().destroy()}
            assertThrows(IllegalStateException::class.java) {
                EmbeddedAdb.received(Binder(),remote.asBinder(),"stale-start")
            }
            assertEquals("<hierarchy/>",(active.invoke(service) as IUiShell).dumpUi())
            prefs.control=false
            assertNull(active.invoke(service))
            prefs.control=true;prefs.mode=ControlMode.EXTERNAL
            assertNull(active.invoke(service))
        } finally {
            prefs.control=false
            controller.destroy()
            EmbeddedAdb.stop()
        }
        assertNull(EmbeddedAdb.control())
        assertFalse(EmbeddedAdb.attached)
    }
    @Test fun nonShellHandoffCannotReportReady() {
        EmbeddedAdb.stop()
        assertThrows(IllegalStateException::class.java) {EmbeddedAdb.received(Binder(),ui(10000).asBinder())}
        assertFalse(EmbeddedAdb.attached)
        assertNull(EmbeddedAdb.control())
    }
}
