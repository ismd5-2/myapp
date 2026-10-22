package com.ismd5.agent

import android.content.Context
import android.content.pm.PackageManager
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RuntimeEnvironment
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34])
class UpdateExperienceTest {
    private fun app(): Context=RuntimeEnvironment.getApplication()
    @Suppress("DEPRECATION")
    private fun code(context:Context):Long {
        val v=context.packageManager.getPackageInfo(context.packageName,0)
        return if(android.os.Build.VERSION.SDK_INT>=28) v.longVersionCode else v.versionCode.toLong()
    }
    private fun setRelease(context:Context,version:Long) {
        context.getSharedPreferences("agent_update_preferences",Context.MODE_PRIVATE).edit()
            .putString("release", JSONObject()
                .put("versionCode",version)
                .put("versionName","test-version").toString())
            .remove("deferredCode").remove("deferredUntil")
            .remove("verifiedCode").putInt("downloadPercent",-1)
            .putBoolean("downloading",false).commit()
    }

    @Test fun deferForTwentyFourHoursOrNextOpen() {
        val context=app()
        setRelease(context,code(context)+1)
        assertEquals("available",AgentUpdateManager.stage(context))
        AgentUpdateManager.defer(context)
        val p=context.getSharedPreferences("agent_update_preferences",Context.MODE_PRIVATE)
        assertEquals("",AgentUpdateManager.stage(context))
        assertTrue(p.getLong("deferredUntil",0L)>System.currentTimeMillis()+23L*60*60*1000)
        AgentUpdateManager.onAppOpened(context)
        assertEquals("available",AgentUpdateManager.stage(context))
        AgentUpdateManager.defer(context)
        p.edit().putLong("deferredUntil",System.currentTimeMillis()-1L).commit()
        assertEquals("available",AgentUpdateManager.stage(context))
    }

    @Test fun finishedInstallDeletesTempApkButKeepsAppPreferences() {
        val context=app()
        setRelease(context,code(context))
        val target=AgentUpdateManager.apkFile(context)
        target.writeBytes(byteArrayOf(1,2,3,4))
        val tmp=java.io.File(target.parentFile,"downloading.apk")
        tmp.writeBytes(byteArrayOf(8,9))
        AgentUpdateManager.cleanupAfterUpgrade(context)
        assertFalse(target.exists())
        assertFalse(tmp.exists())
        assertEquals("",AgentUpdateManager.stage(context))
        assertFalse(context.getSharedPreferences("agent_update_preferences",Context.MODE_PRIVATE).contains("release"))
    }

    @Test fun reopeningCleansOrphanedPartialDownload() {
        val context=app()
        setRelease(context,code(context)+1)
        val partial=java.io.File(AgentUpdateManager.apkFile(context).parentFile,"downloading.apk")
        partial.writeBytes(byteArrayOf(10,11,12))
        context.getSharedPreferences("agent_update_preferences",Context.MODE_PRIVATE).edit()
            .putBoolean("downloading",true)
            .putLong("downloadStartedAt",System.currentTimeMillis())
            .putInt("downloadPercent",58).commit()
        AgentUpdateManager.onAppOpened(context)
        assertFalse(partial.exists())
        assertEquals("available",AgentUpdateManager.stage(context))
        assertEquals(-1,AgentUpdateManager.downloadPercent(context))
        // test restores state so the next test does not inherit an unfinished transfer
        context.getSharedPreferences("agent_update_preferences",Context.MODE_PRIVATE).edit()
            .putBoolean("downloading",false).commit()
        partial.delete()
    }

    @Test fun manifestDeclaresForegroundDataSyncAndIndependentHotJob() {
        val context=app()
        val permissions=context.packageManager.getPackageInfo(context.packageName,
            PackageManager.GET_PERMISSIONS).requestedPermissions.orEmpty()
        assertTrue(permissions.contains("android.permission.FOREGROUND_SERVICE_DATA_SYNC"))
        assertTrue(permissions.contains("android.permission.ACCESS_NETWORK_STATE"))
        assertNotNull(context.packageManager.getServiceInfo(
            android.content.ComponentName(context,UpdateDownloadService::class.java),0))
        assertNotNull(context.packageManager.getServiceInfo(
            android.content.ComponentName(context,HotUpdateJobService::class.java),0))
        assertNotNull(context.packageManager.getReceiverInfo(
            android.content.ComponentName(context,UpdateCleanupReceiver::class.java),0))
    }
}
