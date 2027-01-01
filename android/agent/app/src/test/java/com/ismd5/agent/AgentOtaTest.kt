package com.ismd5.agent

import android.app.job.JobScheduler
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.Switch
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
class AgentOtaTest {
    @Test fun httpsFeedsValidateAndRejectInsecureUrls() {
        assertTrue(AgentUpdateManager.validSource(AgentUpdateManager.DEFAULT_FEED))
        assertTrue(AgentUpdateManager.validSource("https://updates.example.net/releases/latest.json"))
        for (value in listOf("http://example.org/feed","https://user:secret@example.org/feed",
            "https://example.org/feed#fragment","file:///etc/passwd",
            "https://example.org:8080/feed","https://example.org/feed?a=1")) {
            assertFalse(value,AgentUpdateManager.validSource(value))
        }
    }
    @Test fun independentPreferenceStorePreservesControlsAndSource() {
        val context=RuntimeEnvironment.getApplication()
        val control=AgentControlPrefs(context)
        val old=control.mode
        assertTrue(AgentUpdateManager.enabled(context,AgentUpdateManager.AUTO_CHECK))
        // Automatic downloads now default ON; persisted user override is still honored.
        assertTrue(AgentUpdateManager.enabled(context,AgentUpdateManager.AUTO_DOWNLOAD))
        AgentUpdateManager.setEnabled(context,AgentUpdateManager.AUTO_CHECK,false)
        AgentUpdateManager.setEnabled(context,AgentUpdateManager.AUTO_DOWNLOAD,true)
        assertTrue(AgentUpdateManager.setSource(context,"https://updates.example.com/latest.json"))
        assertFalse(AgentUpdateManager.setSource(context,"http://updates.example.com/latest.json"))
        assertEquals("https://updates.example.com/latest.json",AgentUpdateManager.source(context))
        assertEquals(old,control.mode)
        AgentUpdateManager.setEnabled(context,AgentUpdateManager.AUTO_DOWNLOAD,false)
    }
    @Test fun manifestProvidesJobAndInstallerPermissions() {
        val context=RuntimeEnvironment.getApplication()
        val pm=context.packageManager
        val info=pm.getPackageInfo(context.packageName,android.content.pm.PackageManager.GET_PERMISSIONS)
        assertTrue(info.requestedPermissions.orEmpty().contains(android.Manifest.permission.ACCESS_NETWORK_STATE))
        assertTrue(info.requestedPermissions.orEmpty().contains(android.Manifest.permission.RECEIVE_BOOT_COMPLETED))
        assertTrue(info.requestedPermissions.orEmpty().contains(android.Manifest.permission.REQUEST_INSTALL_PACKAGES))
    }
    private fun children(view: View): List<View> =
        listOf(view)+(if(view is ViewGroup) (0 until view.childCount).flatMap {
            children(view.getChildAt(it))
        } else emptyList())
    @Test fun settingsShowsUpdateActionsOnSmallScreen() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get()
        val root=activity.findViewById<ViewGroup>(android.R.id.content)
        children(root).first {it.isClickable && it.contentDescription==activity.getString(R.string.nav_more)}.performClick()
        val tab=children(root).first { it.isClickable &&
            it.contentDescription==activity.getString(R.string.ui_tab_settings) }
        tab.performClick()
        val labels=children(root).filterIsInstance<TextView>().map { it.text.toString() }
        assertTrue(labels.contains(activity.getString(R.string.update_title)))
        assertTrue(labels.contains(activity.getString(R.string.update_check)))
        assertTrue(labels.contains(activity.getString(R.string.update_download)))
        assertTrue(labels.contains(activity.getString(R.string.update_install)))
        val toggles=children(root).filterIsInstance<Switch>()
        assertTrue(toggles.any { it.text==activity.getString(R.string.update_auto_check) })
        assertTrue(toggles.any { it.text==activity.getString(R.string.update_auto_download) })
        controller.pause().stop().destroy()
    }
}
