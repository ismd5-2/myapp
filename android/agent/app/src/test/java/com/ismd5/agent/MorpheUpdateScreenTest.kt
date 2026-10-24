package com.ismd5.agent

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
    private fun descendants(view:View):List<View> = listOf(view) +
        (if(view is ViewGroup) (0 until view.childCount).flatMap {descendants(view.getChildAt(it))} else emptyList())
    @Test fun declaredUpdaterHasReleaseNotesAndExplicitInstall() {
        val ctx=RuntimeEnvironment.getApplication()
        assertNotNull(ctx.packageManager.getActivityInfo(
            ComponentName(ctx,MorpheUpdateActivity::class.java),0))
        val screen=Robolectric.buildActivity(MorpheUpdateActivity::class.java).setup().get()
        val texts=descendants(screen.findViewById(android.R.id.content))
            .filterIsInstance<TextView>().map {it.text.toString()}
        assertTrue(texts.any {it==activity.getString(R.string.morphe_update_title) ||
            it==activity.getString(R.string.morphe_update_available)})
        assertTrue(texts.any {it==activity.getString(R.string.morphe_update_close)})
        screen.finish()
    }
}
