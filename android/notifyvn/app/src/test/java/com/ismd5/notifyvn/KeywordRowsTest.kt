package com.ismd5.notifyvn

import android.app.AlertDialog
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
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
class KeywordRowsTest {
    private fun app(): Context=RuntimeEnvironment.getApplication()
    private fun build():MainActivity=
        Robolectric.buildActivity(MainActivity::class.java).setup().get()
    private fun root(a:MainActivity)=a.findViewById<ViewGroup>(android.R.id.content)

    @Test fun addingPreservesExistingAndRejectsCaseAndAccentDuplicates() {
        val start=listOf("đang sạc","cuộc gọi","Bộ sưu tập")
        val added=KeywordListEditor.change(start,null,"  Tải xuống  ")
        assertNull(added.error)
        assertEquals(start+"Tải xuống",added.keywords)
        assertNotNull(KeywordListEditor.change(added.keywords,null,"DANG SAC").error)
        assertNotNull(KeywordListEditor.change(added.keywords,null,"bo suu tap").error)
        assertEquals(start,KeywordListEditor.change(start,null,"").keywords)
    }

    @Test fun updateIsInPlaceAndDeleteRemovesOnlySelectedKeyword() {
        val original=listOf("đang sạc","đang gọi","bong bóng chat")
        val updated=KeywordListEditor.change(original,"đang gọi","cuộc gọi")
        assertNull(updated.error)
        assertEquals(listOf("đang sạc","cuộc gọi","bong bóng chat"),updated.keywords)
        assertEquals(listOf("đang sạc","bong bóng chat"),
            KeywordListEditor.delete(original,"DANG GOI"))
        assertNotNull(KeywordListEditor.change(original,"đang gọi","ĐANG SẠC").error)
        assertNotNull(KeywordListEditor.change(original,"không có","có").error)
    }

    @Test fun invalidDelimiterOrLengthCannotCorruptSavedList() {
        val original=listOf("ChatGPT","ẩn danh")
        for(input in listOf("một, hai","một;hai","một\nhai","x".repeat(181))) {
            val result=KeywordListEditor.change(original,null,input)
            assertNotNull(result.error)
            assertEquals(original,result.keywords)
        }
        assertNotNull(KeywordListEditor.change((1..100).map {"mục "+it},null,"thêm").error)
    }

    @Test fun morpheScreenHasOneRowPerKeywordWithEditDeleteAndAdd() {
        val c=app()
        AppSettings.setSkipKeywords(c,"ChatGPT\nĐang sạc\nBong bóng chat")
        val activity=build()
        val screen=root(activity)
        assertNotNull(screen.findViewWithTag<View>("keyword_table"))
        assertNotNull(screen.findViewWithTag<View>("keyword_row_0"))
        assertNotNull(screen.findViewWithTag<View>("keyword_edit_0"))
        assertNotNull(screen.findViewWithTag<View>("keyword_delete_0"))
        assertNotNull(screen.findViewWithTag<View>("keyword_row_2"))
        assertNotNull(screen.findViewWithTag<View>("keyword_add"))
        val first=screen.findViewWithTag<TextView>("keyword_text_0")
        assertEquals("ChatGPT",first.text.toString())
        assertNull(screen.findViewWithTag<View>("keyword_row_3"))
    }

    @Test fun addAndEditDialogsPersistSingleEntryAndCancelDiscards() {
        val c=app()
        AppSettings.setSkipKeywords(c,"ChatGPT\nđang sạc")
        val activity=build()
        root(activity).findViewWithTag<View>("keyword_add").performClick()
        var dialog=ShadowDialog.getLatestDialog() as AlertDialog
        var input=dialog.window!!.decorView.findViewWithTag<EditText>("keyword_single_input")
        input.setText("Bộ sưu tập")
        dialog.window!!.decorView.findViewWithTag<View>("keyword_edit_cancel").performClick()
        assertEquals(listOf("ChatGPT","đang sạc"),AppSettings.skipKeywords(c))

        root(activity).findViewWithTag<View>("keyword_add").performClick()
        dialog=ShadowDialog.getLatestDialog() as AlertDialog
        input=dialog.window!!.decorView.findViewWithTag("keyword_single_input")
        input.setText("Bộ sưu tập")
        dialog.window!!.decorView.findViewWithTag<View>("keyword_edit_save").performClick()
        assertEquals(listOf("ChatGPT","đang sạc","Bộ sưu tập"),AppSettings.skipKeywords(c))

        root(activity).findViewWithTag<View>("keyword_edit_1").performClick()
        dialog=ShadowDialog.getLatestDialog() as AlertDialog
        input=dialog.window!!.decorView.findViewWithTag("keyword_single_input")
        input.setText("Đang sạc pin")
        dialog.window!!.decorView.findViewWithTag<View>("keyword_edit_save").performClick()
        assertEquals(listOf("ChatGPT","Đang sạc pin","Bộ sưu tập"),AppSettings.skipKeywords(c))
    }

    @Test fun deleteRequiresConfirmationAndDoesNotAffectOthers() {
        val c=app()
        AppSettings.setSkipKeywords(c,"ChatGPT\nđang sạc\nẩn danh")
        val activity=build()
        root(activity).findViewWithTag<View>("keyword_delete_1").performClick()
        var dialog=ShadowDialog.getLatestDialog() as AlertDialog
        dialog.window!!.decorView.findViewWithTag<View>("keyword_confirm_cancel").performClick()
        assertEquals(3,AppSettings.skipKeywords(c).size)
        root(activity).findViewWithTag<View>("keyword_delete_1").performClick()
        dialog=ShadowDialog.getLatestDialog() as AlertDialog
        dialog.window!!.decorView.findViewWithTag<View>("keyword_confirm_delete").performClick()
        assertEquals(listOf("ChatGPT","ẩn danh"),AppSettings.skipKeywords(c))
        assertNull(root(activity).findViewWithTag<View>("keyword_row_2"))
    }
}
