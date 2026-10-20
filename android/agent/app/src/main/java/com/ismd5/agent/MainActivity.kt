package com.ismd5.agent

import android.Manifest
import android.app.Activity
import android.content.*
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.ViewGroup
import android.widget.*
import rikka.shizuku.Shizuku

class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var preview: TextView
    private lateinit var url: EditText
    private lateinit var token: EditText

    private val permissionListener = Shizuku.OnRequestPermissionResultListener { requestCode, grantResult ->
        if (requestCode == 321) setStatus(if (grantResult == PackageManager.PERMISSION_GRANTED)
            getString(R.string.permission_granted) else getString(R.string.permission_denied))
    }
    private val receivedListener = Shizuku.OnBinderReceivedListener {
        setStatus("Shizuku active: UID ${runCatching { Shizuku.getUid() }.getOrNull()}")
    }
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != AgentService.ACTION_STATUS) return
            setStatus(intent.getStringExtra(AgentService.EXTRA_MESSAGE) ?: "")
            intent.getStringExtra(AgentService.EXTRA_PREVIEW)?.let { preview.text = it }
        }
    }

    private lateinit var targetPackage: EditText
    private lateinit var configStore: AgentConfigStore
    private val saveHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var configDirty = false
    private val saveDraft = Runnable { persistConfig() }
    private fun config() = AgentConfig(url.text.toString().trim(), token.text.toString().trim(), targetPackage.text.toString().trim())
    private fun toast(id: Int) = android.widget.Toast.makeText(this, getString(id), android.widget.Toast.LENGTH_LONG).show()
    private fun persistConfig() {
        saveHandler.removeCallbacks(saveDraft)
        if (!configDirty) return
        runCatching { configStore.save(config()) }.onSuccess { configDirty = false }.onFailure { toast(R.string.config_save_failed) }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 24, 24, 24)
        }
        val scroll = ScrollView(this).apply { addView(root) }
        setContentView(scroll)
        root.addView(TextView(this).apply { text = getString(R.string.app_name); textSize = 24f })
        root.addView(TextView(this).apply {
            text = getString(R.string.intro)
            textSize = 14f
        })
        status = TextView(this).apply { text = getString(R.string.not_checked); textSize = 16f }
        root.addView(status)
        fun button(label: String, fn: () -> Unit) = Button(this).apply {
            text = label; setOnClickListener { fn() }; root.addView(this)
        }
        button(getString(R.string.grant_permission)) { requestShizuku() }
        button(getString(R.string.inspect_local)) { startAgent(AgentService.ACTION_INSPECT) }
        url = EditText(this).apply {
            hint = getString(R.string.url_hint)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine(true)
        }
        token = EditText(this).apply {
            hint = getString(R.string.device_token)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine(true)
        }
        root.addView(url, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(token, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        targetPackage = EditText(this).apply { hint = getString(R.string.network_package); setSingleLine(true) }
        root.addView(targetPackage)
        url.filters = arrayOf(android.text.InputFilter.LengthFilter(2048))
        token.filters = arrayOf(android.text.InputFilter.LengthFilter(128))
        targetPackage.filters = arrayOf(android.text.InputFilter.LengthFilter(255))
        configStore = AgentConfigStore(this)
        runCatching { configStore.load() }.onSuccess {
            url.setText(it.origin); token.setText(it.token); targetPackage.setText(it.targetPackage)
        }.onFailure { toast(R.string.config_save_failed) }
        val watcher = object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                configDirty = true; saveHandler.removeCallbacks(saveDraft); saveHandler.postDelayed(saveDraft, 400)
            }
            override fun afterTextChanged(s: android.text.Editable?) {}
        }
        listOf(url, token, targetPackage).forEach { it.addTextChangedListener(watcher) }
        root.addView(TextView(this).apply { text = getString(R.string.config_hint) })
        button(getString(R.string.config_export)) {
            runCatching { config().validate() }.onSuccess {
                persistConfig()
                startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json").putExtra(Intent.EXTRA_TITLE, "android-agent-config.json"), 51)
            }.onFailure { toast(R.string.enter_config) }
        }
        button(getString(R.string.config_import)) {
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json"), 52)
        }
        button(getString(R.string.network_choose)) {
            val apps = packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
                .map { it.activityInfo.applicationInfo }.filter { it.uid != applicationInfo.uid }.distinctBy { it.packageName }
                .sortedBy { it.loadLabel(packageManager).toString() }
            android.app.AlertDialog.Builder(this).setTitle(R.string.network_choose)
                .setItems(apps.map { it.loadLabel(packageManager).toString() + " — " + it.packageName }.toTypedArray()) { _, index ->
                    targetPackage.setText(apps[index].packageName)
                }.show()
        }
        root.addView(TextView(this).apply { text = getString(R.string.network_hint) })
        button(getString(R.string.network_start)) {
            if (NetworkCapture.running) toast(R.string.network_active)
            else {
                persistConfig()
                runCatching {
                    val pkg = targetPackage.text.toString().trim()
                    require(Regex("[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+").matches(pkg))
                    require(packageManager.getApplicationInfo(pkg, 0).uid != applicationInfo.uid)
                    val consent = android.net.VpnService.prepare(this)
                    if (consent == null) startNetwork() else startActivityForResult(consent, 54)
                }.onFailure { toast(R.string.network_failed) }
            }
        }
        button(getString(R.string.network_stop)) { stopService(Intent(this, InspectorVpnService::class.java)) }
        button(getString(R.string.network_pcap)) {
            if (NetworkCapture.running) toast(R.string.network_stop_export)
            else if (!java.io.File(filesDir, "network-last.pcap").exists()) toast(R.string.network_no_capture)
            else startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/vnd.tcpdump.pcap").putExtra(Intent.EXTRA_TITLE, "android-agent-network.pcap"), 53)
        }
        button(getString(R.string.connect)) {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 44)
            }
            if (!url.text.toString().startsWith("https://") || token.text.length != 89) {
                setStatus(getString(R.string.enter_config))
            } else { persistConfig(); startAgent(AgentService.ACTION_CONNECT) }
        }
        button(getString(R.string.enable_keyboard)) { startActivity(Intent(android.provider.Settings.ACTION_INPUT_METHOD_SETTINGS)) }
        button(getString(R.string.select_keyboard)) { (getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager).showInputMethodPicker() }
        button(getString(R.string.battery_settings)) { startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:$packageName"))) }
        button(getString(R.string.stop)) {
            startService(Intent(this, AgentService::class.java).setAction(AgentService.ACTION_STOP))
            setStatus(getString(R.string.stopping))
        }
        preview = TextView(this).apply { textSize = 12f; text = getString(R.string.preview) }
        root.addView(preview)
        Shizuku.addRequestPermissionResultListener(permissionListener)
        Shizuku.addBinderReceivedListenerSticky(receivedListener)
    }

    private fun startNetwork() {
        try {
            val pkg = targetPackage.text.toString().trim()
            require(pkg.isNotEmpty() && pkg != packageName)
            startForegroundService(Intent(this, InspectorVpnService::class.java).putExtra("package", pkg))
        } catch (_: Exception) { toast(R.string.network_failed) }
    }
    @Deprecated("Activity result API retained for this small framework Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK) return
        if (requestCode == 54) { startNetwork(); return }
        val uri = data?.data ?: return
        runCatching {
            when (requestCode) {
                51 -> contentResolver.openOutputStream(uri, "wt")!!.use { it.write(config().validate().json().toString(2).toByteArray(Charsets.UTF_8)) }
                52 -> {
                    val bytes = contentResolver.openInputStream(uri)!!.use { input ->
                        val output = java.io.ByteArrayOutputStream(); val buffer = ByteArray(1024)
                        while (output.size() <= 16384) {
                            val n = input.read(buffer); if (n < 0) break
                            output.write(buffer, 0, n)
                        }
                        require(output.size() <= 16384); output.toByteArray()
                    }
                    val imported = AgentConfig.parse(String(bytes, Charsets.UTF_8))
                    configStore.save(imported)
                    url.setText(imported.origin); token.setText(imported.token); targetPackage.setText(imported.targetPackage)
                }
                53 -> {
                    check(!NetworkCapture.running)
                    contentResolver.openOutputStream(uri, "wt")!!.use { out -> java.io.File(filesDir, "network-last.pcap").inputStream().use { it.copyTo(out) } }
                }
            }
        }.onSuccess { toast(R.string.config_done) }.onFailure { toast(R.string.config_invalid) }
    }
    private fun setStatus(text: String) { runOnUiThread { status.text = text } }

    private fun requestShizuku() {
        try {
            check(Shizuku.pingBinder()) { "Start Shizuku (wireless debugging) first" }
            when {
                Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED -> setStatus(getString(R.string.already_granted))
                Shizuku.shouldShowRequestPermissionRationale() -> setStatus(getString(R.string.open_shizuku))
                else -> Shizuku.requestPermission(321)
            }
        } catch (e: Exception) { setStatus(e.message ?: "Shizuku unavailable") }
    }

    private fun startAgent(action: String) {
        try {
            check(Shizuku.pingBinder()) { "Shizuku is not running" }
            check(Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED) { "Grant Shizuku permission first" }
            val service = Intent(this, AgentService::class.java).setAction(action)
            if (action == AgentService.ACTION_CONNECT) {
                service.putExtra(AgentService.EXTRA_URL, url.text.toString().trim())
                service.putExtra(AgentService.EXTRA_TOKEN, token.text.toString())
            }
            startForegroundService(service)
            setStatus(getString(R.string.starting))
        } catch (e: Exception) { setStatus(e.message ?: "Agent failed") }
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(AgentService.ACTION_STATUS)
        androidx.core.content.ContextCompat.registerReceiver(this, receiver, filter,
            androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun onStop() {
        persistConfig()
        unregisterReceiver(receiver)
        super.onStop()
    }

    override fun onDestroy() {
        Shizuku.removeRequestPermissionResultListener(permissionListener)
        Shizuku.removeBinderReceivedListener(receivedListener)
        super.onDestroy()
    }
}
