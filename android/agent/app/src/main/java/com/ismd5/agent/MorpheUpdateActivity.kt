package com.ismd5.agent

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.*
import android.provider.Settings
import android.view.*
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import kotlin.math.cos
import kotlin.math.sin

/**
 * Morphe-style release history and fullscreen OTA progress.
 * The verified download, signer, package/version and SHA-256 gates live in AgentUpdateManager.
 */
class MorpheUpdateActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private val update get() = AgentUpdateManager
    private val background = Color.rgb(8, 9, 12)
    private val surface = Color.rgb(20, 23, 29)
    private val border = Color.rgb(44, 49, 60)
    private val foreground = Color.rgb(246, 248, 251)
    private val secondary = Color.rgb(158, 167, 180)
    private val teal = Color.rgb(24, 185, 207)
    private val blue = Color.rgb(62, 108, 212)
    private val amber = Color.rgb(205, 143, 22)
    private val green = Color.rgb(39, 169, 94)
    private fun dp(value: Int): Int = (value * resources.displayMetrics.density + .5f).toInt()
    private lateinit var root: LinearLayout
    private lateinit var headerTitle: TextView
    private lateinit var headerSubtitle: TextView
    private lateinit var body: FrameLayout
    private lateinit var actions: LinearLayout
    private var stage = "initial"
    private var installAfterDownload = false
    private var progressRing: DownloadRing? = null
    private var progressLabel: TextView? = null
    private var sizeLabel: TextView? = null
    private val refresh = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed) return
            val state = update.stage(this@MorpheUpdateActivity)
            if (stage != state) {
                stage = state
                render()
                if (state == "ready" && installAfterDownload) {
                    installAfterDownload = false
                    install()
                }
            }
            if (state == "downloading") {
                val percent = update.downloadPercent(this@MorpheUpdateActivity).coerceIn(0, 100)
                progressRing?.percent = percent
                progressLabel?.text = percent.toString() + "%"
                val total = release().optLong("sizeBytes", 0L)
                if (total > 0L) {
                    // Real committed bytes, not an approximation calculated from an integer percent.
                    val bytes = update.downloadedBytes(this@MorpheUpdateActivity).coerceIn(0L, total)
                    sizeLabel?.text = String.format(Locale.getDefault(),
                        getString(R.string.morphe_update_bytes),
                        bytes / 1048576.0, total / 1048576.0)
                }
            }
            handler.postDelayed(this, 120)
        }
    }
    private fun release(): JSONObject = runCatching {
        JSONObject(getSharedPreferences("agent_update_preferences", 0)
            .getString("release", "{}") ?: "{}")
    }.getOrDefault(JSONObject())
    private fun text(label: String, size: Float, bold: Boolean = false,
                     color: Int = foreground): TextView = TextView(this).apply {
        this.text = label
        textSize = size
        setTextColor(color)
        if (bold) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setLineSpacing(dp(3).toFloat(), 1f)
    }
    private fun shape(fill: Int, corners: Int = 18, outline: Int? = null) =
        GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(corners).toFloat()
            outline?.let { setStroke(dp(1), it) }
        }
    private fun gap(parent: LinearLayout, height: Int) {
        parent.addView(View(this), LinearLayout.LayoutParams(1, dp(height)))
    }
    private fun button(title: String, emphasized: Boolean = false, action: () -> Unit) =
        TextView(this).apply {
            text = title
            textSize = 15f
            gravity = Gravity.CENTER
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            setTextColor(this@MorpheUpdateActivity.foreground)
            background = shape(if (emphasized) blue else surface, 30, if (emphasized) null else border)
            minHeight = dp(52)
            isFocusable = true
            isClickable = true
            setOnClickListener { action() }
        }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = background
        window.navigationBarColor = background
        window.decorView.systemUiVisibility = 0
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(this@MorpheUpdateActivity.background)
            setPadding(dp(16), dp(16), dp(16), dp(18))
        }
        val heading = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        heading.addView(ImageView(this).apply {
            setImageResource(R.drawable.ic_agent)
            background = shape(Color.WHITE, 25)
            setPadding(dp(4), dp(4), dp(4), dp(4))
        }, LinearLayout.LayoutParams(dp(38), dp(38)))
        val titles = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(11), 0, 0, 0)
        }
        headerTitle = text("", 15f, true)
        headerSubtitle = text("", 11f, color = secondary)
        titles.addView(headerTitle)
        titles.addView(headerSubtitle)
        heading.addView(titles, LinearLayout.LayoutParams(0, -2, 1f))
        root.addView(heading)
        body = FrameLayout(this)
        root.addView(body, LinearLayout.LayoutParams(-1, 0, 1f).apply { topMargin = dp(14) })
        actions = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(actions)
        setContentView(root)
    }
    override fun onResume() {
        super.onResume()
        handler.removeCallbacks(refresh)
        handler.post(refresh)
    }
    override fun onPause() {
        handler.removeCallbacks(refresh)
        super.onPause()
    }
    private fun render() {
        progressRing = null
        progressLabel = null
        sizeLabel = null
        body.removeAllViews()
        actions.removeAllViews()
        val info = release()
        val version = update.availableVersion(this)
            .ifBlank { info.optString("versionName", "—") }
        headerTitle.text = when (stage) {
            "downloading" -> getString(R.string.morphe_update_downloading)
            "ready" -> getString(R.string.morphe_update_ready)
            "available" -> getString(R.string.morphe_update_available)
            else -> getString(R.string.morphe_update_title)
        }
        headerSubtitle.text = getString(R.string.morphe_update_app_version, version)
        if (stage == "downloading") {
            renderDownload()
        } else {
            renderReleases(info, version)
        }
        if (stage == "available" || stage == "ready" || stage.isEmpty()) {
            val title = when (stage) {
                "ready" -> R.string.morphe_update_install
                "" -> R.string.morphe_update_check
                else -> R.string.morphe_update_download
            }
            actions.addView(button(getString(title), true) {
                when (stage) {
                    "ready" -> install()
                    "" -> Thread({ update.check(applicationContext) }, "ota-check").start()
                    else -> runCatching {
                        installAfterDownload = true
                        UpdateDownloadService.start(this)
                    }.onFailure {
                        installAfterDownload = false
                        Toast.makeText(this, R.string.morphe_update_download_failed, Toast.LENGTH_LONG).show()
                    }
                }
            }, LinearLayout.LayoutParams(-1, dp(52)).apply { bottomMargin = dp(9) })
        }
        actions.addView(button(getString(R.string.morphe_update_close)) {
            installAfterDownload = false
            finish()
        }, LinearLayout.LayoutParams(-1, dp(50)))
    }
    private fun renderDownload() {
        val center = FrameLayout(this)
        val ring = DownloadRing()
        progressRing = ring
        center.addView(ring, FrameLayout.LayoutParams(dp(240), dp(240), Gravity.CENTER))
        val numbers = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
        }
        progressLabel = text("0%", 34f, true).apply { gravity = Gravity.CENTER }
        sizeLabel = text("", 12f, color = secondary).apply { gravity = Gravity.CENTER }
        numbers.addView(progressLabel)
        numbers.addView(sizeLabel)
        center.addView(numbers, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        body.addView(center, FrameLayout.LayoutParams(-1, -1))
    }
    private fun renderReleases(info: JSONObject, latestVersion: String) {
        val scroller = ScrollView(this).apply {
            isFillViewport = false
            clipToPadding = false
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(2), dp(8), dp(2), dp(16))
        }
        val currentVersion = runCatching {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "—"
        }.getOrDefault("—")
        val versionCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(17), dp(18), dp(17), dp(18))
            background = shape(surface, 19, border)
        }
        val versions = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        versions.addView(text("v" + currentVersion, 13f, true, secondary),
            LinearLayout.LayoutParams(0, -2, 1f))
        versions.addView(text("  →  ", 15f, true, secondary))
        versions.addView(text("v" + latestVersion, 13f, true, teal),
            LinearLayout.LayoutParams(0, -2, 1f))
        versionCard.addView(versions)
        gap(versionCard, 14)
        versionCard.addView(text(getString(R.string.morphe_update_changes), 14f, true))
        val changes = info.optJSONObject("changes")
        val entries = listOf(
            Triple("features", R.string.morphe_update_features, blue),
            Triple("fixes", R.string.morphe_update_fixes, amber),
            Triple("improvements", R.string.morphe_update_improvements, green))
        val chips = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        var number = 0
        for ((key, title, color) in entries) {
            val amount = changes?.optJSONArray(key)?.length() ?: 0
            number += amount
            val chip = text(amount.toString() + " " + getString(title), 11f, true, Color.WHITE)
                .apply {
                    gravity = Gravity.CENTER
                    setPadding(dp(8), dp(6), dp(8), dp(6))
                    background = shape(color, 22)
                }
            chips.addView(chip, LinearLayout.LayoutParams(0, -2, 1f).apply {
                rightMargin = dp(5)
            })
        }
        versionCard.addView(chips)
        content.addView(versionCard)
        gap(content, 15)
        if (number > 0) {
            content.addView(text("v" + latestVersion, 15f, true, foreground))
            gap(content, 10)
            for ((key, title, color) in entries) {
                val items = changes?.optJSONArray(key) ?: continue
                if (items.length() == 0) continue
                addChangeGroup(content, getString(title), color, items)
                gap(content, 9)
            }
        } else {
            addChangeGroup(content, getString(R.string.morphe_update_changes), teal,
                JSONArray().put(info.optString("notes").take(1500)
                    .ifBlank { getString(R.string.morphe_update_no_notes) }))
        }
        val history = info.optJSONArray("history")
        if (history != null && history.length() > 0) {
            gap(content, 9)
            content.addView(text(getString(R.string.morphe_update_history), 14f, true, secondary))
            gap(content, 8)
            for (i in 0 until minOf(10, history.length())) {
                val item = history.optJSONObject(i) ?: continue
                addHistoryItem(content, item)
            }
        }
        scroller.addView(content)
        body.addView(scroller, FrameLayout.LayoutParams(-1, -1))
    }
    private fun addChangeGroup(parent: LinearLayout, title: String, color: Int, values: JSONArray) {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = shape(surface, 12, border)
        }
        val groupTitle = text(title + "  ·  " + values.length(), 13f, true, color)
        card.addView(groupTitle)
        for (i in 0 until minOf(values.length(), 20)) {
            gap(card, 6)
            val message = values.optString(i).take(220)
            card.addView(text("•  " + message, 12f))
        }
        parent.addView(card, LinearLayout.LayoutParams(-1, -2))
    }
    private fun addHistoryItem(parent: LinearLayout, item: JSONObject) {
        val version = item.optString("versionName")
        if (version.isBlank()) return
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
            background = shape(surface, 10, border)
        }
        val headline = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        headline.addView(text("●", 15f, true, secondary),
            LinearLayout.LayoutParams(dp(25), -2))
        headline.addView(text("v" + version, 13f, true),
            LinearLayout.LayoutParams(0, -2, 1f))
        headline.addView(text(item.optString("date"), 11f, color = secondary))
        row.addView(headline)
        val notes = item.optString("notes").take(250)
        if (notes.isNotBlank()) {
            val detail = text(notes, 12f, color = secondary).apply {
                visibility = View.GONE
                setPadding(dp(25), dp(6), 0, 0)
            }
            row.addView(detail)
            row.setOnClickListener {
                detail.visibility = if (detail.visibility == View.VISIBLE) View.GONE else View.VISIBLE
            }
        }
        parent.addView(row, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(5) })
    }
    private fun install() {
        if (!update.ready(this)) {
            Toast.makeText(this, R.string.morphe_update_invalid, Toast.LENGTH_SHORT).show()
            return
        }
        if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + packageName)))
            return
        }
        val uri = Uri.parse("content://" + packageName + ".updates/update.apk")
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            clipData = ClipData.newUri(contentResolver, "Verified APK", uri)
        }
        runCatching { startActivity(intent) }.onFailure {
            Toast.makeText(this, R.string.morphe_update_install_failed, Toast.LENGTH_LONG).show()
        }
    }
    private inner class DownloadRing : View(this@MorpheUpdateActivity) {
        var percent = 0
            set(value) { if (field != value) { field = value; invalidate() } }
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            strokeWidth = dp(6).toFloat()
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
            style = Paint.Style.STROKE
        }
        private val path = Path()
        private var phase = 0f
        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val cx = width / 2f
            val cy = height / 2f
            val radius = minOf(width, height) * .395f
            val rect = RectF(cx - radius, cy - radius, cx + radius, cy + radius)
            paint.color = border
            paint.strokeWidth = dp(6).toFloat()
            canvas.drawArc(rect, 0f, 360f, false, paint)
            val sweep = percent.coerceIn(0, 100) * 3.6f
            if (sweep > 0f) {
                paint.color = teal
                paint.strokeWidth = dp(6).toFloat()
                if (percent >= 96) {
                    canvas.drawArc(rect, -90f, sweep, false, paint)
                } else {
                    path.reset()
                    val steps = maxOf(4, (sweep * 1.8f).toInt())
                    for (step in 0..steps) {
                        val fraction = step.toFloat() / steps
                        val angle = (-90f + sweep * fraction) * Math.PI / 180.0
                        val wave = sin(fraction * 11.0 * Math.PI + phase.toDouble()) * dp(4)
                        val r = radius + wave.toFloat()
                        val x = cx + r * cos(angle).toFloat()
                        val y = cy + r * sin(angle).toFloat()
                        if (step == 0) path.moveTo(x, y) else path.lineTo(x, y)
                    }
                    canvas.drawPath(path, paint)
                    if (hasWindowFocus()) {
                        phase += .19f
                        postInvalidateDelayed(32L)
                    }
                }
            }
        }
    }
}
