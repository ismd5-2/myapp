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
        button(getString(R.string.connect)) {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 44)
            }
            if (!url.text.toString().startsWith("https://") || token.text.length != 89) {
                setStatus(getString(R.string.enter_config))
            } else startAgent(AgentService.ACTION_CONNECT)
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
        unregisterReceiver(receiver)
        super.onStop()
    }

    override fun onDestroy() {
        Shizuku.removeRequestPermissionResultListener(permissionListener)
        Shizuku.removeBinderReceivedListener(receivedListener)
        super.onDestroy()
    }
}
