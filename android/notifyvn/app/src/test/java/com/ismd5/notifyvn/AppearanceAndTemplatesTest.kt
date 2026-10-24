package com.ismd5.notifyvn

import android.content.Context
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35],qualifiers="w320dp-h568dp")
class AppearanceAndTemplatesTest {
    private fun context():Context=RuntimeEnvironment.getApplication()
    private fun allText(view:View):List<String> =
        listOfNotNull((view as? TextView)?.text?.toString())+
            (if(view is ViewGroup)
                (0 until view.childCount).flatMap {allText(view.getChildAt(it))}
            else emptyList())

    @Test fun customAccentAndThemePersistAndRejectInvalidValues() {
        val c=context()
        UiAppearance.setMode(c,UiAppearance.DARK)
        assertTrue(UiAppearance.isDark(c))
        assertFalse(UiAppearance.setAccent(c,"not-a-color"))
        assertFalse(UiAppearance.setAccent(c,"#FFF"))
        assertTrue(UiAppearance.setAccent(c,"#2563eB"))
        assertEquals("#2563EB",UiAppearance.accentHex(c))
        // Morphe lifts low-luminance accent colors in dark mode for contrast.
        assertTrue(Color.luminance(UiAppearance.accent(c)) >
            Color.luminance(Color.parseColor("#2563EB")))
        UiAppearance.setMode(c,UiAppearance.LIGHT)
        assertFalse(UiAppearance.isDark(c))
        assertEquals(Color.parseColor("#2563EB"),UiAppearance.accent(c))
        UiAppearance.setMode(c,UiAppearance.SYSTEM)
        assertEquals(UiAppearance.SYSTEM,UiAppearance.mode(c))
    }

    @Test fun perAppTemplateSaveResetAndIndexWorkForAnyPackage() {
        val c=context()
        val pkg="com.example.customnotify"
        AppSettings.setTemplate(c,pkg,"{app}: {message}")
        assertTrue(pkg in AppSettings.templateApps(c))
        assertEquals("{app}: {message}",AppSettings.template(c,pkg))
        AppSettings.setReadAll(c,true)
        assertTrue(AppSettings.shouldRead(c,pkg))
        AppSettings.resetTemplate(c,pkg)
        assertFalse(pkg in AppSettings.templateApps(c))
    }

    @Test fun allAppsModeRendersPerAppEditingActions() {
        val c=context()
        AppSettings.setReadAll(c,true)
        UiAppearance.setMode(c,UiAppearance.LIGHT)
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        val root=activity.findViewById<ViewGroup>(android.R.id.content)
        val labels=allText(root)
        assertTrue(labels.contains("Lời đọc theo ứng dụng"))
        assertTrue(labels.contains("Tùy chỉnh ứng dụng khác"))
        assertTrue(labels.contains("Zalo"))
        assertTrue(labels.contains("Messenger"))
        assertTrue(labels.contains("Facebook"))
    }

    @Test fun settingsShowThemeAndAccentButNotHotUpdateCard() {
        val c=context()
        UiAppearance.setMode(c,UiAppearance.DARK)
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        activity.javaClass.getDeclaredField("currentPage").apply {
            isAccessible=true
            set(activity,"settings")
        }
        activity.javaClass.getDeclaredMethod("renderPage").apply {
            isAccessible=true
            invoke(activity)
        }
        val root=activity.findViewById<ViewGroup>(android.R.id.content)
        val labels=allText(root)
        assertTrue(labels.contains("Giao diện"))
        assertTrue(labels.contains("Chế độ hiển thị"))
        assertTrue(labels.contains("Màu chủ đạo"))
        assertFalse(labels.any { it.contains("Hot Update") })
        assertNotNull(root.findViewWithTag<View>("appearance_theme_mode"))
        assertNotNull(root.findViewWithTag<View>("appearance_color_picker"))
        activity.getDrawable(R.drawable.ic_settings_modern).also {assertNotNull(it)}
    }

    @Test fun colorPickerAllowsPresetAndHexButDoesNotSaveWithoutConfirmation() {
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        val before=UiAppearance.accentHex(activity)
        activity.javaClass.getDeclaredMethod("showAccentColorPicker").apply {
            isAccessible=true
            invoke(activity)
        }
        val dialog=ShadowDialog.getLatestDialog() as android.app.AlertDialog
        val field=dialog.window!!.decorView.findViewWithTag<android.widget.EditText>(
            "appearance_color_hex")
        assertNotNull(field)
        field.setText("#12AA99")
        dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).performClick()
        assertEquals(before,UiAppearance.accentHex(activity))
    }
}
