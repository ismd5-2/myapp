package com.ismd5.notifyvn

import android.app.AlertDialog
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** A live view of the listener and speech queue. Never shows message contents. */
internal class ReaderPanel(c: Context, openPermission: () -> Unit) : LinearLayout(c) {
    private val accent = UiAppearance.accent(c)
    private val reader = SpeechController.reader(c)
    private val listener = ListenerRecovery.get(c)
    private val pale = Color.rgb(225, 230, 255)
    private val headline = label("", 23f, Color.WHITE, true)
    private val permission = label("Cấp quyền đọc thông báo  ›", 14f, Color.WHITE, true)
    private val connection = value("Nhận tin")
    private val voice = value("Giọng đọc")
    private val count = value("Hàng chờ")
    private val update = Runnable { refresh() }
    private val observer: () -> Unit = { removeCallbacks(update); postOnAnimation(update) }

    private fun dp(v: Int) = (v * resources.displayMetrics.density + 0.5f).toInt()
    private fun label(value: String, size: Float, color: Int, bold: Boolean = false) =
        TextView(context).apply {
            text = value
            textSize = size
            setTextColor(color)
            if (bold) setTypeface(typeface, Typeface.BOLD)
        }

    private fun value(name: String) = LinearLayout(context).apply {
        orientation = VERTICAL
        addView(label(name, 12f, pale))
        addView(label("", 13f, Color.WHITE, true).apply { setPadding(0, dp(4), 0, 0) })
    }
    private fun LinearLayout.show(value: String) {
        (getChildAt(1) as TextView).text = value
    }

    init {
        orientation = VERTICAL
        val tint = if (Color.luminance(accent) > 0.28)
            MorpheStyle.blend(accent, Color.BLACK, 0.4f) else accent
        val hero = LinearLayout(c).apply {
            orientation = VERTICAL
            setPadding(dp(18), dp(10), dp(18), dp(18))
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(
                MorpheStyle.blend(Color.rgb(20, 24, 63), tint, 0.34f),
                MorpheStyle.blend(Color.rgb(30, 37, 102), tint, 0.50f))).apply {
                cornerRadius = dp(24).toFloat()
            }
        }
        val toggle = Switch(c).apply {
            tag = "reader_enabled"
            text = "Đọc tự động"
            textSize = 15f
            setTextColor(pale)
            minHeight = dp(48)
            switchPadding = dp(8)
            thumbTintList = ColorStateList.valueOf(Color.WHITE)
            trackTintList = ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                intArrayOf(Color.rgb(28, 172, 146), Color.argb(95, 255, 255, 255)))
            isChecked = AppSettings.enabled(c, AppSettings.ENABLED)
            setOnCheckedChangeListener { _, enabled ->
                AppSettings.setEnabled(c, AppSettings.ENABLED, enabled)
                if (enabled) listener.checkConnection() else reader.clear()
                refresh()
            }
        }
        hero.addView(toggle, LayoutParams(-1, -2))
        val row = LinearLayout(c).apply { gravity = Gravity.CENTER_VERTICAL }
        headline.tag = "reader_headline"
        row.addView(headline, LayoutParams(0, -2, 1f))
        if (resources.configuration.fontScale <= 1.25f) {
            row.addView(object : View(c) {
                private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    strokeCap = Paint.Cap.ROUND
                    strokeWidth = dp(3).toFloat()
                }
                private val bars = intArrayOf(3, 9, 16, 7, 28, 40, 20, 12, 31, 22, 6, 13, 4)
                override fun onDraw(canvas: Canvas) {
                    bars.forEachIndexed { i, h ->
                        ink.color = if (i in 4..9) Color.rgb(130, 248, 217) else pale
                        val x = (i + 0.5f) * width / bars.size
                        canvas.drawLine(x, (height - dp(h)) / 2f, x, (height + dp(h)) / 2f, ink)
                    }
                }
            }, LayoutParams(dp(if (resources.configuration.screenWidthDp < 360) 68 else 90), dp(48)))
        }
        hero.addView(row, LayoutParams(-1, -2).apply { bottomMargin = dp(10) })
        permission.apply {
            minHeight = dp(48)
            gravity = Gravity.CENTER_VERTICAL
            setOnClickListener { openPermission() }
        }
        hero.addView(permission)
        hero.addView(View(c).apply { setBackgroundColor(Color.argb(50, 255, 255, 255)) },
            LayoutParams(-1, dp(1)).apply { bottomMargin = dp(14) })
        val stats = LinearLayout(c)
        listOf(connection, voice, count).forEachIndexed { i, view ->
            stats.addView(view, LayoutParams(0, -2, if (i == 2) 0.8f else 1.1f))
        }
        hero.addView(stats)
        addView(hero, LayoutParams(-1, -2))
        val actions = LinearLayout(c)
        val vertical = resources.configuration.fontScale > 1.2f || resources.configuration.screenWidthDp < 340
        if (vertical) actions.orientation = VERTICAL
        fun action(title: String, icon: Int, primary: Boolean, run: () -> Unit) {
            val button = Button(c).apply {
                text = title
                textSize = 14f
                isAllCaps = false
                minHeight = dp(48)
                val ink = if (primary) UiAppearance.headerText(c) else UiAppearance.actionColor(c)
                setTextColor(ink)
                val symbol = c.getDrawable(icon)?.mutate()?.apply { setTint(ink) }
                setCompoundDrawablesRelativeWithIntrinsicBounds(symbol, null, null, null)
                compoundDrawablePadding = dp(5)
                setPadding(dp(12), dp(9), dp(12), dp(9))
                backgroundTintList = null
                background = RippleDrawable(ColorStateList.valueOf(0x33000000),
                    GradientDrawable().apply {
                        cornerRadius = dp(15).toFloat()
                        setColor(if (primary) accent else MorpheStyle.blend(UiAppearance.surface(c), accent, 0.10f))
                    }, null)
                stateListAnimator = null
                setOnClickListener { run() }
            }
            if (!primary) {
                button.tag = "reader_restart"
                button.contentDescription = "Khởi động lại dịch vụ đọc"
            }
            val params = if (vertical) LayoutParams(-1, -2) else LayoutParams(0, -2, 1f)
            if (!primary) {
                if (vertical) params.topMargin = dp(8) else params.marginStart = dp(10)
            }
            actions.addView(button, params)
        }
        action("Nghe thử", R.drawable.ic_reader_play, true) {
            if (AudioOutputs.canSpeak(c)) SpeechController.preview(c, c.getString(R.string.preview_text))
            else Toast.makeText(c, AudioOutputs.blockReason(c), Toast.LENGTH_SHORT).show()
        }
        action("Khởi động lại", R.drawable.ic_reader_restart, false) {
            ReaderHealth.record(c, ReaderEvent.RESET)
            reader.restart()
            listener.checkConnection(manual = true)
            Toast.makeText(c, "Đang khởi động lại dịch vụ đọc", Toast.LENGTH_SHORT).show()
        }
        addView(actions, LayoutParams(-1, -2).apply { topMargin = dp(12) })
        refresh()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        ReaderHealth.observe(observer)
        refresh()
    }

    override fun onDetachedFromWindow() {
        ReaderHealth.remove(observer)
        removeCallbacks(update)
        super.onDetachedFromWindow()
    }

    private fun refresh() {
        val allowed = notificationAccess(context)
        val (state, waiting) = reader.status
        val enabled = AppSettings.enabled(context, AppSettings.ENABLED)
        val online = allowed && listener.connected
        val link = when {
            !allowed -> "Chưa cấp quyền"
            online -> "Đã kết nối"
            listener.reconnecting -> "Đang nối lại"
            else -> "Đã ngắt"
        }
        permission.visibility = if (!allowed && enabled) VISIBLE else GONE
        connection.show(link)
        voice.show(when (state) {
            ReaderState.IDLE -> "Chưa chạy"
            ReaderState.READY -> "Sẵn sàng"
            ReaderState.SPEAKING -> "Đang đọc"
            ReaderState.STARTING -> "Đang mở"
            ReaderState.RECOVERING -> "Đang thử lại"
            ReaderState.FAILED -> "Lỗi bộ đọc"
        })
        count.show("$waiting tin")
        headline.text = when {
            !enabled -> "Đã tắt tự động"
            !allowed -> "Cần cấp quyền"
            !online -> link
            AudioOutputs.inCall(context) -> "Đang gọi điện"
            AppSettings.withinQuietHours(context) -> "Giờ yên lặng"
            !AudioOutputs.canSpeak(context) -> "Chờ tai nghe"
            state == ReaderState.FAILED -> "Kiểm tra giọng đọc"
            state == ReaderState.RECOVERING -> "Đang khôi phục"
            state == ReaderState.SPEAKING -> "Đang đọc"
            state == ReaderState.STARTING -> "Đang khởi tạo"
            else -> "Chờ thông báo"
        }
    }
}

internal fun showReaderLog(c: Context) {
    val time = SimpleDateFormat("dd/MM  HH:mm:ss", Locale.getDefault())
    val entries = ReaderHealth.events(c).joinToString("\n\n") { (at, event) ->
        time.format(Date(at)) + "   " + event.label
    }
    AlertDialog.Builder(c).setTitle("Nhật ký dịch vụ đọc")
        .setMessage("Chỉ lưu 24 sự kiện gần nhất trên máy, không lưu nội dung tin nhắn.\n\n" +
            entries.ifEmpty { "Chưa có sự kiện." })
        .setNeutralButton("Xóa nhật ký") { _, _ -> ReaderHealth.clear(c) }
        .setPositiveButton("Đóng", null).show()
}
