package com.ismd5.agent

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import android.view.ViewGroup
import android.widget.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk=[34], qualifiers="w360dp-h780dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentUiTest {
    private fun descendants(view:View):List<View> = listOf(view) + if(view is ViewGroup) (0 until view.childCount).flatMap { descendants(view.getChildAt(it)) } else emptyList()
    private fun exercise(suffix:String) {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get(); val root=activity.findViewById<ViewGroup>(android.R.id.content)
        val tabs=listOf(R.string.nav_home,R.string.ui_tab_connection,R.string.nav_more,R.string.network_title,R.string.ui_tab_notifications,R.string.ui_tab_settings)
        for((index,title) in tabs.withIndex()) {
            if(title in listOf(R.string.network_title,R.string.ui_tab_notifications,R.string.ui_tab_settings))
                descendants(root).first {it.isClickable && it.contentDescription==activity.getString(R.string.nav_more)}.performClick()
            descendants(root).first { it.isClickable && it.contentDescription==activity.getString(title) }.performClick()
            if(title==R.string.ui_tab_connection) {
                val adaptive=descendants(root).filterIsInstance<Switch>()
                    .single {it.contentDescription==activity.getString(R.string.stream_auto)}
                assertTrue(adaptive.isChecked)
                adaptive.performClick()
                assertFalse(AgentControlPrefs(activity).adaptive)
            }
            // Advance the virtual clock past the 190 ms screen transition before drawing.
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(200))
            root.measure(View.MeasureSpec.makeMeasureSpec(1080,View.MeasureSpec.EXACTLY),View.MeasureSpec.makeMeasureSpec(2340,View.MeasureSpec.EXACTLY));root.layout(0,0,1080,2340)
            assertTrue(descendants(root).filterIsInstance<TextView>().any { it.text==activity.getString(title) })
            for(select in descendants(root).filterIsInstance<Spinner>()) {
                val field=Bitmap.createBitmap(select.width,select.height,Bitmap.Config.ARGB_8888)
                select.draw(Canvas(field))
                // The selected row must preserve the field fill across its full width.
                assertEquals(activity.getColor(R.color.agent_background),field.getPixel(select.width/2,select.height-12))
                assertTrue(select.height>=AgentUi(activity).dp(52))
                val arrowStart=select.width-AgentUi(activity).dp(36)
                val arrowEnd=select.width-AgentUi(activity).dp(12)
                val center=select.height/2
                assertTrue((arrowStart until arrowEnd).any {x->
                    (center-AgentUi(activity).dp(8) until center+AgentUi(activity).dp(8)).any {y->
                        field.getPixel(x,y)!=activity.getColor(R.color.agent_background)
                    }
                })
                field.recycle()
            }
            val bitmap=Bitmap.createBitmap(1080,2340,Bitmap.Config.ARGB_8888);root.draw(Canvas(bitmap))
            val file=File("build/reports/agent-ui/$suffix-$index.png");file.parentFile!!.mkdirs();file.outputStream().use {bitmap.compress(Bitmap.CompressFormat.PNG,100,it)};bitmap.recycle()
        }
        val picker=AppPickerDialog(activity,listOf("com.example.saved")) { fail("Cancel must not save") };picker.show()
        val search=descendants(picker.window!!.decorView).filterIsInstance<EditText>().first();search.setText("dien thoai")
        assertEquals("dien thoai",search.text.toString());picker.dismiss()
        controller.pause().stop().destroy()
    }
    @Test fun enablingWirelessControlQueuesAutoStartWithoutOpeningPairingDialog() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get()
        val prefs=AgentControlPrefs(activity)
        prefs.mode=ControlMode.EMBEDDED
        prefs.control=false
        // Simulate an existing in-flight restore: enabling waits for its result, not a popup.
        org.robolectric.util.ReflectionHelpers.setField(activity,"restoringControl",true)
        val root=activity.findViewById<ViewGroup>(android.R.id.content)
        descendants(root).first {it.isClickable && it.contentDescription==activity.getString(R.string.ui_tab_connection)}.performClick()
        val control=descendants(root).filterIsInstance<Switch>()
            .single {it.contentDescription==activity.getString(R.string.ui_ui_control)}
        control.isChecked=true
        assertTrue(prefs.control)
        assertTrue(org.robolectric.util.ReflectionHelpers.getField<Boolean>(activity,"promptOnEmbeddedFailure"))
        assertNull(org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog())
        org.robolectric.util.ReflectionHelpers.setField(activity,"restoringControl",false)
        prefs.control=false
        controller.pause().stop().destroy()
    }
    @Test fun failedWirelessStartOpensShortRecoveryDialogOnlyWhileControlIsEnabled() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get()
        val prefs=AgentControlPrefs(activity)
        prefs.mode=ControlMode.EMBEDDED
        prefs.control=true
        val failure=MainActivity::class.java.getDeclaredMethod("showEmbeddedFailure",Int::class.javaPrimitiveType).apply {isAccessible=true}
        failure.invoke(activity,R.string.start_error_discovery)
        val dialog=org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog()
        assertTrue(dialog.isShowing)
        val visible=descendants(dialog.window!!.decorView).filterIsInstance<TextView>().map {it.text.toString()}
        assertTrue(visible.contains(activity.getString(R.string.start_error_discovery)))
        assertFalse(visible.contains(activity.getString(R.string.control_reconnect_hint)))
        dialog.dismiss()
        prefs.control=false
        failure.invoke(activity,R.string.start_error_connect)
        assertFalse(dialog.isShowing)
        assertSame(dialog,org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog())
        controller.pause().stop().destroy()
    }
    @Test fun wirelessSettingsDoesNotCreateAnotherPairingSession() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get()
        MainActivity::class.java.getDeclaredMethod("embeddedDialog").apply {isAccessible=true}.invoke(activity)
        val dialog=org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog()
        descendants(dialog.window!!.decorView).filterIsInstance<Button>()
            .single {it.text==activity.getString(R.string.control_wireless_settings)}.performClick()
        assertEquals("android.settings.WIRELESS_DEBUGGING_SETTINGS",org.robolectric.Shadows.shadowOf(activity).nextStartedActivity.action)
        assertNull(org.robolectric.Shadows.shadowOf(activity).nextStartedService)
        dialog.dismiss()
        controller.pause().stop().destroy()
    }
    @Test fun pairingSettingsAreConditionalAndRecheckedAfterReturningFromSettings() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get()
        val shadow=org.robolectric.Shadows.shadowOf(activity)
        org.robolectric.Shadows.shadowOf(activity.application).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        val manager=activity.getSystemService(android.app.NotificationManager::class.java)
        org.robolectric.Shadows.shadowOf(manager).setNotificationsEnabled(true)
        AdbPairingService.ensureChannel(activity)
        val method=MainActivity::class.java.getDeclaredMethod("embeddedDialog").apply {isAccessible=true}
        method.invoke(activity)
        var dialog=org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog()
        assertNull(AdbPairingService.headsUpWarning(activity))
        assertFalse(descendants(dialog.window!!.decorView).filterIsInstance<Button>().any {it.text==activity.getString(R.string.pair_open_notification_settings)})
        org.robolectric.Shadows.shadowOf(manager).setNotificationsEnabled(false)
        controller.pause().resume()
        assertTrue(descendants(dialog.window!!.decorView).filterIsInstance<Button>().any {it.text==activity.getString(R.string.pair_open_notification_settings)})
        org.robolectric.Shadows.shadowOf(manager).setNotificationsEnabled(true)
        controller.pause().resume()
        assertFalse(descendants(dialog.window!!.decorView).filterIsInstance<Button>().any {it.text==activity.getString(R.string.pair_open_notification_settings)})
        dialog.dismiss()
        manager.deleteNotificationChannel(AdbPairingService.CHANNEL)
        manager.createNotificationChannel(android.app.NotificationChannel(AdbPairingService.CHANNEL,"Pair",android.app.NotificationManager.IMPORTANCE_LOW))
        assertEquals(R.string.pair_popup_required,AdbPairingService.headsUpWarning(activity))
        method.invoke(activity)
        dialog=org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog()
        descendants(dialog.window!!.decorView).filterIsInstance<Button>().single {it.text==activity.getString(R.string.pair_open_notification_settings)}.performClick()
        assertEquals(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS,shadow.nextStartedActivity.action)
        assertNull(shadow.nextStartedService)
        // A blocked app routes to app settings, not a channel that cannot override its block.
        org.robolectric.Shadows.shadowOf(manager).setNotificationsEnabled(false)
        assertEquals(R.string.pair_popup_required,AdbPairingService.headsUpWarning(activity))
        MainActivity::class.java.getDeclaredMethod("openPairNotificationSettings").apply {isAccessible=true}.invoke(activity)
        assertEquals(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS,shadow.nextStartedActivity.action)
        dialog.dismiss();controller.pause().stop().destroy()
    }
    @Test fun embeddedReadinessDoesNotDependOnExternalShizukuSdkState() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get()
        AgentControlPrefs(activity).mode=ControlMode.EMBEDDED
        // Existing handoff regressions verify shell UID and dispatch; this verifies Activity uses it.
        val source=MainActivity::class.java.getDeclaredMethod("controlReady").apply {isAccessible=true}
        EmbeddedAdb.stop()
        assertEquals(false,source.invoke(activity))
        controller.pause().stop().destroy()
    }
    @Test fun connectionUsesSwitchesAndServerFieldsLiveOnlyInSettings() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity=controller.get();val root=activity.findViewById<ViewGroup>(android.R.id.content)
        descendants(root).first {it.isClickable && it.contentDescription==activity.getString(R.string.ui_tab_connection)}.performClick()
        assertTrue(descendants(root).filterIsInstance<RadioButton>().isEmpty())
        assertEquals(4,descendants(root).filterIsInstance<Switch>().size)
        assertFalse(descendants(root).filterIsInstance<TextView>().any {it.text==activity.getString(R.string.ui_server_config)})
        descendants(root).first {it.isClickable && it.contentDescription==activity.getString(R.string.nav_more)}.performClick()
        descendants(root).first {it.isClickable && it.contentDescription==activity.getString(R.string.ui_tab_settings)}.performClick()
        assertTrue(descendants(root).filterIsInstance<TextView>().any {it.text==activity.getString(R.string.ui_server_config)})
        assertTrue(descendants(root).filterIsInstance<Button>().none {it.text==activity.getString(R.string.select_keyboard)})
        controller.pause().stop().destroy()
    }
    @Test fun selectedAppsShowMetadataAndRemovalWithoutReopeningThePicker() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup();val activity=controller.get()
        val pkg="com.example.selected"
        org.robolectric.Shadows.shadowOf(activity.packageManager).installPackage(android.content.pm.PackageInfo().apply {
            packageName=pkg;versionName="2.3.4"
            applicationInfo=android.content.pm.ApplicationInfo().apply {packageName=pkg;nonLocalizedLabel="Selected app";uid=10060}
        })
        var removed=""
        val selected=SelectedAppsView(activity) {removed=it};selected.setPackages(listOf(pkg))
        val list=descendants(selected).filterIsInstance<ListView>().single()
        repeat(150) {if(list.adapter.count==0) {Thread.sleep(10);org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()}}
        assertEquals(1,list.adapter.count)
        val row=list.adapter.getView(0,null,list)
        assertTrue(descendants(row).filterIsInstance<ImageView>().any {it.drawable!=null})
        assertTrue(descendants(row).filterIsInstance<TextView>().any {it.text.contains(pkg) && it.text.contains("2.3.4")})
        descendants(row).filterIsInstance<Button>().single().performClick();assertEquals(pkg,removed)
        selected.close();controller.pause().stop().destroy()
    }
    @Test fun dayNavigationAndPicker() { exercise("day") }
    @Test @Config(qualifiers="w360dp-h780dp-night-xxhdpi") fun nightNavigationAndPicker() { exercise("night") }
    @Test fun pickerSelectsMultipleAppsAcrossSearches() {
        val controller=Robolectric.buildActivity(MainActivity::class.java).setup(); val activity=controller.get()
        for((index,pkg) in listOf("com.example.first","com.example.second").withIndex()) {
            org.robolectric.Shadows.shadowOf(activity.packageManager).installPackage(android.content.pm.PackageInfo().apply {
                packageName=pkg;versionName="1.2.3"
                applicationInfo=android.content.pm.ApplicationInfo().apply {packageName=pkg;nonLocalizedLabel=if(index==0) "Điện thoại" else "Ứng dụng hai";uid=10050+index}
            })
        }
        var saved=emptyList<String>()
        val picker=AppPickerDialog(activity,emptyList()) { saved=it }; picker.show()
        val views=descendants(picker.window!!.decorView);val list=views.filterIsInstance<ListView>().first();val search=views.filterIsInstance<EditText>().first()
        repeat(100) { if(list.adapter.count<2) {Thread.sleep(10);org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()} }
        search.setText("dien thoai");assertEquals(1,list.adapter.count)
        list.adapter.getView(0,null,list).performClick()
        assertTrue(descendants(list.adapter.getView(0,null,list)).filterIsInstance<CheckBox>().first().isChecked)
        search.setText("com.example.second");assertEquals(1,list.adapter.count);list.adapter.getView(0,null,list).performClick()
        search.setText("dien thoai");assertTrue(descendants(list.adapter.getView(0,null,list)).filterIsInstance<CheckBox>().first().isChecked)
        views.filterIsInstance<Button>().first { it.text==activity.getString(R.string.ui_done) }.performClick()
        assertEquals(listOf("com.example.first","com.example.second"),saved)
        controller.pause().stop().destroy()
    }
    @Test fun notificationCallbacksSkipUnselectedAndSummariesAndClearOnDisconnect() {
        val service=Robolectric.buildService(AppNotificationService::class.java).create().get()
        NotificationRelay.configure(AgentConfig("https://example.com","token",notificationPackages=listOf("com.example.app"),notificationsEnabled=true))
        NotificationRelay.listenerConnected=true
        fun post(pkg:String,summary:Boolean=false) {
            val n=android.app.Notification().apply {extras=android.os.Bundle().apply {putCharSequence(android.app.Notification.EXTRA_TITLE,"Title");putCharSequence(android.app.Notification.EXTRA_TEXT,"Text")};if(summary)flags=android.app.Notification.FLAG_GROUP_SUMMARY}
            service.onNotificationPosted(android.service.notification.StatusBarNotification(pkg,pkg,1,"tag",10001,0,0,n,android.os.Process.myUserHandle(),1L))
        }
        post("com.other.app");post("com.example.app",true);assertEquals(0,NotificationRelay.queued())
        post("com.example.app");assertEquals(1,NotificationRelay.queued())
        assertEquals("Text",NotificationRelay.batch("https://example.com","token")!!.getJSONArray("events").getJSONObject(0).getString("text"))
        service.onListenerDisconnected();assertEquals(0,NotificationRelay.queued());assertFalse(NotificationRelay.accepts("com.example.app"));service.onDestroy()
    }
}
