package com.ismd5.agent

import android.app.*
import android.content.Intent
import android.os.Looper
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import java.time.Duration

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34])
@LooperMode(LooperMode.Mode.PAUSED)
class AdbPairingTest {
    @org.junit.Before fun allowNotifications() {
        shadowOf(RuntimeEnvironment.getApplication<Application>()).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
    }
    @Test fun deniedNotificationsCannotStartAHiddenPairingSession() {
        val context=RuntimeEnvironment.getApplication<Application>()
        shadowOf(context).denyPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        val controller=Robolectric.buildService(AdbPairingService::class.java).create()
        val service=controller.get()
        service.onStartCommand(Intent().setAction(AdbPairingService.BEGIN),0,1)
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertNull(shadowOf(context.getSystemService(NotificationManager::class.java)).getNotification(AdbPairingService.ID))
        controller.destroy()
    }
    @Test fun acceptsCodeAndOptionalPortButRejectsMalformedOrOversizedInput() {
        assertEquals(null to "012345",AdbPairingService.parse(" 012345 "))
        assertEquals(37123 to "012345",AdbPairingService.parse("37123:012345"))
        assertEquals(37123 to "012345",AdbPairingService.parse("37123 012345"))
        for(value in listOf("", "12345","1234567","0:123456","65536:123456","host:123456","abc123456","１２３４５６","1".repeat(1000))) assertNull(value,AdbPairingService.parse(value))
    }
    @Test fun replyIsExplicitMutableAuthenticatedAndContainsNoPairingCode() {
        val context=RuntimeEnvironment.getApplication()
        AgentControlPrefs(context).mode=ControlMode.EMBEDDED
        val controller=Robolectric.buildService(AdbPairingService::class.java).create()
        val service=controller.get()
        service.onStartCommand(Intent(context,AdbPairingService::class.java).setAction(AdbPairingService.BEGIN),0,1)
        val n=shadowOf(context.getSystemService(NotificationManager::class.java)).getNotification(AdbPairingService.ID)
        assertNotNull(n);assertEquals(2,n.actions.size)
        val action=n.actions[0]
        assertEquals(AdbPairingService.INPUT,action.remoteInputs[0].resultKey)
        assertTrue(action.isAuthenticationRequired)
        val pi=shadowOf(action.actionIntent)
        assertEquals(AdbPairingService::class.java.name,pi.savedIntent.component!!.className)
        assertEquals(AdbPairingService.REPLY,pi.savedIntent.action)
        assertTrue(pi.flags and PendingIntent.FLAG_MUTABLE!=0)
        assertFalse(n.extras.toString().contains("012345"))
        controller.destroy()
    }
    @Test fun staleReplyAndCancelCannotAffectNewSessionAndExpiredSessionHasNoReply() {
        val context=RuntimeEnvironment.getApplication()
        AgentControlPrefs(context).mode=ControlMode.EMBEDDED
        val controller=Robolectric.buildService(AdbPairingService::class.java).create()
        val service=controller.get();val manager=shadowOf(context.getSystemService(NotificationManager::class.java))
        fun begin()=service.onStartCommand(Intent().setAction(AdbPairingService.BEGIN),0,1)
        begin()
        val old=shadowOf(manager.getNotification(AdbPairingService.ID).actions[1].actionIntent).savedIntent
        begin()
        val fresh=shadowOf(manager.getNotification(AdbPairingService.ID).actions[1].actionIntent).savedIntent.getStringExtra(AdbPairingService.SESSION)
        assertNotEquals(old.getStringExtra(AdbPairingService.SESSION),fresh)
        service.onStartCommand(old,0,2)
        assertEquals(fresh,shadowOf(manager.getNotification(AdbPairingService.ID).actions[1].actionIntent).savedIntent.getStringExtra(AdbPairingService.SESSION))
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(AdbPairingService.WINDOW_MS))
        assertTrue(manager.getNotification(AdbPairingService.ID).actions.isNullOrEmpty())
        service.onStartCommand(old.setAction(AdbPairingService.REPLY),0,3)
        assertTrue(shadowOf(service).isStoppedBySelf)
        controller.destroy()
    }
}
