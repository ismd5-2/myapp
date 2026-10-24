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
import org.robolectric.Shadows

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34])
class MorpheUpdateScreenTest {
    private fun descendants(view:View):List<View> = listOf(view) +
        (if(view is ViewGroup) (0 until view.childCount).flatMap {descendants(view.getChildAt(it))} else emptyList())
    private fun text(screen:MorpheUpdateActivity):List<String> =
        descendants(screen.findViewById(android.R.id.content))
            .filterIsInstance<TextView>().map {it.text.toString()}

    @Test fun declaredUpdaterHasReleaseNotesAndExplicitInstall() {
        val ctx=RuntimeEnvironment.getApplication()
        assertNotNull(ctx.packageManager.getActivityInfo(
            ComponentName(ctx,MorpheUpdateActivity::class.java),0))
        val screen=Robolectric.buildActivity(MorpheUpdateActivity::class.java).setup().get()
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        assertTrue(text(screen).any {it==screen.getString(R.string.morphe_update_title) ||
            it==screen.getString(R.string.morphe_update_available)})
        assertTrue(text(screen).any {it==screen.getString(R.string.morphe_update_close)})
        screen.finish()
    }

    @Test fun availableReleaseShowsVersionChangesHistoryAndExplicitDownload() {
        val ctx=RuntimeEnvironment.getApplication()
        val current=ctx.packageManager.getPackageInfo(ctx.packageName,0).longVersionCode
        ctx.getSharedPreferences("agent_update_preferences",0).edit()
            .putString("release",org.json.JSONObject()
                .put("versionCode",current+1)
                .put("versionName","99.0")
                .put("sizeBytes",42_000_000L)
                .put("changes",org.json.JSONObject()
                    .put("features",org.json.JSONArray().put("New capabilities"))
                    .put("fixes",org.json.JSONArray().put("Crash fix"))
                    .put("improvements",org.json.JSONArray().put("Smoother navigation")))
                .put("history",org.json.JSONArray().put(org.json.JSONObject()
                    .put("versionName","98.0").put("date","2026-10-20")
                    .put("notes","Previous improvements"))).toString())
            .remove("verifiedCode").putBoolean("downloading",false).apply()
        val screen=Robolectric.buildActivity(MorpheUpdateActivity::class.java).setup().get()
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        val content=text(screen).joinToString("\n")
        assertTrue(content.contains("99.0"))
        assertTrue(content.contains("New capabilities"))
        assertTrue(content.contains("Crash fix"))
        assertTrue(content.contains("Smoother navigation"))
        assertTrue(content.contains("98.0"))
        assertTrue(content.contains(screen.getString(R.string.morphe_update_download)))
        screen.finish()
        ctx.getSharedPreferences("agent_update_preferences",0).edit().clear().commit()
    }
}
