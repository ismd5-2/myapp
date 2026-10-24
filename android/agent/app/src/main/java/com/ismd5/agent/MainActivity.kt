package com.ismd5.agent

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.provider.Settings
import android.os.*
import android.text.InputType
import android.view.*
import android.widget.*
import androidx.core.view.*
import rikka.shizuku.Shizuku

class MainActivity : Activity() {
    private lateinit var ui: AgentUi
    private lateinit var url: EditText
    private lateinit var token: EditText
    private lateinit var store: AgentConfigStore
    private lateinit var body: FrameLayout
    private lateinit var pageScroll: ScrollView
    private lateinit var footer: LinearLayout
    private lateinit var badge: TextView
    private lateinit var status: TextView
    private lateinit var preview: TextView
    private lateinit var updateStatus: TextView
    private lateinit var updateInstall: Button
    private lateinit var updatePrompt: UpdatePrompt
    private var activityStopped=true
    private lateinit var hotStatus: TextView
    private lateinit var hotRollback: Button
    private lateinit var controlChoice:Switch
    private lateinit var controlMode:Spinner
    private lateinit var imageInterval:Spinner
    private lateinit var controlStatus:TextView
    private val controlPrefs by lazy {AgentControlPrefs(this)}
    private var restoringControl=false
    private var pairingWarningRefresh:(()->Unit)?=null
    private var embeddedSetupDialog:AlertDialog?=null
    private var promptOnEmbeddedFailure=false
    private var pendingEmbeddedFailure:Int?=null
    private val intervals=listOf(500,1000,2000,3000,5000,10000)
    private lateinit var remoteChoice: Switch
    private lateinit var networkChoice: Switch
    private lateinit var notificationChoice: Switch
    private lateinit var networkSummary: SelectedAppsView
    private lateinit var notificationSummary: SelectedAppsView
    private lateinit var remoteState: TextView
    private lateinit var networkState: TextView
    private lateinit var notificationState: TextView
    private lateinit var tokenVisibility: Switch
    private lateinit var pages: List<LinearLayout>
    private val tabs = mutableListOf<LinearLayout>()
    private var current = AgentConfig()
    private var tab = 0
    private var syncing = false
    private var networkStarting = false
    private var notificationPermissionPending = false
    private var dirty = false
    private var receiverRegistered = false
    private val handler = Handler(Looper.getMainLooper())
    private val saveDraft = Runnable { persist() }
    private val permissionListener = Shizuku.OnRequestPermissionResultListener { _, result ->
        setStatus(getString(if (result == PackageManager.PERMISSION_GRANTED) R.string.permission_granted else R.string.permission_denied)); sync()
    }
    private val receivedListener = Shizuku.OnBinderReceivedListener { sync() }
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != AgentService.ACTION_STATUS) return
            intent.getStringExtra(AgentService.EXTRA_MESSAGE)?.let { setStatus(it) }
            intent.getStringExtra(AgentService.EXTRA_PREVIEW)?.let { preview.text = it }
            if (intent.getStringExtra("source") == "network") networkStarting = false
            sync()
        }
    }
    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(AgentAppearance.wrap(base))
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ui = AgentUi(this); store = AgentConfigStore(this)
        current = runCatching { store.load() }.getOrElse { toast(R.string.config_save_failed); AgentConfig() }
        controlPrefs.frameIntervalMs=current.frameIntervalMs
        controlPrefs.mode=current.controlMode
        NotificationRelay.configure(current)
        // OTA failure cannot prevent Agent from starting or restoring its paired ADB identity.
        AgentUpdateManager.schedule(applicationContext)
        val root = ui.column().apply { background=MorpheStyle.backdrop(ui.color(R.color.agent_background),ui.accent) }
        val header = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL; setPadding(ui.dp(20),ui.dp(16),ui.dp(20),ui.dp(16))
            setBackgroundColor(Color.TRANSPARENT)
        }
        header.addView(ImageView(this).apply { setImageResource(R.drawable.ic_agent_header); imageTintList=android.content.res.ColorStateList.valueOf(ui.accent) }, LinearLayout.LayoutParams(ui.dp(40),ui.dp(40)))
        header.addView(ui.column().apply {
            setPadding(ui.dp(12),0,ui.dp(8),0)
            addView(ui.label(getString(R.string.app_name),23f,true,ui.text))
            addView(ui.label(getString(R.string.ui_header_subtitle),12f,tint=ui.muted))
        }, LinearLayout.LayoutParams(0,-2,1f))
        badge = ui.label("",11f,true,ui.accent).apply { setPadding(ui.dp(10),ui.dp(7),ui.dp(10),ui.dp(7)); background = ui.shape(ui.color(R.color.agent_soft),28) }
        header.addView(badge); root.addView(header)
        pageScroll = ScrollView(this).apply { isFillViewport = true; clipToPadding=false; setPadding(ui.dp(16),ui.dp(20),ui.dp(16),ui.dp(20)) }
        body = FrameLayout(this); pageScroll.addView(body); root.addView(pageScroll,LinearLayout.LayoutParams(-1,0,1f))
        pages = listOf(connectionPage(), inspectorPage(), notificationsPage(), settingsPage())
        val foot = ui.column().apply { setPadding(ui.dp(18),ui.dp(8),ui.dp(18),ui.dp(8)) }
        footer = LinearLayout(this).apply {
            background=ui.shape(ui.color(R.color.agent_surface),40,ui.color(R.color.agent_stroke))
            setPadding(ui.dp(5),ui.dp(5),ui.dp(5),ui.dp(5))
            elevation=ui.dp(3).toFloat()
        }
        val names = listOf(R.string.ui_tab_connection,R.string.network_title,
            R.string.ui_tab_notifications,R.string.local_footer_postman,
            R.string.local_footer_automation,R.string.ui_tab_settings)
        val icons = listOf(R.drawable.ic_link,R.drawable.ic_radar,R.drawable.ic_notifications,
            R.drawable.ic_api_tools,R.drawable.ic_automation,R.drawable.ic_settings)
        for (i in names.indices) {
            val item = ui.column().apply {
                gravity=Gravity.CENTER; isFocusable=true; isClickable=true; contentDescription=getString(names[i]); setPadding(ui.dp(2),ui.dp(7),ui.dp(2),ui.dp(7))
                addView(ImageView(this@MainActivity).apply { setImageResource(icons[i]); importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO },LinearLayout.LayoutParams(ui.dp(22),ui.dp(22)))
                addView(ui.label(getString(names[i]),10f,true).apply { gravity=Gravity.CENTER; maxLines=2 })
                setOnClickListener {
                    if(i<3 || i==5) showTab(if(i==5) 3 else i)
                    else {
                        startActivity(Intent(this@MainActivity,LocalToolsActivity::class.java)
                            .putExtra("page",if(i==3) "api" else "scripts"))
                        @Suppress("DEPRECATION")
                        overridePendingTransition(android.R.anim.fade_in, android.R.anim.fade_out)
                    }
                }
            }
            tabs.add(item); footer.addView(item,LinearLayout.LayoutParams(0,ui.dp(68),1f))
        }
        foot.addView(footer)
        val version = runCatching { packageManager.getPackageInfo(packageName,0).versionName }.getOrDefault("")
        foot.addView(ui.label(getString(R.string.ui_footer_version,version),10f,tint=ui.muted).apply { gravity=Gravity.CENTER; setPadding(0,ui.dp(4),0,ui.dp(4)) })
        root.addView(foot); setContentView(root)
        updatePrompt=UpdatePrompt(this) { installAgentUpdate() }
        WindowCompat.setDecorFitsSystemWindows(window,false)
        WindowCompat.getInsetsController(window,root).apply {
            isAppearanceLightStatusBars=!AgentAppearance.isDark(this@MainActivity)
            isAppearanceLightNavigationBars=resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK != android.content.res.Configuration.UI_MODE_NIGHT_YES
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view,insets ->
            val bars=insets.getInsets(WindowInsetsCompat.Type.systemBars()); val ime=insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left,bars.top,bars.right,maxOf(bars.bottom,ime.bottom)); foot.visibility=if(ime.bottom>0) View.GONE else View.VISIBLE; insets
        }
        url.setText(current.origin); token.setText(current.token)
        val watcher=object: android.text.TextWatcher {
            override fun beforeTextChanged(s:CharSequence?,st:Int,c:Int,a:Int) {}
            override fun onTextChanged(s:CharSequence?,st:Int,b:Int,c:Int) { dirty=true; handler.removeCallbacks(saveDraft); handler.postDelayed(saveDraft,400) }
            override fun afterTextChanged(s:android.text.Editable?) {}
        }
        url.addTextChangedListener(watcher); token.addTextChangedListener(watcher)
        showTab(if(intent?.getBooleanExtra("open_update",false)==true) 3
            else intent?.getIntExtra("open_tab",-1)?.takeIf {it in 0..3}
                ?: savedInstanceState?.getInt("tab") ?: 0)
        if(intent?.getBooleanExtra("open_update",false)==true)
            startActivity(Intent(this,MorpheUpdateActivity::class.java))
        AgentUpdateManager.checkOnOpen(applicationContext) {
            runOnUiThread { if(!isFinishing && !isDestroyed) refreshUpdateStatus() }
        }
        HotUpdate.schedule(applicationContext)
        HotUpdate.checkOnOpen(applicationContext) {
            runOnUiThread { if (!isFinishing && !isDestroyed) refreshHotStatus() }
        }
        Shizuku.addRequestPermissionResultListener(permissionListener); Shizuku.addBinderReceivedListenerSticky(receivedListener)
        sync()
        if(controlPrefs.remote && !AgentService.connectionEnabled) connect()
        restoreControl()
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra("open_update",false)) {
            showTab(3)
            startActivity(Intent(this,MorpheUpdateActivity::class.java))
        } else intent.getIntExtra("open_tab",-1).takeIf { it in 0..3 }?.let { showTab(it) }
    }
    private fun refreshHotStatus() {
        if (!::hotStatus.isInitialized) return
        hotStatus.text = getString(R.string.hot_status,
            HotUpdate.revision(this),HotUpdate.status(this),HotUpdate.notice(this))
        if (::hotRollback.isInitialized) hotRollback.isEnabled=HotUpdate.canRollback(this)
    }
    private fun checkHotUpdate() {
        hotStatus.text = getString(R.string.hot_checking)
        Thread({
            HotUpdate.check(applicationContext)
            runOnUiThread {
                if (!isFinishing && !isDestroyed) showTab(3)
            }
        },"agent-hot-check").start()
    }
    private fun rollbackHotUpdate() {
        runCatching { HotUpdate.rollback(this) }.onFailure {
            Toast.makeText(this,getString(R.string.hot_rollback_failed),Toast.LENGTH_LONG).show()
        }
        showTab(3)
    }
    private fun refreshUpdateStatus() {
        if (!::updateStatus.isInitialized) return
        updateStatus.text = AgentUpdateManager.status(this)
        if (::updateInstall.isInitialized) updateInstall.isEnabled = AgentUpdateManager.ready(this)
    }
    private fun checkAgentUpdate(download: Boolean) {
        if(download) {
            runCatching { UpdateDownloadService.start(this) }.onFailure {
                Toast.makeText(this,R.string.update_download_start_failed,Toast.LENGTH_LONG).show()
            }
        } else {
            updateStatus.text=getString(R.string.update_checking)
            Thread({
                AgentUpdateManager.check(applicationContext)
                runOnUiThread { if(!isFinishing && !isDestroyed) refreshUpdateStatus() }
            },"agent-update-manual").start()
        }
    }
    private fun editAgentUpdateSource() {
        val input=EditText(this).apply {
            setSingleLine(true)
            setText(AgentUpdateManager.source(this@MainActivity))
            setSelection(length())
            inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setPadding(ui.dp(18),ui.dp(12),ui.dp(18),ui.dp(12))
        }
        val dialog=AlertDialog.Builder(this)
            .setTitle(R.string.update_source)
            .setMessage(R.string.update_source_hint)
            .setView(input)
            .setPositiveButton(R.string.update_saved,null)
            .setNeutralButton(R.string.update_source_default,null)
            .setNegativeButton(R.string.ui_cancel,null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if (AgentUpdateManager.setSource(this,input.text.toString())) {
                    dialog.dismiss();refreshUpdateStatus()
                } else input.error=getString(R.string.update_invalid_hint)
            }
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                AgentUpdateManager.setSource(this,AgentUpdateManager.DEFAULT_FEED)
                dialog.dismiss();refreshUpdateStatus()
            }
        }
        dialog.show()
    }
    private fun installAgentUpdate() {
        if (!AgentUpdateManager.ready(this)) {
            Toast.makeText(this,R.string.update_no_apk,Toast.LENGTH_LONG).show()
            refreshUpdateStatus()
            return
        }
        if (Build.VERSION.SDK_INT>=26 && !packageManager.canRequestPackageInstalls()) {
            Toast.makeText(this,R.string.update_install_permission,Toast.LENGTH_LONG).show()
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:"+packageName)))
            return
        }
        val uri=Uri.parse("content://"+packageName+".updates/update.apk")
        val intent=Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri,"application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            clipData=ClipData.newUri(contentResolver,"Agent APK update",uri)
        }
        runCatching { startActivity(intent) }.onFailure {
            Toast.makeText(this,R.string.update_install_failed,Toast.LENGTH_LONG).show()
        }
    }
    private fun page(title:Int,subtitle:Int): LinearLayout = ui.column().apply {
        layoutParams=FrameLayout.LayoutParams(ui.dp((resources.configuration.screenWidthDp-32).coerceIn(200,600)),-2,Gravity.TOP or Gravity.CENTER_HORIZONTAL)
        ui.section(this,getString(title),getString(subtitle))
    }
    private fun connectionPage():LinearLayout = page(R.string.ui_tab_connection,R.string.ui_connection_intro).apply {
        val session=ui.card(this,getString(R.string.ui_remote_session))
        remoteState=ui.label("",13f,true,ui.accent); session.addView(remoteState)
        remoteChoice=ui.toggle(session) { enabled -> if(!syncing) { if(enabled) connect() else {
            controlPrefs.remote=false
            startService(Intent(this@MainActivity,AgentService::class.java).setAction(AgentService.ACTION_STOP))
        }; sync() } }
        status=ui.label(getString(R.string.not_checked),12f,tint=ui.muted); session.addView(status)
        val permission=ui.card(this,getString(R.string.ui_ui_control))
        controlStatus=ui.label("",13f,true,ui.accent);permission.addView(controlStatus)
        controlMode=ui.select(permission,listOf(getString(R.string.control_embedded),getString(R.string.control_accessibility),getString(R.string.control_external))) {position ->
            if(!syncing && position!=controlPrefs.mode.ordinal) {
                if(AgentService.connectionEnabled || controlPrefs.control) {
                    toast(R.string.control_stop_before_switch);sync()
                } else {stopService(Intent(this@MainActivity,AdbPairingService::class.java));controlPrefs.mode=ControlMode.entries[position];current=current.copy(controlMode=controlPrefs.mode);changed();sync()}
            }
        }
        controlChoice=ui.toggle(permission) {enabled ->if(!syncing) {
            controlPrefs.control=enabled
            if(enabled) setupControl() else {
                promptOnEmbeddedFailure=false
                pendingEmbeddedFailure=null
                embeddedSetupDialog?.dismiss()
                stopService(Intent(this@MainActivity,AdbPairingService::class.java))
                startService(Intent(this@MainActivity,AgentService::class.java).setAction(AgentService.ACTION_CONTROL))
            }
            sync()
        }}
        ui.button(permission,getString(R.string.control_setup)) {setupControl()}
        ui.button(permission,getString(R.string.inspect_local)) {inspect()}
        val image=ui.card(this,getString(R.string.control_image_interval))
        imageInterval=ui.select(image,intervals.map {getString(R.string.control_seconds,java.text.NumberFormat.getNumberInstance(resources.configuration.locales[0]).format(it/1000.0))}) {index ->
            if(!syncing && current.frameIntervalMs!=intervals[index]) {
                current=current.copy(frameIntervalMs=intervals[index]);changed()
            }
        }
    }

    private fun inspectorPage():LinearLayout = page(R.string.network_title,R.string.ui_inspector_intro).apply {
        val apps=ui.card(this,getString(R.string.ui_selected_apps))
        networkSummary=SelectedAppsView(this@MainActivity) {pkg ->
            val remaining=current.effectiveNetworkPackages().filter {it!=pkg}
            current=current.copy(targetPackage=remaining.firstOrNull().orEmpty(),networkPackages=remaining);changed();sync()
        };apps.addView(networkSummary);ui.space(apps)
        ui.button(apps,getString(R.string.ui_choose_apps)) {
            AppPickerDialog(this@MainActivity,current.effectiveNetworkPackages()) { values ->
                current=current.copy(targetPackage=values.firstOrNull().orEmpty(),networkPackages=values); changed(); sync()
            }.show()
        }
        val session=ui.card(this,getString(R.string.ui_network_session))
        networkState=ui.label("",13f,true,ui.accent); session.addView(networkState)
        networkChoice=ui.toggle(session) { enabled -> if(!syncing) {
            if(enabled) prepareNetwork() else stopService(Intent(this@MainActivity,InspectorVpnService::class.java)); sync()
        } }
        ui.button(session,getString(R.string.network_pcap)) { exportPcap() }
    }
    private fun notificationsPage():LinearLayout = page(R.string.ui_tab_notifications,R.string.ui_notifications_intro).apply {
        val apps=ui.card(this,getString(R.string.ui_selected_apps))
        notificationSummary=SelectedAppsView(this@MainActivity) {pkg ->
            current=current.copy(notificationPackages=current.notificationPackages.filter {it!=pkg});changed();sync()
        };apps.addView(notificationSummary);ui.space(apps)
        ui.button(apps,getString(R.string.ui_choose_apps)) {
            AppPickerDialog(this@MainActivity,current.notificationPackages) { values -> current=current.copy(notificationPackages=values); changed(); sync() }.show()
        }
        val controls=ui.card(this,getString(R.string.ui_forward_notifications))
        notificationState=ui.label("",13f,true,ui.accent); controls.addView(notificationState)
        notificationChoice=ui.toggle(controls) { enabled -> if(!syncing) {
            if(!enabled) { current=current.copy(notificationsEnabled=false); changed() }
            else if(current.notificationPackages.isEmpty()) toast(R.string.ui_select_first)
            else if(!notificationAccess()) { notificationPermissionPending=true; startActivity(Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
            else enableNotifications()
            sync()
        } }
        ui.button(controls,getString(R.string.ui_notification_access)) { startActivity(Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
    }
    private fun settingsPage():LinearLayout = page(R.string.ui_tab_settings,R.string.ui_settings_intro).apply {
        val appearance=ui.card(this,getString(R.string.appearance_title))
        ui.button(appearance,getString(R.string.appearance_theme)) { appearanceThemeDialog() }
        ui.button(appearance,getString(R.string.appearance_accent)) { appearanceAccentDialog() }
        val form=ui.card(this,getString(R.string.ui_server_config))
        url=ui.field(form,getString(R.string.ui_server_url),getString(R.string.url_hint),InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        token=ui.field(form,getString(R.string.device_token),getString(R.string.ui_token_hint),InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        url.filters=arrayOf(android.text.InputFilter.LengthFilter(2048)); token.filters=arrayOf(android.text.InputFilter.LengthFilter(128))
        token.importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        tokenVisibility=ui.toggle(form,getString(R.string.ui_show_token)) {visible ->
            token.transformationMethod=if(visible) null else android.text.method.PasswordTransformationMethod.getInstance()
            token.setSelection(token.text.length)
        }

        val config=ui.card(this,getString(R.string.ui_config_management))
        ui.button(config,getString(R.string.config_export)) {
            runCatching { values().validate() }.onSuccess { persist(); pickFile(Intent.ACTION_CREATE_DOCUMENT,"application/json",51,"android-agent-config.json") }.onFailure { toast(R.string.enter_config) }
        }
        ui.button(config,getString(R.string.config_import)) { pickFile(Intent.ACTION_OPEN_DOCUMENT,"application/json",52) }

        val hot=ui.card(this,getString(R.string.hot_title))
        hotStatus=ui.label(getString(R.string.hot_status,
            HotUpdate.revision(this@MainActivity),
            HotUpdate.status(this@MainActivity), HotUpdate.notice(this@MainActivity)),13f,tint=ui.muted)
        hot.addView(hotStatus)
        ui.space(hot,7)
        ui.button(hot,getString(R.string.hot_check_now)) { checkHotUpdate() }
        hotRollback=ui.button(hot,getString(R.string.hot_rollback)) { rollbackHotUpdate() }
        hotRollback.isEnabled=HotUpdate.canRollback(this@MainActivity)
        val updates=ui.card(this,getString(R.string.update_title))
        updateStatus=ui.label(AgentUpdateManager.status(this@MainActivity),13f,tint=ui.muted)
        updates.addView(updateStatus)
        ui.space(updates,8)
        val autoCheck=ui.toggle(updates,getString(R.string.update_auto_check)) { selected ->
            if(selected!=AgentUpdateManager.enabled(this@MainActivity,AgentUpdateManager.AUTO_CHECK)) {
                AgentUpdateManager.setEnabled(this@MainActivity,AgentUpdateManager.AUTO_CHECK,selected)
                refreshUpdateStatus()
            }
        }
        autoCheck.isChecked=AgentUpdateManager.enabled(this@MainActivity,AgentUpdateManager.AUTO_CHECK)
        val autoDownload=ui.toggle(updates,getString(R.string.update_auto_download)) { selected ->
            if(selected!=AgentUpdateManager.enabled(this@MainActivity,AgentUpdateManager.AUTO_DOWNLOAD))
                AgentUpdateManager.setEnabled(this@MainActivity,AgentUpdateManager.AUTO_DOWNLOAD,selected)
        }
        autoDownload.isChecked=AgentUpdateManager.enabled(this@MainActivity,AgentUpdateManager.AUTO_DOWNLOAD)
        ui.space(updates,7)
        ui.button(updates,getString(R.string.update_check)) { checkAgentUpdate(false) }
        ui.button(updates,getString(R.string.update_download)) {
            startActivity(Intent(this@MainActivity,MorpheUpdateActivity::class.java))
        }
        updateInstall=ui.button(updates,getString(R.string.update_install)) { installAgentUpdate() }
        updateInstall.isEnabled=false
        ui.button(updates,getString(R.string.update_source_edit)) { editAgentUpdateSource() }
        val access=ui.card(this,getString(R.string.ui_keyboard_background))
        ui.button(access,getString(R.string.input_access_setup)) {startActivity(Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS))}
        ui.button(access,getString(R.string.input_keyboard_select)) {(getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager).showInputMethodPicker()}
        ui.button(access,getString(R.string.battery_settings)) { startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,android.net.Uri.parse("package:$packageName"))) }
        val tools=ui.card(this,getString(R.string.ui_tools))
        ui.button(tools,getString(R.string.inspect_local)) { inspect() }
        preview=ui.label(getString(R.string.preview),12f,tint=ui.muted).apply { typeface=Typeface.MONOSPACE; setTextIsSelectable(true) }
        ui.toggle(tools,getString(R.string.ui_show_elements)) {expanded -> preview.visibility=if(expanded) View.VISIBLE else View.GONE}
        preview.visibility=View.GONE;tools.addView(preview)

    }
    private fun appearanceThemeDialog() {
        val modes=listOf("system","light","dark")
        AlertDialog.Builder(this).setTitle(R.string.appearance_theme)
            .setSingleChoiceItems(arrayOf(getString(R.string.appearance_system),getString(R.string.appearance_light),getString(R.string.appearance_dark)),
                modes.indexOf(AgentAppearance.mode(this))) { dialog,index ->
                AgentAppearance.setMode(this,modes[index]);dialog.dismiss();recreate()
            }.setNegativeButton(R.string.ui_cancel,null).show()
    }
    private fun appearanceAccentDialog() {
        val field=EditText(this).apply {
            setSingleLine(true);setText(AgentAppearance.hex(this@MainActivity))
            hint="#5B7FE8";inputType=InputType.TYPE_CLASS_TEXT
            setPadding(ui.dp(20),ui.dp(14),ui.dp(20),ui.dp(14))
        }
        val dialog=AlertDialog.Builder(this).setTitle(R.string.appearance_accent).setView(field)
            .setPositiveButton(R.string.appearance_save,null).setNegativeButton(R.string.ui_cancel,null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if(AgentAppearance.setAccent(this,field.text.toString().trim())) {
                    dialog.dismiss();recreate()
                } else field.error=getString(R.string.appearance_invalid_color)
            }
        }
        dialog.show()
    }
    private fun showTab(index:Int) {
        val selected = index.coerceIn(0, pages.lastIndex)
        if (selected == tab && body.childCount > 0) {
            if (selected == 3) { refreshHotStatus(); refreshUpdateStatus() }
            sync()
            return
        }
        val hasPrevious = body.childCount > 0
        body.animate().cancel()
        tab = selected
        body.removeAllViews()
        body.addView(pages[tab])
        // Reset the old tab's scroll offset before the next measurement, rather
        // than sliding the previous page through the destination's new content.
        pageScroll.scrollTo(0, 0)
        if (hasPrevious) {
            body.alpha = 0f
            body.translationY = ui.dp(10).toFloat()
            body.animate().alpha(1f).translationY(0f).setDuration(190L)
                .setInterpolator(android.view.animation.DecelerateInterpolator()).start()
        } else {
            body.alpha = 1f
            body.translationY = 0f
        }
        val selectedFooter=if(tab==3) 5 else tab
        tabs.forEachIndexed { i,item ->
            item.isSelected=i==selectedFooter; item.background=ui.shape(if(i==selectedFooter) ui.color(R.color.agent_soft) else Color.TRANSPARENT,34)
            (item.getChildAt(0) as ImageView).imageTintList=android.content.res.ColorStateList.valueOf(if(i==selectedFooter) ui.accent else ui.muted)
            (item.getChildAt(1) as TextView).setTextColor(if(i==selectedFooter) ui.accent else ui.muted)
        }
        if(tab!=3) tokenVisibility.isChecked=false
        sync()
    }
    private fun values()=current.copy(origin=url.text.toString().trim(),token=token.text.toString().trim())
    private fun changed() { dirty=true; persist() }
    private fun persist() {
        handler.removeCallbacks(saveDraft)
        if(!dirty) return
        runCatching { values().also { store.save(it); current=it } }.onSuccess { dirty=false }.onFailure { toast(R.string.config_save_failed) }
    }
    private fun sync() {
        if(!::remoteChoice.isInitialized || !::notificationChoice.isInitialized) return
        syncing=true
        controlMode.setSelection(controlPrefs.mode.ordinal)
        imageInterval.setSelection(intervals.indexOf(current.frameIntervalMs).coerceAtLeast(0))
        controlChoice.isChecked=controlPrefs.control
        controlStatus.text=getString(if(!controlPrefs.control) R.string.ui_session_off else if(controlReady()) R.string.control_ready else if(restoringControl || AdbPairingService.running) R.string.starting else R.string.control_needs_setup)
        remoteChoice.isChecked=AgentService.connectionEnabled || controlPrefs.remote
        networkChoice.isChecked=NetworkCapture.running
        notificationChoice.isChecked=current.notificationsEnabled && notificationAccess()
        networkChoice.isEnabled=!networkStarting
        badge.text=getString(if(AgentService.connected) R.string.ui_connected else R.string.ui_offline)
        remoteState.text=getString(if(AgentService.connected) R.string.ui_connected else if(AgentService.connectionEnabled) R.string.ui_connecting else R.string.ui_session_off)
        networkState.text=getString(if(networkStarting) R.string.starting else if(NetworkCapture.running) R.string.network_active else R.string.network_stopped)
        notificationState.text=getString(if(!notificationAccess()) R.string.ui_access_missing else if(current.notificationsEnabled && NotificationRelay.listenerConnected) R.string.ui_notifications_active else if(current.notificationsEnabled) R.string.ui_notifications_waiting else R.string.ui_session_off)
        networkSummary.setPackages(current.effectiveNetworkPackages()); notificationSummary.setPackages(current.notificationPackages)
        syncing=false
    }
    private fun connect() {
        runCatching {
            values().copy(targetPackage="",networkPackages=emptyList(),notificationPackages=emptyList()).validate()
            if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS),44)
            dirty=true; persist()
            startForegroundService(Intent(this,AgentService::class.java).setAction(AgentService.ACTION_CONNECT).putExtra(AgentService.EXTRA_URL,values().origin).putExtra(AgentService.EXTRA_TOKEN,values().token))
        }.onFailure { toast(R.string.enter_config) }
    }
    private fun inspect() {
        if(!controlPrefs.control || !controlReady()) {setupControl();return}
        startForegroundService(Intent(this,AgentService::class.java).setAction(AgentService.ACTION_INSPECT))
    }
    private fun controlReady()=when(controlPrefs.mode) {
        ControlMode.ACCESSIBILITY -> AgentAccessibilityService.active!=null
        ControlMode.EMBEDDED -> EmbeddedAdb.control()!=null
        ControlMode.EXTERNAL -> shizukuReady()
    }
    private fun restoreControl() {
        if(!controlPrefs.control || restoringControl || AdbPairingService.running) return
        if(controlPrefs.mode==ControlMode.EXTERNAL) LegacyShizukuProvider.activate(this)
        if(controlPrefs.mode==ControlMode.EMBEDDED && !controlReady()) {
            startEmbedded(false)
        } else if(controlReady()) startForegroundService(Intent(this,AgentService::class.java).setAction(AgentService.ACTION_CONTROL))
    }
    private fun setupControl() {
        when(controlPrefs.mode) {
            ControlMode.ACCESSIBILITY -> {
                controlPrefs.control=true
                startActivity(Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
            ControlMode.EXTERNAL -> {controlPrefs.control=true;LegacyShizukuProvider.activate(this);requestShizuku()}
            ControlMode.EMBEDDED -> {
                controlPrefs.control=true
                if(controlReady()) startForegroundService(Intent(this,AgentService::class.java).setAction(AgentService.ACTION_CONTROL))
                else startEmbedded(false,true)
            }
        }
    }
    private fun embeddedDialog()=embeddedDialog(null)
    private fun embeddedDialog(error:Int?) {
        if(embeddedSetupDialog?.isShowing==true) return
        val content=ui.column().apply {setPadding(ui.dp(20),ui.dp(8),ui.dp(20),ui.dp(8))}
        error?.let { content.addView(ui.label(getString(it),13f,tint=ui.muted)) }
        val warning=ui.column()
        content.addView(warning)
        val refresh:()->Unit={
            warning.removeAllViews()
            AdbPairingService.headsUpWarning(this)?.let {message->
                warning.addView(ui.label(getString(message)))
                ui.button(warning,getString(R.string.pair_open_notification_settings)) {openPairNotificationSettings()}
            }
        }
        refresh()
        ui.button(content,getString(R.string.pair_begin)) {beginNotificationPairing()}
        ui.button(content,getString(R.string.control_wireless_settings)) {openWirelessSettings()}
        ui.button(content,getString(R.string.control_start)) {
            embeddedSetupDialog?.dismiss()
            controlPrefs.control=true
            startEmbedded(false,true)
        }
        AlertDialog.Builder(this).setTitle(R.string.control_embedded).setView(content)
            .setNegativeButton(R.string.ui_close,null).create().also {dialog->
                pairingWarningRefresh=refresh
                dialog.setOnDismissListener {pairingWarningRefresh=null;embeddedSetupDialog=null}
                embeddedSetupDialog=dialog
                dialog.show()
            }
    }
    private fun openPairNotificationSettings() {
        AdbPairingService.ensureChannel(this)
        val manager=getSystemService(NotificationManager::class.java)
        val appBlocked=!manager.areNotificationsEnabled() || (Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
        val intent=Intent(if(appBlocked) android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS else android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,packageName)
        if(!appBlocked) intent.putExtra(android.provider.Settings.EXTRA_CHANNEL_ID,AdbPairingService.CHANNEL)
        startActivity(intent)
    }
    private fun showEmbeddedFailure(error:Int) {
        if(!controlPrefs.control || controlPrefs.mode!=ControlMode.EMBEDDED) return
        if(activityStopped) pendingEmbeddedFailure=error else embeddedDialog(error)
    }
    private fun startEmbedded(showResult:Boolean, promptOnFailure:Boolean=false) {
        if(promptOnFailure) promptOnEmbeddedFailure=true
        if(restoringControl) {
            setStatus(getString(R.string.starting))
            return
        }
        if(EmbeddedAdb.isBusy() || AdbPairingService.running) {
            setStatus(getString(R.string.starting))
            if(promptOnEmbeddedFailure) {
                promptOnEmbeddedFailure=false
                showEmbeddedFailure(R.string.pair_error_busy)
            }
            return
        }
        // Keep startup alive if Android Settings covers the Activity during discovery/TLS.
        try {startForegroundService(Intent(this,AgentService::class.java).setAction(AgentService.ACTION_CONTROL))}
        catch(_:Exception) {
            if(showResult) toast(R.string.start_error_service)
            if(promptOnEmbeddedFailure) {
                promptOnEmbeddedFailure=false
                showEmbeddedFailure(R.string.start_error_service)
            }
            return
        }
        restoringControl=true
        setStatus(getString(R.string.starting))
        EmbeddedAdb.start(this,null,{controlPrefs.control && controlPrefs.mode==ControlMode.EMBEDDED}) {ok ->
            restoringControl=false
            val shouldPrompt=promptOnEmbeddedFailure
            promptOnEmbeddedFailure=false
            if(controlPrefs.control && controlPrefs.mode==ControlMode.EMBEDDED) {
                if(showResult) toast(if(ok) R.string.control_ready else EmbeddedAdb.lastStartFailure.message)
                if(!ok) {
                    val failure=EmbeddedAdb.lastStartFailure
                    setStatus(getString(failure.message))
                    if(shouldPrompt && failure!=AdbStartFailure.CANCELLED) showEmbeddedFailure(failure.message)
                }
                if(ok) {
                    pendingEmbeddedFailure=null
                    embeddedSetupDialog?.dismiss()
                    startForegroundService(Intent(this,AgentService::class.java).setAction(AgentService.ACTION_CONTROL))
                }
            }
            sync()
        }
    }
    private fun openWirelessSettings() {
        runCatching {startActivity(Intent("android.settings.WIRELESS_DEBUGGING_SETTINGS"))}
            .onFailure {startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS))}
    }
    private fun beginNotificationPairing() {
        if(controlPrefs.mode!=ControlMode.EMBEDDED) return
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS),45)
            return
        }
        if(!AdbPairingService.notificationsAllowed(this)) {
            showPairNotificationWarning(R.string.pair_popup_required)
            return
        }
        AdbPairingService.headsUpWarning(this)?.let {showPairNotificationWarning(it);return}
        startNotificationPairing()
    }
    private fun showPairNotificationWarning(message:Int) {
        AlertDialog.Builder(this).setTitle(R.string.pair_title).setMessage(message)
            .setPositiveButton(R.string.pair_open_notification_settings) {_,_->openPairNotificationSettings()}
            .setNegativeButton(R.string.ui_cancel,null).show()
    }
    private fun startNotificationPairing() {
        runCatching {
            startForegroundService(Intent(this,AdbPairingService::class.java).setAction(AdbPairingService.BEGIN))
            openWirelessSettings()
        }.onFailure {toast(R.string.control_pair_failed)}
    }
    override fun onRequestPermissionsResult(requestCode:Int,permissions:Array<out String>,grantResults:IntArray) {
        super.onRequestPermissionsResult(requestCode,permissions,grantResults)
        if(requestCode==45) {
            if(grantResults.firstOrNull()==PackageManager.PERMISSION_GRANTED) beginNotificationPairing()
            else showPairNotificationWarning(R.string.pair_popup_required)
        }
    }
    private fun shizukuReady()=runCatching { Shizuku.pingBinder() && Shizuku.checkSelfPermission()==PackageManager.PERMISSION_GRANTED }.getOrDefault(false)
    private fun requestShizuku() {
        runCatching {
            if(!Shizuku.pingBinder()) { toast(R.string.open_shizuku); return }
            if(shizukuReady()) toast(R.string.already_granted) else Shizuku.requestPermission(321)
        }.onFailure { toast(R.string.open_shizuku) }
    }
    private fun prepareNetwork() {
        if(current.effectiveNetworkPackages().isEmpty()) { toast(R.string.ui_select_first); return }
        runCatching {
            current.effectiveNetworkPackages().forEach { require(packageManager.getApplicationInfo(it,0).uid!=applicationInfo.uid) }
            networkStarting=true
            val consent=android.net.VpnService.prepare(this)
            if(consent==null) startNetwork() else startActivityForResult(consent,54)
        }.onFailure { networkStarting=false; toast(R.string.network_failed) }
    }
    private fun startNetwork() {
        startForegroundService(Intent(this,InspectorVpnService::class.java).putStringArrayListExtra("packages",ArrayList(current.effectiveNetworkPackages())))
    }
    private fun notificationAccess()=getSystemService(NotificationManager::class.java).isNotificationListenerAccessGranted(ComponentName(this,AppNotificationService::class.java))
    private fun enableNotifications() {
        current=current.copy(notificationsEnabled=true); changed()
        android.service.notification.NotificationListenerService.requestRebind(ComponentName(this,AppNotificationService::class.java))
    }
    private fun exportPcap() {
        if(NetworkCapture.running || networkStarting) { toast(R.string.network_stop_export); return }
        if(!java.io.File(filesDir,"network-last.pcap").exists()) { toast(R.string.network_no_capture); return }
        pickFile(Intent.ACTION_CREATE_DOCUMENT,"application/vnd.tcpdump.pcap",53,"android-agent-network.pcap")
    }
    private fun pickFile(action:String,type:String,code:Int,name:String?=null) {
        startActivityForResult(Intent(action).addCategory(Intent.CATEGORY_OPENABLE).setType(type).apply { name?.let { putExtra(Intent.EXTRA_TITLE,it) } },code)
    }
    @Deprecated("Framework Activity result callbacks")
    override fun onActivityResult(code:Int,result:Int,data:Intent?) {
        super.onActivityResult(code,result,data)
        if(code==54) { if(result==RESULT_OK) startNetwork() else { networkStarting=false; sync() }; return }
        if(result!=RESULT_OK) return
        val uri=data?.data ?: return
        runCatching {
            when(code) {
                51 -> contentResolver.openOutputStream(uri,"wt")!!.use { it.write(values().validate().json().toString(2).toByteArray()) }
                52 -> {
                    val bytes=contentResolver.openInputStream(uri)!!.use { input ->
                        val out=java.io.ByteArrayOutputStream(); val buffer=ByteArray(1024)
                        while(out.size()<=65536) { val n=input.read(buffer); if(n<0) break; out.write(buffer,0,n) }
                        require(out.size()<=65536); out.toByteArray()
                    }
                    val imported=AgentConfig.parse(String(bytes,Charsets.UTF_8)).copy(notificationsEnabled=false)
                    stopService(Intent(this,AdbPairingService::class.java))
                    EmbeddedAdb.stop()
                    controlPrefs.remote=false;controlPrefs.control=false
                    stopService(Intent(this,AgentService::class.java))
                    store.save(imported); current=imported; url.setText(imported.origin); token.setText(imported.token); dirty=false; sync()
                }
                53 -> { check(!NetworkCapture.running); contentResolver.openOutputStream(uri,"wt")!!.use { out -> java.io.File(filesDir,"network-last.pcap").inputStream().use { it.copyTo(out) } } }
            }
        }.onSuccess { toast(R.string.config_done) }.onFailure { toast(R.string.config_invalid) }
    }
    private fun setStatus(value:String) { runOnUiThread { if(::status.isInitialized) status.text=value } }
    private fun toast(id:Int) { Toast.makeText(this,getString(id),Toast.LENGTH_LONG).show() }
    override fun onStart() { super.onStart(); androidx.core.content.ContextCompat.registerReceiver(this,receiver,IntentFilter(AgentService.ACTION_STATUS),androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED); receiverRegistered=true }
    override fun onResume() {
        super.onResume()
        if(::updatePrompt.isInitialized) updatePrompt.start(opened=activityStopped)
        activityStopped=false
        pairingWarningRefresh?.invoke()
        if(controlReady()) { pendingEmbeddedFailure=null;embeddedSetupDialog?.dismiss() }
        else pendingEmbeddedFailure?.let { failure ->
            pendingEmbeddedFailure=null
            showEmbeddedFailure(failure)
        }
        if(notificationPermissionPending) { notificationPermissionPending=false; if(notificationAccess()) enableNotifications() }
        restoreControl();sync()
        if (::updateStatus.isInitialized) refreshUpdateStatus()
        if (::hotStatus.isInitialized) refreshHotStatus()
    }
    override fun onStop() {
        if(::updatePrompt.isInitialized) updatePrompt.stop()
        activityStopped=true
        persist(); tokenVisibility.isChecked=false; if(receiverRegistered) { unregisterReceiver(receiver); receiverRegistered=false }; super.onStop() }
    override fun onSaveInstanceState(out:Bundle) { out.putInt("tab",tab); super.onSaveInstanceState(out) }
    override fun onDestroy() { networkSummary.close();notificationSummary.close();handler.removeCallbacks(saveDraft); Shizuku.removeRequestPermissionResultListener(permissionListener); Shizuku.removeBinderReceivedListener(receivedListener); super.onDestroy() }
}
