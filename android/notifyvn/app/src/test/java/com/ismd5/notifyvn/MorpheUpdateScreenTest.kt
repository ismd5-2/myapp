package com.ismd5.notifyvn

import android.content.ComponentName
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

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34])
class MorpheUpdateScreenTest {
    private fun views(v:View):List<View> = listOf(v) +
        (if(v is ViewGroup) (0 until v.childCount).flatMap {views(v.getChildAt(it))} else emptyList())
    @Test fun newUpdaterIsPrivateAndPresentsUpdateControls() {
        val c=RuntimeEnvironment.getApplication() as android.app.Application
        assertFalse(c.packageManager.getActivityInfo(
            ComponentName(c,MorpheUpdateActivity::class.java),0).exported)
        val a=Robolectric.buildActivity(MorpheUpdateActivity::class.java).setup().get()
        val labels=views(a.findViewById(android.R.id.content))
            .filterIsInstance<TextView>().map {it.text.toString()}
        assertTrue(labels.contains(a.getString(R.string.morphe_update_close)))
        a.finish()
    }
}
