package com.ismd5.agent

import android.app.NotificationManager
import android.content.Context
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.Switch
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.util.concurrent.CancellationException

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35],qualifiers="vi-w320dp-h740dp-xhdpi")
class RecorderSessionTest {
    private val context:Context get()=RuntimeEnvironment.getApplication()
    @After fun clean() {
        RecordingSession.finish(true)
        LocalActionRecorder.cancel()
        AutomationGate.reset()
    }

    @Test fun onlyMatchingRecorderMayEnterAndCannotUnlockAnInFlightCommand() {
        assertTrue(AutomationGate.recordBegin("a"))
        assertFalse(AutomationGate.adminBegin())
        assertFalse(AutomationGate.localAcquire())
        assertFalse(AutomationGate.remoteEnter("b"))
        assertFalse(AutomationGate.remoteEnter())
        assertTrue(AutomationGate.remoteEnter("a"))
        AutomationGate.recordEnd("b")
        assertEquals("recorder",AutomationGate.current())
        AutomationGate.recordEnd("a")
        assertFalse(AutomationGate.localAcquire())
        AutomationGate.remoteExit()
        assertTrue(AutomationGate.localAcquire())
        assertFalse(AutomationGate.recordBegin("a"))
    }

    @Test fun adaptiveStreamWaitsForDisplayAndIgnoresStaleAcknowledgements() {
        val stream=AdaptiveFrames()
        repeat(6) {
            val seq=stream.sent(500L*it,it)
            assertEquals(Int.MAX_VALUE,stream.delay(500L*it+20))
            stream.displayed(seq,500L*it+60,true)
        }
        assertEquals(480,stream.width())
        val seq=stream.sent(4000,99)
        assertEquals(280,stream.delay(6500))
        val next=stream.sent(6550,99)
        stream.displayed(seq,6600,true)
        assertEquals(Int.MAX_VALUE,stream.delay(6610))
        stream.displayed(next,7010,true)
        assertEquals(320,stream.width())
        repeat(5) {
            val start=8000L+it*300
            stream.displayed(stream.sent(start,99),start+45,true)
        }
        assertTrue(stream.delay(10000)>=650)
        stream.wake()
        assertTrue(stream.delay(10000)<650)
    }

    @Test fun aSlowDisplayLimitsThroughputUntilTheConnectionIsReset() {
        val stream=AdaptiveFrames()
        val seq=stream.sent(100,1,42000)
        stream.displayed(seq,450,true)
        assertEquals(420,stream.delay(451))
        stream.reset()
        assertEquals(280,stream.delay(452))
    }

    @Test fun pausedRecordingDoesNotCountTimeOrReleaseGate() {
        shadowOf(context.getSystemService(NotificationManager::class.java)).setNotificationsEnabled(true)
        assertTrue(LocalActionRecorder.start(context))
        SystemClock.sleep(100)
        LocalActionRecorder.pause(true)
        val frozen=LocalActionRecorder.elapsed()
        SystemClock.sleep(3000)
        assertEquals(frozen,LocalActionRecorder.elapsed())
        assertFalse(AutomationGate.remoteEnter())
        LocalActionRecorder.pause(false)
        SystemClock.sleep(200)
        assertEquals(frozen+200,LocalActionRecorder.elapsed())
        assertEquals(0,LocalActionRecorder.stop("test").getJSONArray("steps").length())
        assertEquals("idle",AutomationGate.current())
    }

    @Test fun preflightDefaultsToScriptOnlyAndCreatesNoClip() {
        fun all(v:View):List<View> = listOf(v)+if(v is ViewGroup)
            (0 until v.childCount).flatMap {all(v.getChildAt(it))} else emptyList()
        val activity=Robolectric.buildActivity(RecorderActivity::class.java).setup()
        val root=activity.get().findViewById<ViewGroup>(android.R.id.content)
        assertFalse(all(root).filterIsInstance<Switch>().single().isChecked)
        assertNull(VideoCaptureService.active)
        assertTrue(RecordingFiles.clips(context).isEmpty())
        assertFalse(RecordingSession.beginLocal(context))
        assertEquals("idle",AutomationGate.current())
        activity.pause().stop().destroy()
    }

    @Test fun videoLibraryOnlyListsCompletedFilesAndDeletesPairedMarkers() {
        val root=RecordingFiles.root(context)
        val clip=File(root,"demo.mp4").apply {writeText("fixture")}
        val partial=File(root,"incomplete.part").apply {writeText("interrupted")}
        val markers=RecordingFiles.markers(clip).apply {writeText("[]")}
        assertEquals(listOf(clip),RecordingFiles.clips(context))
        assertTrue(RecordingFiles.delete(clip))
        assertFalse(markers.exists())
        assertFalse(clip.exists())
        assertTrue(partial.delete())
    }

    @Test fun reorderAndPreviewPreserveCoordinatesAndLimits() {
        val tap=JSONObject("""{"type":"tap","x":15,"y":92,"videoAtMs":300}""")
        val steps=JSONArray().put(tap).put(JSONObject("""{"type":"wait","ms":90}""")).put(JSONObject("""{"type":"back"}"""))
        StepEditor.reorder(steps,0,2)
        assertSame(tap,steps.get(2))
        assertEquals("wait",steps.getJSONObject(0).getString("type"))
        StepEditor.reorder(steps,2,0)
        val preview=LocalAutomation.validate(StepEditor.singleStep(steps.getJSONObject(0)))
        assertEquals(1,preview.getJSONArray("steps").length())
        assertEquals(1,preview.getInt("repeat"))
        tap.put("x",12001)
        assertThrows(IllegalArgumentException::class.java) {LocalAutomation.validate(preview)}
        tap.put("x",123)
        assertThrows(IllegalArgumentException::class.java) {LocalAutomation.validate(preview.put("onError","retry"))}
    }

    @Test fun missingConditionsAndFailedStepsDoNotReplay() {
        val calls=mutableListOf<Int>()
        val control=object:IUiShell.Stub() {
            override fun dumpUi()="""<hierarchy><node resource-id="demo:id/yes" enabled="true" bounds="[2,2][40,50]" /></hierarchy>"""
            override fun capture()="{}"
            override fun captureSized(maxWidth:Int)=capture()
            override fun captureForOcr()="{}"
            override fun tap(x:Int,y:Int)=""
            override fun swipe(x1:Int,y1:Int,x2:Int,y2:Int,durationMs:Int)=""
            override fun keyEvent(keyCode:Int):String {
                calls.add(keyCode)
                if(keyCode==3) error("failed")
                return ""
            }
            override fun diagnoseApp(packageName:String)="{}"
            override fun launchApp(packageName:String)="{}"
            override fun shellUid()=2000
            override fun selectAgentIme()=error("IME_SWITCH_DISABLED")
            override fun destroy() {}
        }
        val script=JSONObject("""{"name":"demo","repeat":1,"onError":"ask","steps":[
            {"type":"home","ifResourceId":"demo:id/no"},{"type":"home","ifResourceId":"demo:id/yes"},{"type":"back"}]}""")
        val skipped=mutableListOf<Int>()
        assertEquals(1,LocalAutomation.run(script,control,{false},{},confirmSkip={it==2},skipped={skipped.add(it)}))
        assertEquals(listOf(1,2),skipped)
        assertEquals(listOf(3,4),calls)
        assertThrows(CancellationException::class.java) {
            LocalAutomation.run(script.put("repeat","forever"),control,{calls.size>2},{})
        }
        assertEquals(listOf(3,4,3),calls)
    }
}
