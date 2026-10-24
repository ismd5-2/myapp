package com.ismd5.notifyvn

import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.provider.Settings
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35],qualifiers="w320dp-h568dp")
class AppSearchAndPermissionTest {
    private fun app():Context=RuntimeEnvironment.getApplication()

    @Test fun vietnameseSearchIgnoresAccentsAndCase() {
        assertTrue(AppSearchList.matches("Bộ lạc thời tiền sử (com.game.prehistory)","bo lac"))
        assertTrue(AppSearchList.matches("Bộ sưu tập","BO SUU"))
        assertTrue(AppSearchList.matches("Đăng nhập Messenger","dang nhap"))
        assertFalse(AppSearchList.matches("Bộ sưu tập","zalo"))
    }

    @Test fun filteredAppRowsRemoveEmptySeparatorsAndShrinkViewport() {
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        val search=EditText(activity)
        val holder=LinearLayout(activity).apply {orientation=LinearLayout.VERTICAL}
        val scroll=ScrollView(activity).apply {addView(holder)}
        val root=LinearLayout(activity).apply {orientation=LinearLayout.VERTICAL}
        root.addView(search)
        root.addView(scroll,LinearLayout.LayoutParams(-1,700))
        val rowA=android.widget.TextView(activity).apply {text="Bộ lạc"}
        val rowB=android.widget.TextView(activity).apply {text="Bộ sưu tập"}
        val rowC=android.widget.TextView(activity).apply {text="Zalo"}
        val rows=listOf(
            "Bộ lạc" to rowA,
            "Bộ sưu tập" to rowB,
            "Zalo" to rowC
        )
        AppSearchList.bind(activity,search,holder,scroll,rows,400) {
            it.addView(android.widget.TextView(activity).apply {text="separator"})
        }
        assertEquals(5,holder.childCount)
        val originalHeight=scroll.layoutParams.height
        search.setText("bộ")
        assertEquals(3,holder.childCount)
        assertSame(rowA,holder.getChildAt(0))
        assertSame(rowB,holder.getChildAt(2))
        assertTrue(scroll.layoutParams.height<originalHeight)
        search.setText("bo lac")
        assertEquals(1,holder.childCount)
        assertSame(rowA,holder.getChildAt(0))
        search.setText("xyz-zzz")
        assertEquals(1,holder.childCount)
        assertEquals("Không tìm thấy ứng dụng",
            (holder.getChildAt(0) as android.widget.TextView).text.toString())
    }

    @Test fun exclusionPickerSearchKeepsSaveButtonsAndVisibleResultsOnly() {
        val context=app()
        AppSettings.setExcludedApps(context,setOf("com.example.alpha","com.example.beta"))
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        MainActivity::class.java.getDeclaredMethod("showAppExclusions").apply {
            isAccessible=true
            invoke(activity)
        }
        val dialog=ShadowDialog.getLatestDialog() as AlertDialog
        try {
            val root=dialog.window!!.decorView
            val search=root.findViewWithTag<EditText>("exclude_search")
            assertNotNull(search)
            search.setText("alpha")
            val rowA=root.findViewWithTag<android.view.View>("exclude_row_com.example.alpha")
            assertNotNull(rowA)
            assertNull(root.findViewWithTag<android.view.View>("exclude_row_com.example.beta"))
            assertNotNull(root.findViewWithTag<android.view.View>("exclude_save"))
            assertNotNull(root.findViewWithTag<android.view.View>("exclude_cancel"))
        } finally {dialog.dismiss()}
    }

    @Test fun templateEditorPickerFiltersAppsByNameAndPackage() {
        AppSettings.setTemplate(app(),"com.example.bolac","Bộ lạc")
        AppSettings.setTemplate(app(),"com.example.messengerx","Messenger")
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        MainActivity::class.java.getDeclaredMethod("showTemplateAppChooser").apply {
            isAccessible=true
            invoke(activity)
        }
        val dialog=ShadowDialog.getLatestDialog() as AlertDialog
        try {
            val root=dialog.window!!.decorView
            val search=root.findViewWithTag<EditText>("template_app_search")
            assertNotNull(search)
            search.setText("bolac")
            assertNotNull(root.findViewWithTag<android.view.View>("template_app_row_com.example.bolac"))
            assertNull(root.findViewWithTag<android.view.View>(
                "template_app_row_com.example.messengerx"))
        } finally {dialog.dismiss()}
    }

    @Test fun selectedAppsPickerHasSearchAndKeepsUnchangedSelections() {
        val context=app()
        AppSettings.setApp(context,"com.example.alpha",true)
        AppSettings.setApp(context,"com.example.beta",true)
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        MainActivity::class.java.getDeclaredMethod("showAppPicker").apply {
            isAccessible=true
            invoke(activity)
        }
        val dialog=ShadowDialog.getLatestDialog() as AlertDialog
        try {
            val search=dialog.window!!.decorView.findViewWithTag<EditText>("app_picker_search")
            assertNotNull(search)
            search.setText("alpha")
            assertNotNull(dialog.window!!.decorView.findViewWithTag<android.view.View>(
                "app_picker_row_com.example.alpha"))
            assertNull(dialog.window!!.decorView.findViewWithTag<android.view.View>(
                "app_picker_row_com.example.beta"))
            assertTrue("com.example.beta" in AppSettings.allowedApps(context))
        } finally {dialog.dismiss()}
    }

    @Test fun notificationAccessOpensOwnListenerDetails() {
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        MainActivity::class.java.getDeclaredMethod("openNotificationListenerPermission").apply {
            isAccessible=true
            invoke(activity)
        }
        val intent=shadowOf(activity).nextStartedActivity
        assertNotNull(intent)
        assertEquals(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS,intent.action)
        val component=intent.getStringExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME)
        assertTrue(component.orEmpty().contains("com.ismd5.notifyvn"))
        assertTrue(component.orEmpty().contains("NotificationReaderService"))
    }

    @Test fun batteryButtonTargetsOwnAppInsteadOfList() {
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        val pm=activity.getSystemService(Context.POWER_SERVICE) as PowerManager
        if(pm.isIgnoringBatteryOptimizations(activity.packageName)) return
        MainActivity::class.java.getDeclaredMethod("openBatteryOptimization").apply {
            isAccessible=true
            invoke(activity)
        }
        val intent=shadowOf(activity).nextStartedActivity
        assertNotNull(intent)
        assertEquals(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,intent.action)
        assertEquals("package:com.ismd5.notifyvn",intent.dataString)
    }
}
