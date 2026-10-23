package com.ismd5.notifyvn

import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w320dp-h568dp")
class ExclusionDialogTest {
    private fun open(): android.app.AlertDialog {
        val activity = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        activity.javaClass.getDeclaredMethod("showAppExclusions").apply {
            isAccessible = true
        }.invoke(activity)
        return ShadowDialog.getLatestDialog() as android.app.AlertDialog
    }

    @Test fun buttonsVisibleOutsideScrollableAppsOnSmallScreen() {
        val context = RuntimeEnvironment.getApplication()
        AppSettings.setExcludedApps(context, setOf("com.example.alpha"))
        val dialog = open()
        try {
            val save = dialog.window!!.decorView.findViewWithTag<Button>("exclude_save")
            val cancel = dialog.window!!.decorView.findViewWithTag<Button>("exclude_cancel")
            assertNotNull(save)
            assertNotNull(cancel)
            assertEquals("Lưu", save.text.toString())
            assertEquals("Hủy", cancel.text.toString())
            val footer = save.parent as LinearLayout
            val root = footer.parent as LinearLayout
            assertTrue(root.childCount >= 4)
            assertTrue((0 until root.childCount).any { root.getChildAt(it) is ScrollView })
            assertTrue((0 until root.childCount).indexOfFirst {
                root.getChildAt(it) is ScrollView
            } < root.indexOfChild(footer))
            assertTrue(footer.layoutParams.height <= 0 || footer.layoutParams.height == -2)
        } finally {
            dialog.dismiss()
        }
    }

    @Test fun selectedModeStillShowsExclusionSectionAndSavedChoice() {
        val context = RuntimeEnvironment.getApplication()
        AppSettings.setReadAll(context,false)
        AppSettings.setExcludedApps(context,setOf("com.zing.zalo"))
        // The notification scope and exclusion controls are on the Home page.
        val activity=Robolectric.buildActivity(MainActivity::class.java).setup().get()
        val root=activity.findViewById<android.view.ViewGroup>(android.R.id.content)
        fun allText(view:android.view.View):List<String> =
            listOfNotNull((view as? android.widget.TextView)?.text?.toString()) +
                (if(view is android.view.ViewGroup)
                    (0 until view.childCount).flatMap { allText(view.getChildAt(it)) }
                else emptyList())
        assertTrue(allText(root).any { it=="Ứng dụng loại trừ" })
        assertTrue(allText(root).any { it.contains("Đã loại trừ: 1") })
        assertFalse(AppSettings.shouldRead(context,"com.zing.zalo"))
    }
    @Test fun cancelDiscardsPendingChangesButSaveCommitsThem() {
        val context = RuntimeEnvironment.getApplication()
        AppSettings.setExcludedApps(context, setOf("com.example.alpha"))
        val dialog = open()
        val toggle = dialog.window!!.decorView.findViewWithTag<Switch>(
            "exclude_toggle_com.example.alpha")
        assertNotNull(toggle)
        assertTrue(toggle.isChecked)
        toggle.isChecked = false
        assertEquals(setOf("com.example.alpha"), AppSettings.excludedApps(context))
        dialog.window!!.decorView.findViewWithTag<Button>("exclude_cancel").performClick()
        assertEquals(setOf("com.example.alpha"), AppSettings.excludedApps(context))

        val second = open()
        try {
            second.window!!.decorView.findViewWithTag<Switch>(
                "exclude_toggle_com.example.alpha").isChecked = false
            second.window!!.decorView.findViewWithTag<Button>("exclude_save").performClick()
            assertTrue(AppSettings.excludedApps(context).isEmpty())
        } finally {
            second.dismiss()
        }
    }

    @Test fun savePersistsMultiplePackagesInOneAction() {
        val context = RuntimeEnvironment.getApplication()
        AppSettings.setExcludedApps(context, setOf("com.example.alpha", "com.example.beta"))
        val dialog = open()
        try {
            dialog.window!!.decorView.findViewWithTag<Switch>(
                "exclude_toggle_com.example.alpha").isChecked = false
            dialog.window!!.decorView.findViewWithTag<Button>("exclude_save").performClick()
            assertEquals(setOf("com.example.beta"), AppSettings.excludedApps(context))
        } finally {
            dialog.dismiss()
        }
    }
}
