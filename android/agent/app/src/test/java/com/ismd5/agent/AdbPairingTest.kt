package com.ismd5.agent

import android.app.*
import android.content.Intent
import android.net.nsd.NsdServiceInfo
import android.os.Bundle
import android.os.Looper
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import java.io.Closeable
import java.time.Duration

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34])
@LooperMode(LooperMode.Mode.PAUSED)
class AdbPairingTest {
    class FakeService:AdbPairingService() {
        lateinit var found:(Int?)->Unit
        var paired:((PairFailure?)->Unit)?=null
        var started:((Boolean)->Unit)?=null
        var guard:(()->Boolean)?=null
        var pairs=0;var starts=0;var closed=0
        override fun watchPairing(found:(Int?)->Unit):Closeable {this.found=found;return Closeable {closed++}}
        override fun pair(port:Int,code:String,done:(PairFailure?)->Unit) {pairs++;assertEquals(37123,port);assertEquals("012345",code);paired=done}
        override fun startControl(valid:()->Boolean,done:(Boolean)->Unit) {starts++;guard=valid;started=done}
    }
    private val context get()=RuntimeEnvironment.getApplication()
    private val manager get()=shadowOf(context.getSystemService(NotificationManager::class.java))
    @org.junit.Before fun setup() {
        shadowOf(context).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        AgentControlPrefs(context).apply {mode=ControlMode.EMBEDDED;control=false;remote=false}
    }
    private fun begin(service:AdbPairingService) {service.onStartCommand(Intent().setAction(AdbPairingService.BEGIN),0,1)}
    private fun notification()=manager.getNotification(AdbPairingService.ID)
    private fun found(service:FakeService,port:Int?=37123) {service.found(port);shadowOf(Looper.getMainLooper()).idle()}
    private fun reply(service:FakeService) {
        val intent=Intent(shadowOf(notification().actions.first {it.remoteInputs!=null}.actionIntent).savedIntent)
        RemoteInput.addResultsToIntent(arrayOf(RemoteInput.Builder(AdbPairingService.INPUT).build()),intent,Bundle().apply {putCharSequence(AdbPairingService.INPUT,"012345")})
        service.onStartCommand(intent,0,2)
    }
    @Test fun acceptsOnlySixDigitsAndOnlyLocalAdvertisedPorts() {
        assertEquals("012345",AdbPairingService.parse(" 012345 "))
        for(value in listOf("","12345","1234567","37123:012345","host:123456","１２３４５６","1".repeat(1000))) assertNull(AdbPairingService.parse(value))
        val local=NsdServiceInfo().apply {host=java.net.InetAddress.getByName("127.0.0.1");port=37123}
        assertTrue(LocalAdbDiscovery.local(local))
        local.host=java.net.InetAddress.getByName("198.51.100.12");assertFalse(LocalAdbDiscovery.local(local))
        local.host=java.net.InetAddress.getByName("127.0.0.1");local.port=0;assertFalse(LocalAdbDiscovery.local(local))
    }
    @Test fun deniedNotificationsCannotStartHiddenPairing() {
        shadowOf(context).denyPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        val controller=Robolectric.buildService(FakeService::class.java).create();val service=controller.get()
        begin(service);assertTrue(shadowOf(service).isStoppedBySelf);assertNull(notification());controller.destroy()
    }
    @Test fun replyAppearsOnlyAfterDiscoveryAndIsExplicitMutableAndAuthenticated() {
        val controller=Robolectric.buildService(FakeService::class.java).create();val service=controller.get()
        begin(service)
        assertFalse(notification().actions.any {it.remoteInputs!=null})
        found(service)
        val channel=context.getSystemService(NotificationManager::class.java).getNotificationChannel(AdbPairingService.CHANNEL)
        assertEquals(NotificationManager.IMPORTANCE_HIGH,channel.importance)
        assertEquals(0,notification().flags and Notification.FLAG_ONLY_ALERT_ONCE)
        found(service)
        assertTrue(notification().flags and Notification.FLAG_ONLY_ALERT_ONCE!=0)
        assertEquals(context.getString(R.string.pair_waiting),notification().extras.getCharSequence(Notification.EXTRA_TEXT))
        val action=notification().actions[0];val pi=shadowOf(action.actionIntent)
        assertEquals(AdbPairingService.INPUT,action.remoteInputs[0].resultKey)
        assertTrue(action.isAuthenticationRequired)
        assertEquals(AdbPairingService::class.java.name,pi.savedIntent.component!!.className)
        assertTrue(pi.flags and PendingIntent.FLAG_MUTABLE!=0)
        found(service,null);assertFalse(notification().actions.any {it.remoteInputs!=null})
        controller.destroy()
    }
    @Test fun successfulPairAutomaticallyStartsAndWaitsForBackendReady() {
        val controller=Robolectric.buildService(FakeService::class.java).create();val service=controller.get()
        begin(service);found(service);reply(service);assertEquals(1,service.pairs);assertEquals(0,service.starts)
        assertFalse(notification().extras.toString().contains("012345"))
        service.paired!!(null)
        assertEquals(1,service.starts);assertTrue(service.guard!!());assertTrue(AgentControlPrefs(context).control)
        assertEquals(context.getString(R.string.pair_starting),notification().extras.getCharSequence(Notification.EXTRA_TEXT))
        service.started!!(true)
        assertEquals(context.getString(R.string.control_ready),notification().extras.getCharSequence(Notification.EXTRA_TEXT))
        assertTrue(notification().actions.isNullOrEmpty());assertTrue(AgentControlPrefs(context).control)
        assertFalse(AdbPairingService.running);controller.destroy()
    }
    @Test fun duplicateSendsDoNotRepeatPairingAndCancelPreventsLateStartup() {
        val controller=Robolectric.buildService(FakeService::class.java).create();val service=controller.get()
        begin(service);found(service)
        val cancel=Intent(shadowOf(notification().actions[1].actionIntent).savedIntent)
        val duplicate=Intent(shadowOf(notification().actions[0].actionIntent).savedIntent)
        RemoteInput.addResultsToIntent(arrayOf(notification().actions[0].remoteInputs[0]),duplicate,Bundle().apply {putCharSequence(AdbPairingService.INPUT,"012345")})
        reply(service);service.onStartCommand(duplicate,0,3);assertEquals(1,service.pairs)
        service.paired!!(null);val guard=service.guard!!
        service.onStartCommand(cancel,0,4)
        assertFalse(guard());assertFalse(AgentControlPrefs(context).control)
        service.started!!(true);assertNull(notification());controller.destroy()
    }
    @Test fun oldCancelCannotStopNewSessionAndExpiryRemovesReply() {
        val controller=Robolectric.buildService(FakeService::class.java).create();val service=controller.get()
        begin(service);val old=Intent(shadowOf(notification().actions[0].actionIntent).savedIntent)
        begin(service);found(service)
        val fresh=shadowOf(notification().actions[0].actionIntent).savedIntent.getStringExtra(AdbPairingService.SESSION)
        service.onStartCommand(old,0,3)
        assertEquals(fresh,shadowOf(notification().actions[0].actionIntent).savedIntent.getStringExtra(AdbPairingService.SESSION))
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(AdbPairingService.WINDOW_MS))
        assertTrue(notification().actions.isNullOrEmpty());assertFalse(AdbPairingService.running)
        controller.destroy()
    }
    @Test fun pairingFailureDisplaysTransportDiagnosisAndAllowsExplicitRetry() {
        val controller=Robolectric.buildService(FakeService::class.java).create();val service=controller.get()
        begin(service);found(service);reply(service);service.paired!!(PairFailure.TLS)
        assertEquals(context.getString(R.string.pair_error_tls),notification().extras.getCharSequence(Notification.EXTRA_TEXT))
        assertEquals(0,service.starts);assertFalse(AgentControlPrefs(context).control)
        reply(service);assertEquals(2,service.pairs)
        controller.destroy()
    }
    @Test fun blockedLegacyNotificationChannelIsNotBypassed() {
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel("adb_pairing","legacy",NotificationManager.IMPORTANCE_NONE))
        assertFalse(AdbPairingService.notificationsAllowed(context))
    }
    @Test fun failedStartupIsNotReplayedAndDoesNotLeaveControlEnabled() {
        val controller=Robolectric.buildService(FakeService::class.java).create();val service=controller.get()
        begin(service);found(service);reply(service);service.paired!!(null)
        service.started!!(false);shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(10))
        assertEquals(1,service.starts);assertFalse(AgentControlPrefs(context).control)
        assertTrue(notification().extras.getCharSequence(Notification.EXTRA_TEXT).toString().startsWith(context.getString(R.string.pair_start_saved)))
        controller.destroy()
    }
}
