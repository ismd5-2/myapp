package com.ismd5.agent

import android.content.Intent
import android.view.View
import android.widget.LinearLayout
import android.widget.TabHost
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35],shadows=[NativeTabHostShadow::class,NativeTabSpecShadow::class])
class AgentPostmanWorkspaceTest {
    @Test fun templateDelimitersAndLiteralReplacementArePortable() {
        val vars=JSONObject().put("token","a$\\b").put("base_url","https://example.test")
        assertEquals("https://example.test/a$\\b/a$\\b",
            LocalApiClient.substitute("{{base_url}}/{{token}}/{{token}}",vars))
        assertEquals("plain {} {x} {{bad-name}}",LocalApiClient.substitute("plain {} {x} {{bad-name}}",vars))
        assertThrows(IllegalArgumentException::class.java) {
            LocalApiClient.substitute("{{missing}}",vars)
        }
    }
    @Test fun sendsJsonArraysAndReportsResponseBytes() {
        val server=MockWebServer().apply {
            enqueue(MockResponse().setBody("[{\"ok\":true}]").setHeader("Content-Type","application/json"))
            start()
        }
        try {
            val response=LocalApiClient.execute(JSONObject().put("method","POST")
                .put("url",server.url("/items").toString()).put("bodyMode","json")
                .put("body","[{\"name\":\"coffee\"}]"))
            assertEquals("[{\"name\":\"coffee\"}]",server.takeRequest().body.readUtf8())
            assertEquals(13L,response.getLong("sizeBytes"))
        } finally {server.shutdown()}
        assertThrows(IllegalArgumentException::class.java) {LocalApiClient.validateJson("42")}
        assertThrows(IllegalArgumentException::class.java) {LocalApiClient.validateJson("{} trailing")}
    }
    @Test fun nativeTabsDisplayOnlySelectedPanelAndRetainEdits() {
        val controller=Robolectric.buildActivity(android.app.Activity::class.java).setup()
        try {
            val activity=controller.get()
            val ui=AgentUi(activity)
            val host=LinearLayout(activity)
            activity.setContentView(host)
            val tabs=LocalApiTabs(ui,host,listOf(R.string.local_tab_params,R.string.local_tab_body))
            val field=ui.field(tabs.panels[0],"Key","",1)
            field.setText("preserved")
            tabs.tabs.currentTab=1
            assertEquals(View.GONE,tabs.panels[0].visibility)
            assertEquals(View.VISIBLE,tabs.panels[1].visibility)
            tabs.tabs.currentTab=0
            assertEquals("preserved",field.text.toString())
        } finally {controller.pause().stop().destroy()}
    }
    @Test fun sharedFooterKeepsSeparateAutomationAndPostmanDestinations() {
        val controller=Robolectric.buildActivity(LocalToolsActivity::class.java,
            Intent().putExtra("page","api")).setup()
        try {
            val activity=controller.get()
            val root=activity.findViewById<android.widget.FrameLayout>(android.R.id.content).getChildAt(0) as LinearLayout
            val footer=root.getChildAt(root.childCount-1) as LinearLayout
            assertEquals(activity.getString(R.string.local_footer_postman),footer.getChildAt(3).contentDescription)
            assertEquals(activity.getString(R.string.local_footer_automation),footer.getChildAt(2).contentDescription)
            assertEquals(5,footer.childCount)
            assertEquals(activity.getString(R.string.nav_more),footer.getChildAt(4).contentDescription)
            footer.getChildAt(2).performClick()
            footer.getChildAt(3).performClick()
            assertTrue(footer.getChildAt(3).isClickable)
        } finally {controller.pause().stop().destroy()}
    }
    private fun descendants(view:View):List<View> = listOf(view)+
        if(view is android.view.ViewGroup) (0 until view.childCount).flatMap {descendants(view.getChildAt(it))}
        else emptyList()
    private fun renderWorkspace(label:String,width:Int) {
        val controller=Robolectric.buildActivity(LocalToolsActivity::class.java).setup()
        try {
            val activity=controller.get()
            val root=activity.findViewById<android.view.ViewGroup>(android.R.id.content)
            val ui=AgentUi(activity)
            root.measure(View.MeasureSpec.makeMeasureSpec(ui.dp(width),View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(ui.dp(850),View.MeasureSpec.EXACTLY))
            root.layout(0,0,ui.dp(width),ui.dp(850))
            val tabHosts=descendants(root).filterIsInstance<TabHost>()
            assertEquals(2,tabHosts.size)
            for(index in 0..5) {
                tabHosts[0].currentTab=index
                root.measure(View.MeasureSpec.makeMeasureSpec(ui.dp(width),View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(ui.dp(850),View.MeasureSpec.EXACTLY))
                root.layout(0,0,ui.dp(width),ui.dp(850))
                val bitmap=android.graphics.Bitmap.createBitmap(root.width,root.height,android.graphics.Bitmap.Config.ARGB_8888)
                root.draw(android.graphics.Canvas(bitmap))
                val file=java.io.File("build/reports/agent-ui/postman-$label-$index.png")
                file.parentFile!!.mkdirs()
                file.outputStream().use {bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)}
                bitmap.recycle()
            }
            val url=descendants(root).filterIsInstance<android.widget.EditText>()
                .first {it.hint?.toString()=="https://api.example.com/v1"}
            url.setText("https://example.test/preserved")
            descendants(root).first {it.isClickable && it.contentDescription==activity.getString(R.string.local_footer_automation)}.performClick()
            descendants(root).first {it.isClickable && it.contentDescription==activity.getString(R.string.local_footer_postman)}.performClick()
            assertTrue(descendants(root).filterIsInstance<android.widget.EditText>()
                .any {it.text.toString()=="https://example.test/preserved"})
        } finally {controller.pause().stop().destroy()}
    }
    @Test @Config(qualifiers="vi-w320dp-h850dp-xhdpi")
    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    fun narrowVietnameseWorkspace() {renderWorkspace("vi-320",320)}
    @Test @Config(qualifiers="en-w390dp-h850dp-night-xhdpi")
    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    fun darkEnglishWorkspace() {renderWorkspace("en-390-night",390)}

}

// Exercise the Android TabHost implementation: Robolectric's default shadow records
// tab metadata only and never creates TabWidget children or native content views.
@org.robolectric.annotation.Implements(TabHost::class)
class NativeTabHostShadow : org.robolectric.shadows.ShadowViewGroup()

@org.robolectric.annotation.Implements(TabHost.TabSpec::class)
class NativeTabSpecShadow
