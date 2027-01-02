package com.ismd5.notifyvn

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34],qualifiers="vi-w390dp-h844dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MorphePreviewTest {
    private fun descendants(v:View):List<View> = listOf(v)+
        if(v is ViewGroup) (0 until v.childCount).flatMap {descendants(v.getChildAt(it))} else emptyList()
    private fun render(mode:String) {
        val c=org.robolectric.RuntimeEnvironment.getApplication()
        c.getSharedPreferences("notifyvn_ui",android.content.Context.MODE_PRIVATE).edit().clear().commit()
        UiAppearance.setMode(c,mode)
        CrashReporter.clear(c)
        AppSettings.setEnabled(c,UpdateManager.AUTO_CHECK,false)
        AppSettings.setReadAll(c,false)
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get()
        assertEquals("",CrashReporter.latest(c))
        for(page in listOf("home","history","settings")) {
            activity.javaClass.getDeclaredField("currentPage").apply {isAccessible=true;set(activity,page)}
            activity.javaClass.getDeclaredMethod("renderPage").apply {isAccessible=true;invoke(activity)}
            val root=activity.findViewById<ViewGroup>(android.R.id.content)
            root.measure(View.MeasureSpec.makeMeasureSpec(1170,View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(2532,View.MeasureSpec.EXACTLY))
            root.layout(0,0,1170,2532)
            assertFalse(descendants(root).filterIsInstance<TextView>().any {it.text=="Không thể hiển thị màn hình"})
            assertEquals(1,descendants(root).count {it.isSelected})
            val labels = descendants(root).filterIsInstance<TextView>().map { it.text.toString() }
            assertFalse(labels.any { it.contains("QuangIT", true) || it.contains("Morphe", true) })
            if (page == "home") {
                assertNotNull(root.findViewWithTag<View>("reader_restart"))
                assertNotNull(root.findViewWithTag<View>("reader_enabled"))
                assertTrue(labels.contains("Cần cấp quyền"))
            }
            val bitmap=Bitmap.createBitmap(1170,2532,Bitmap.Config.ARGB_8888)
            root.draw(Canvas(bitmap))
            val file=File("build/reports/morphe-ui/$mode-$page.png")
            file.parentFile!!.mkdirs()
            file.outputStream().use {bitmap.compress(Bitmap.CompressFormat.PNG,100,it)}
            bitmap.recycle()
        }
        controller.pause().stop().destroy()
    }
    @Test fun systemBarsAndKeyboardKeepContentInsideSafeArea() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val root=controller.get().findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
        root.dispatchApplyWindowInsets(android.view.WindowInsets.Builder()
            .setInsets(android.view.WindowInsets.Type.systemBars(),android.graphics.Insets.of(0,28,0,24))
            .setInsets(android.view.WindowInsets.Type.ime(),android.graphics.Insets.of(0,0,0,300)).build())
        assertEquals(28,root.paddingTop)
        assertEquals(300,root.paddingBottom)
        controller.pause().stop().destroy()
    }
    @Test fun pillNavigationOpensHistoryAndSettings() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get()
        for(label in listOf("Lịch sử","Cài đặt","Trang chủ")) {
            val root=activity.findViewById<ViewGroup>(android.R.id.content)
            val nav=descendants(root).filter {it.contentDescription?.toString()?.startsWith("Chuyển đến ")==true}
            assertEquals(3,nav.size)
            nav.single {it.contentDescription=="Chuyển đến "+label}.performClick()
            assertEquals(1,descendants(root).count {it.isSelected})
        }
        controller.pause().stop().destroy()
    }
    @Test fun lightScreens()=render(UiAppearance.LIGHT)
    @Test fun darkScreens()=render(UiAppearance.DARK)
}
