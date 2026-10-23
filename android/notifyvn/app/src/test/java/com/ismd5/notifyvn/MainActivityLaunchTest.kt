package com.ismd5.notifyvn

import android.content.Context
import org.robolectric.RuntimeEnvironment
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35])
class MainActivityLaunchTest {
    @Test fun jobSchedulerConnectivityPermissionDeclared() {
        // Regresses an Android 17 crash when MainActivity schedules a network-constrained job.
        val context = RuntimeEnvironment.getApplication()
        val info=context.packageManager.getPackageInfo(context.packageName,
            android.content.pm.PackageManager.GET_PERMISSIONS)
        assertTrue(info.requestedPermissions?.contains(
            android.Manifest.permission.ACCESS_NETWORK_STATE)==true)
    }
    @Test fun coldLaunchDefaultSettings() {
        val context = RuntimeEnvironment.getApplication()
        assertNotNull(Robolectric.buildActivity(MainActivity::class.java).setup().get())
    }
    @Test fun coldLaunchAllAppsMode() {
        val context = RuntimeEnvironment.getApplication()
        AppSettings.setReadAll(context,true)
        assertNotNull(Robolectric.buildActivity(MainActivity::class.java).setup().get())
    }
    @Test fun coldLaunchHistoryTab() {
        val context = RuntimeEnvironment.getApplication()
        val activity=Robolectric.buildActivity(MainActivity::class.java).create().get()
        assertNotNull(activity)
    }
}
