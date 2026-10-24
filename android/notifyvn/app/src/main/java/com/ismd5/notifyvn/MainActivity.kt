package com.ismd5.notifyvn

import android.app.Activity
import android.app.AlertDialog
import android.app.NotificationManager
import android.Manifest
import android.content.pm.PackageManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ClipData
import android.content.ClipboardManager
import android.net.Uri
import android.os.PowerManager
import android.content.ComponentName
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.content.res.ColorStateList
import android.text.InputType
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.Voice
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.Spinner
import android.widget.ArrayAdapter
import android.widget.AdapterView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import java.util.Locale

class MainActivity : Activity() {
    private val purple get() = UiAppearance.accent(this)
    private val dark get() = UiAppearance.foreground(this)
    private val muted get() = UiAppearance.secondary(this)
    private val isDark get() = UiAppearance.isDark(this)
    private lateinit var accessStatus: TextView
    private lateinit var audioStatus: TextView
    private lateinit var batteryStatus: TextView
    private lateinit var updateStatus: TextView
    private lateinit var installUpdateButton: Button
    private lateinit var updatePrompt: UpdatePrompt
    private var activityStopped = true
    private lateinit var voiceStatus: TextView
    private var voiceInstallPending = false

    private var currentPage = "home"

    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(if (UiAppearance.isDark(this)) R.style.AppThemeDark else R.style.AppTheme)
        super.onCreate(savedInstanceState)
        currentPage = if (intent?.getBooleanExtra("open_update",false)==true)
            "settings" else savedInstanceState?.getString("page") ?: "home"
        try {
            UpdateManager.schedule(this)
        } catch (error: Exception) {
            CrashReporter.record(this, "update-scheduler", error)
        }
        renderPage()
        updatePrompt=UpdatePrompt(this) { installReadyUpdate() }
        UpdateManager.checkOnOpen(this) { _ ->
            runOnUiThread { updateUpdateLabel() }
        }
        HotUpdate.schedule(applicationContext)
        // Signed hot config continues in the background with no visible controls.
        HotUpdate.checkOnOpen(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if(intent.getBooleanExtra("open_update",false)) {
            currentPage = "settings"
            renderPage()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("page", currentPage)
        super.onSaveInstanceState(outState)
    }

    private fun renderPage() {
        try {
            buildAndShowPage()
        } catch (error: Exception) {
            CrashReporter.record(this, "activity-render", error)
            showRecoveryScreen(error)
        }
    }

    private fun showRecoveryScreen(error: Exception) {
        val root=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(24),dp(35),dp(24),dp(24))
            setBackgroundColor(UiAppearance.background(this@MainActivity))
        }
        root.addView(text("Không thể hiển thị màn hình",20f,dark,true))
        root.addView(text("Cấu hình và lịch sử thông báo vẫn được giữ nguyên. " +
            "Bạn có thể sao chép thông tin lỗi để hỗ trợ sửa chữa.",
            14f,muted),blockParams(top=12))
        root.addView(text((error.javaClass.simpleName + ": " +
            (error.message ?: "Lỗi không xác định")).take(260),13f,dark),
            blockParams(top=14))
        root.addView(Button(this).apply {
            text="Sao chép thông tin lỗi"
            isAllCaps=false
            setOnClickListener {
                val clipboard=getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText(
                    "NotifyVN crash report",CrashReporter.latest(this@MainActivity)))
                Toast.makeText(this@MainActivity,"Đã sao chép lỗi",Toast.LENGTH_SHORT).show()
            }
        },blockParams(top=15))
        root.addView(Button(this).apply {
            text="Thử mở Trang chủ"
            isAllCaps=false
            setOnClickListener {
                currentPage="home"
                renderPage()
            }
        },blockParams(top=10))
        setContentView(root)
    }

    private fun buildAndShowPage() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background=MorpheStyle.backdrop(UiAppearance.background(this@MainActivity),purple)
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(20), dp(22), dp(20), dp(17))
            setBackgroundColor(Color.TRANSPARENT)
        }
        val headerForeground = dark
        val heading = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        heading.addView(text(getString(R.string.headline), 22f, headerForeground, true))
        heading.addView(text(when(currentPage) {
            "home" -> "Trang chủ"
            "history" -> "Lịch sử thông báo"
            else -> "Cài đặt ứng dụng"
        }, 13f, muted))
        header.addView(heading, LinearLayout.LayoutParams(0,
            LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        val indicator = text(if (AppSettings.enabled(this, AppSettings.ENABLED))
            "● Đang bật" else "○ Đang tắt", 12f, purple, true).apply {
            setPadding(dp(12),dp(9),dp(12),dp(9))
            background=GradientDrawable().apply {
                setColor(MorpheStyle.blend(UiAppearance.surface(this@MainActivity),purple,0.16f))
                cornerRadius=dp(28).toFloat()
            }
        }
        header.addView(indicator)
        root.addView(header, blockParams())

        val scroll = ScrollView(this).apply {
            isFillViewport = true
            setFillViewport(true)
            setBackgroundColor(Color.TRANSPARENT)
        }
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(4), dp(18), dp(24))
        }
        scroll.addView(column)
        when (currentPage) {
            "home" -> buildHome(column)
            "history" -> buildHistory(column)
            else -> buildSettings(column)
        }
        root.addView(scroll, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        val footer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background=GradientDrawable().apply {
                setColor(UiAppearance.surface(this@MainActivity))
                cornerRadius=dp(40).toFloat()
                setStroke(dp(1),UiAppearance.border(this@MainActivity))
            }
            setPadding(dp(6),dp(6),dp(6),dp(6))
            elevation=dp(3).toFloat()
        }
        listOf(Triple("home", "Trang chủ", R.drawable.ic_morphe_home),
               Triple("history", "Lịch sử", R.drawable.ic_morphe_history),
               Triple("settings", "Cài đặt", R.drawable.ic_settings_modern))
            .forEach { (page, label, drawable) ->
                val active = currentPage == page
                val tab = LinearLayout(this).apply {
                    orientation=LinearLayout.VERTICAL
                    gravity=Gravity.CENTER
                    isSelected=active
                    background=GradientDrawable().apply {
                        setColor(if(active) MorpheStyle.blend(UiAppearance.surface(this@MainActivity),purple,0.20f) else Color.TRANSPARENT)
                        cornerRadius=dp(34).toFloat()
                        if(active) setStroke(dp(1),MorpheStyle.blend(UiAppearance.surface(this@MainActivity),purple,0.42f))
                    }
                    addView(ImageView(this@MainActivity).apply {
                        setImageResource(drawable)
                        imageTintList=ColorStateList.valueOf(if(active) purple else muted)
                        importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO
                    },LinearLayout.LayoutParams(dp(23),dp(23)))
                    addView(text(label,13f,if(active) purple else muted,active).apply {
                        gravity=Gravity.CENTER
                        setPadding(0,dp(4),0,0)
                    })
                    setPadding(dp(8),dp(8),dp(8),dp(8))
                    minimumHeight=dp(58)
                    isClickable=true
                    isFocusable=true
                    contentDescription="Chuyển đến " + label
                    setOnClickListener {
                        if(currentPage!=page) { currentPage=page;renderPage() }
                    }
                }
                footer.addView(tab, LinearLayout.LayoutParams(0,
                    LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            }
        root.addView(footer, blockParams().apply {
            setMargins(dp(22),dp(8),dp(22),dp(16))
        })
        window.statusBarColor=UiAppearance.background(this)
        window.navigationBarColor=UiAppearance.background(this)
        val flags=(if (isDark) 0 else View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or
            View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR)
        window.decorView.systemUiVisibility=flags
        setContentView(root)
        if (Build.VERSION.SDK_INT>=30) {
            window.setDecorFitsSystemWindows(false)
            root.setOnApplyWindowInsetsListener { view,insets ->
                val bars=insets.getInsets(android.view.WindowInsets.Type.systemBars())
                val keyboard=insets.getInsets(android.view.WindowInsets.Type.ime())
                view.setPadding(bars.left,bars.top,bars.right,maxOf(bars.bottom,keyboard.bottom))
                insets
            }
            root.requestApplyInsets()
        }
        styleControls(root)
        if (currentPage == "settings") {
            updateStatuses()
            updateVoiceLabel()
        }
    }

    private fun buildHome(column: LinearLayout) {
        if (CrashReporter.latest(this).isNotBlank()) {
            val row=card(column)
            row.addView(text("Đã ghi nhận lỗi gần đây",14f,dark,true))
            row.addView(Button(this).apply {
                text="Sao chép chẩn đoán"
                isAllCaps=false
                setOnClickListener {
                    val clip=getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    clip.setPrimaryClip(ClipData.newPlainText("NotifyVN diagnostics",
                        CrashReporter.latest(this@MainActivity)))
                    Toast.makeText(this@MainActivity,"Đã sao chép",Toast.LENGTH_SHORT).show()
                }
            })
            row.addView(Button(this).apply {
                text="Xóa chẩn đoán"
                isAllCaps=false
                setOnClickListener {
                    CrashReporter.clear(this@MainActivity)
                    renderPage()
                }
            })
        }
        column.addView(text(getString(R.string.morphe_home_heading),24f,dark,true),
            blockParams(bottom=18))
        val mainCard = card(column)
        switchRow(mainCard, R.string.master_enabled, R.string.master_hint, AppSettings.ENABLED)

        section(column, "Phạm vi đọc thông báo")
        val modeCard = card(column)
        val choices = arrayOf("Đọc toàn bộ ứng dụng", "Đọc các ứng dụng được chọn")
        val selectMode = Spinner(this)
        val adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, choices)
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        selectMode.adapter = adapter
        selectMode.setSelection(if (AppSettings.readAll(this)) 0 else 1)
        selectMode.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: AdapterView<*>?) {}
            override fun onItemSelected(parent: AdapterView<*>?, view: View?,
                                        position: Int, id: Long) {
                val all = position == 0
                if (AppSettings.readAll(this@MainActivity) != all) {
                    AppSettings.setReadAll(this@MainActivity, all)
                    renderPage()
                }
            }
        }
        modeCard.addView(selectMode, blockParams(top = 8))
        section(column, "Ứng dụng loại trừ")
        val excludedCard = card(column)
        val excluded = AppSettings.excludedApps(this).sorted()
        excludedCard.addView(text(
            if (excluded.isEmpty()) "Hiện không loại trừ ứng dụng nào."
            else "Đã loại trừ: " + excluded.size + " ứng dụng",
            13f, muted))
        excluded.forEach { pkg ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            row.addView(appIcon(pkg), LinearLayout.LayoutParams(dp(35),dp(35)).apply {
                rightMargin = dp(10)
            })
            val label = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            label.addView(text(displayName(pkg),14f,dark,true))
            label.addView(text(pkg,11f,muted))
            row.addView(label,LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT,1f))
            val remove = ImageView(this).apply {
                setImageResource(android.R.drawable.ic_menu_close_clear_cancel)
                setColorFilter(purple)
                contentDescription = "Bỏ loại trừ " + displayName(pkg)
                setPadding(dp(8),dp(8),dp(8),dp(8))
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    AppSettings.setExcludedApp(this@MainActivity,pkg,false)
                    SpeechController.clearPending()
                    renderPage()
                }
            }
            row.addView(remove,LinearLayout.LayoutParams(dp(40),dp(40)))
            excludedCard.addView(row,blockParams(top=6))
        }
        excludedCard.addView(Button(this).apply {
            text = "Chọn các ứng dụng không đọc"
            isAllCaps = false
            setOnClickListener { showAppExclusions() }
        },blockParams(top=10))
        if (AppSettings.readAll(this)) {
            section(column, "Lời đọc theo ứng dụng")
            val templates=card(column)
            val common=listOf("com.zing.zalo","com.facebook.katana","com.facebook.orca")
            val packages=(common+AppSettings.templateApps(this)).distinct()
            packages.forEachIndexed { index,pkg ->
                if(index>0) separator(templates)
                appTemplateRow(templates,pkg)
            }
            templates.addView(Button(this).apply {
                text="Tùy chỉnh ứng dụng khác"
                isAllCaps=false
                setOnClickListener { showTemplateAppChooser() }
            },blockParams(top=8))
        } else {
            section(column, getString(R.string.apps_section))
            val appsCard = card(column)
            val primaryPackages = listOf(
                "com.zing.zalo", "com.facebook.katana", "com.facebook.orca")
            val selectedPackages = AppSettings.allowedApps(this).filter { it !in primaryPackages }.sorted()
            (primaryPackages + selectedPackages).forEachIndexed { index, packageId ->
                if (index > 0) separator(appsCard)
                appSwitchRow(appsCard, packageId)
            }
            val chooseApps = Button(this).apply {
                text = "Chọn thêm ứng dụng trên điện thoại"
                isAllCaps = false
                setOnClickListener { showAppPicker() }
            }
            appsCard.addView(chooseApps, blockParams(top = 10))

            }
        section(column, "Lọc thông báo nhiễu")
        val filterCard = card(column)
        filterCard.addView(text("Đã bỏ qua " + AppSettings.filteredApps(this) +
            " thông báo từ ứng dụng loại trừ và " + AppSettings.filteredNoise(this) +
            " thông báo nhiễu.",13f,dark),blockParams(top=5))
        switchRow(filterCard, "Lọc thông báo trạng thái, dịch vụ chạy nền",
            AppSettings.NOISE_FILTER_ENABLED,
            null)
        addKeywordTable(filterCard)
    }

    private fun showAppExclusions() {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val current = AppSettings.excludedApps(this)
        val visible = packageManager.queryIntentActivities(intent, 0)
            .map { it.activityInfo.packageName }
            .filter { it != packageName }
        val observed=AppSettings.observedPackages(this).filter { it!=packageName }
        val selected = current.toMutableSet()
        val packages = (visible + observed + current).distinct().sortedWith(
            compareBy<String> { it !in current }
                .thenBy { displayName(it).lowercase(Locale.getDefault()) })
        if (packages.isEmpty()) {
            Toast.makeText(this,"Không tìm thấy ứng dụng nào.",Toast.LENGTH_SHORT).show()
            return
        }

        // Fixed footer remains on screen regardless of how long the app list becomes.
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14),dp(8),dp(14),dp(10))
        }
        root.addView(text(
            "Bật công tắc để không đọc thông báo từ ứng dụng đó. " +
            "Chỉ áp dụng thay đổi khi nhấn Lưu.",13f,muted))
        val search = EditText(this).apply {
            hint = "Tìm ứng dụng..."
            setSingleLine(true)
            setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP,14f)
            contentDescription = "Tìm ứng dụng loại trừ"
            tag="exclude_search"
        }
        root.addView(search,blockParams(top=8))
        val count = text("",13f,muted)
        root.addView(count,blockParams(top=5))

        val holder = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(2),dp(5),dp(2),dp(5))
        }
        val rows = mutableListOf<Pair<String,View>>()
        fun refreshCount() {
            count.text = "Đang chọn " + selected.size + " ứng dụng để loại trừ"
        }
        packages.forEach { pkg ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(4),dp(6),dp(4),dp(6))
                tag="exclude_row_"+pkg
            }
            row.addView(appIcon(pkg),LinearLayout.LayoutParams(dp(38),dp(38)).apply {
                rightMargin = dp(10)
            })
            val labels=LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            labels.addView(text(displayName(pkg),14f,dark,true))
            labels.addView(text(pkg,11f,muted))
            row.addView(labels,LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT,1f))
            val toggle=Switch(this).apply {
                isChecked = pkg in selected
                tag = "exclude_toggle_" + pkg
                contentDescription = "Không đọc " + displayName(pkg)
                setOnCheckedChangeListener { _, checked ->
                    if (checked) selected.add(pkg) else selected.remove(pkg)
                    refreshCount()
                }
            }
            row.addView(toggle)
            row.setOnClickListener { toggle.isChecked = !toggle.isChecked }
            rows.add((displayName(pkg) + " " + pkg) to row)
        }
        refreshCount()
        val list=ScrollView(this).apply {
            isFillViewport = false
            addView(holder)
        }
        val maxListHeightDp = minOf(420,
            (resources.configuration.screenHeightDp.coerceAtLeast(360) * 0.40f).toInt())
        root.addView(list,LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,dp(maxListHeightDp)).apply {
                topMargin=dp(7)
            })
        AppSearchList.bind(this,search,holder,list,rows,maxListHeightDp,::separator)
        val footer=LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0,dp(8),0,0)
        }
        val cancel=Button(this).apply {
            text = "Hủy"
            isAllCaps = false
            tag = "exclude_cancel"
            contentDescription = "Hủy chọn ứng dụng loại trừ"
        }
        val save=Button(this).apply {
            text = "Lưu"
            isAllCaps = false
            tag = "exclude_save"
            contentDescription = "Lưu danh sách ứng dụng loại trừ"
        }
        footer.addView(cancel,LinearLayout.LayoutParams(0,dp(48),1f))
        footer.addView(save,LinearLayout.LayoutParams(0,dp(48),1f).apply {
            leftMargin = dp(10)
        })
        root.addView(footer)
        val dialog=AlertDialog.Builder(this)
            .setTitle("Ứng dụng không đọc")
            .setView(root)
            .create()
        cancel.setOnClickListener { dialog.dismiss() }
        save.setOnClickListener {
            AppSettings.setExcludedApps(this,selected)
            SpeechController.clearPending()
            dialog.dismiss()
            renderPage()
            Toast.makeText(this,"Đã lưu " + selected.size +
                " ứng dụng loại trừ",Toast.LENGTH_SHORT).show()
        }
        dialog.show()
        dialog.window?.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    }

    /** One row per keyword; edits persist immediately using the existing storage key. */
    private fun addKeywordTable(parent: LinearLayout) {
        val keywords = AppSettings.skipKeywords(this)
        val header = LinearLayout(this).apply {
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(4),dp(16),dp(4),dp(9))
        }
        header.addView(text("Từ khóa không đọc",15f,dark,true),
            LinearLayout.LayoutParams(0,-2,1f))
        header.addView(text(keywords.size.toString()+" mục",12f,muted))
        parent.addView(header)

        val table=LinearLayout(this).apply {
            tag="keyword_table"
            orientation=LinearLayout.VERTICAL
            background=GradientDrawable().apply {
                setColor(UiAppearance.surface(this@MainActivity))
                cornerRadius=dp(16).toFloat()
                setStroke(dp(1),UiAppearance.border(this@MainActivity))
            }
        }
        if(keywords.isEmpty()) {
            table.addView(text("Chưa có từ khóa",14f,muted).apply {
                setPadding(dp(12),dp(15),dp(12),dp(15))
            })
        } else {
            keywords.forEachIndexed { index,keyword ->
                if(index>0) table.addView(View(this).apply {
                    setBackgroundColor(UiAppearance.border(this@MainActivity))
                },LinearLayout.LayoutParams(-1,dp(1)))
                val row=LinearLayout(this).apply {
                    tag="keyword_row_"+index
                    orientation=LinearLayout.HORIZONTAL
                    gravity=Gravity.CENTER_VERTICAL
                    setPadding(dp(12),dp(7),dp(7),dp(7))
                    minimumHeight=dp(56)
                }
                val label=text(keyword,14f,dark).apply {
                    tag="keyword_text_"+index
                    maxLines=3
                    setPadding(0,dp(3),dp(7),dp(3))
                }
                row.addView(label,LinearLayout.LayoutParams(0,-2,1f))
                val edit=ImageView(this).apply {
                    tag="keyword_edit_"+index
                    contentDescription="Sửa từ khóa "+keyword
                    setImageResource(android.R.drawable.ic_menu_edit)
                    imageTintList=ColorStateList.valueOf(purple)
                    isClickable=true;isFocusable=true
                    setPadding(dp(11),dp(11),dp(11),dp(11))
                    setOnClickListener { showSingleKeywordEditor(keyword) }
                }
                row.addView(edit,LinearLayout.LayoutParams(dp(46),dp(46)))
                val delete=ImageView(this).apply {
                    tag="keyword_delete_"+index
                    contentDescription="Xóa từ khóa "+keyword
                    setImageResource(android.R.drawable.ic_menu_delete)
                    imageTintList=ColorStateList.valueOf(
                        if(isDark) Color.rgb(255,147,154) else Color.rgb(187,63,78))
                    isClickable=true;isFocusable=true
                    setPadding(dp(11),dp(11),dp(11),dp(11))
                    setOnClickListener { confirmDeleteKeyword(keyword) }
                }
                row.addView(delete,LinearLayout.LayoutParams(dp(46),dp(46)))
                table.addView(row)
            }
        }
        parent.addView(table,blockParams(top=3))
        val addButton=Button(this).apply {
            tag="keyword_add"
            text="＋ Thêm từ khóa"
            contentDescription="Thêm từ khóa không đọc"
            setOnClickListener { showSingleKeywordEditor(null) }
        }
        parent.addView(addButton,blockParams(top=12))
    }

    private fun applyKeywordChanges(keywords: List<String>) {
        AppSettings.setSkipKeywords(this,keywords.joinToString("\n"))
        SpeechController.clearPending()
        renderPage()
    }

    private fun showSingleKeywordEditor(previous:String?) {
        val input=EditText(this).apply {
            tag="keyword_single_input"
            setSingleLine(true)
            inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            hint="Nhập từ khóa hoặc cụm từ"
            setText(previous.orEmpty())
            setSelection(length())
        }
        val container=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(18),dp(6),dp(18),dp(12))
            addView(input)
        }
        val actions=LinearLayout(this).apply {
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.END
        }
        val cancel=Button(this).apply {
            tag="keyword_edit_cancel"
            text="Hủy"
        }
        val save=Button(this).apply {
            tag="keyword_edit_save"
            text="Lưu"
        }
        actions.addView(cancel,LinearLayout.LayoutParams(0,dp(48),1f))
        actions.addView(save,LinearLayout.LayoutParams(0,dp(48),1f))
        container.addView(actions,blockParams(top=10))
        val dialog=AlertDialog.Builder(this)
            .setTitle(if(previous==null) "Thêm từ khóa" else "Sửa từ khóa")
            .setView(container)
            .create()
        cancel.setOnClickListener {dialog.dismiss()}
        save.setOnClickListener {
            val result=KeywordListEditor.change(
                AppSettings.skipKeywords(this),previous,input.text.toString())
            if(result.error!=null) input.error=result.error
            else {
                applyKeywordChanges(result.keywords)
                dialog.dismiss()
            }
        }
        dialog.show()
        dialog.window?.setSoftInputMode(
            android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    }

    private fun confirmDeleteKeyword(keyword:String) {
        val container=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(18),dp(3),dp(18),dp(12))
        }
        container.addView(text(keyword,14f,dark),blockParams(bottom=10))
        val actions=LinearLayout(this).apply {
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.END
        }
        val cancel=Button(this).apply {
            tag="keyword_confirm_cancel"
            text="Hủy"
        }
        val delete=Button(this).apply {
            tag="keyword_confirm_delete"
            text="Xóa"
            setTextColor(Color.rgb(204,63,83))
        }
        actions.addView(cancel,LinearLayout.LayoutParams(0,dp(48),1f))
        actions.addView(delete,LinearLayout.LayoutParams(0,dp(48),1f))
        container.addView(actions)
        val dialog=AlertDialog.Builder(this)
            .setTitle("Xóa từ khóa?")
            .setView(container)
            .create()
        cancel.setOnClickListener {dialog.dismiss()}
        delete.setOnClickListener {
            applyKeywordChanges(KeywordListEditor.delete(
                AppSettings.skipKeywords(this),keyword))
            dialog.dismiss()
        }
        dialog.show()
    }

    private fun buildHistory(column: LinearLayout) {
        section(column, "Lịch sử thông báo")
        val settings=card(column)
        switchRow(settings,"Ghi lại thông báo đã đọc",AppSettings.HISTORY_ENABLED,
            "Chỉ lưu văn bản đã đưa vào hàng đợi đọc trên điện thoại; không đồng bộ lên server.")
        settings.addView(text(
            "Lịch sử lưu tối đa 100 thông báo. Tắt ghi lịch sử sẽ ngừng lưu mới, " +
            "không tự xóa dữ liệu cũ.",12f,muted),blockParams(top=8))

        val list=NotificationHistory.entries(this)
        val title=text("Thông báo đã lưu (" + list.size + ")",15f,dark,true)
        settings.addView(title,blockParams(top=16))
        if (list.isEmpty()) {
            settings.addView(text("Chưa có thông báo nào trong lịch sử.",13f,muted),
                blockParams(top=10))
        } else {
            list.forEach { item ->
                separator(settings)
                val row=LinearLayout(this).apply {
                    orientation=LinearLayout.HORIZONTAL
                    gravity=Gravity.CENTER_VERTICAL
                }
                val labels=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL }
                val date=java.text.SimpleDateFormat("HH:mm:ss dd/MM/yyyy",
                    Locale.getDefault()).format(java.util.Date(item.time))
                labels.addView(text(item.app + " · " + date,12f,muted,true))
                labels.addView(text(item.text,14f,dark).apply {
                    maxLines=5
                    setPadding(0,dp(5),0,0)
                })
                row.addView(labels,LinearLayout.LayoutParams(0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,1f))
                val play=ImageView(this).apply {
                    setImageResource(android.R.drawable.ic_media_play)
                    setColorFilter(purple)
                    setPadding(dp(7),dp(7),dp(7),dp(7))
                    contentDescription="Nghe lại thông báo từ " + item.app
                    isFocusable=true
                    isClickable=true
                    setOnClickListener {
                        if (!AudioOutputs.canSpeak(this@MainActivity))
                            Toast.makeText(this@MainActivity,
                                "Kết nối thiết bị phát hoặc tắt chế độ chỉ tai nghe.",
                                Toast.LENGTH_LONG).show()
                        else SpeechController.preview(this@MainActivity,item.text)
                    }
                }
                row.addView(play,LinearLayout.LayoutParams(dp(42),dp(42)).apply {
                    leftMargin=dp(8)
                })
                settings.addView(row,blockParams(top=8,bottom=8))
            }
            settings.addView(Button(this).apply {
                text="Xóa toàn bộ lịch sử"
                isAllCaps=false
                setOnClickListener {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Xóa lịch sử?")
                        .setMessage("Xóa toàn bộ thông báo đã lưu trên thiết bị?")
                        .setPositiveButton("Xóa") { _, _ ->
                            NotificationHistory.clear(this@MainActivity)
                            renderPage()
                        }
                        .setNegativeButton("Hủy",null).show()
                }
            },blockParams(top=12))
        }
    }

    private fun showAccentColorPicker() {
        val box=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(18),dp(8),dp(18),dp(8))
        }
        val hex=EditText(this).apply {
            tag="appearance_color_hex"
            setSingleLine(true)
            hint="#573CA2"
            inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            setText(UiAppearance.accentHex(this@MainActivity))
            setSelection(length())
        }
        box.addView(hex)
        val palette=HorizontalScrollView(this)
        val swatches=LinearLayout(this).apply {
            orientation=LinearLayout.HORIZONTAL
            setPadding(0,dp(12),0,dp(10))
        }
        for(color in UiAppearance.presets) {
            val swatch=View(this).apply {
                tag="accent_swatch_"+color
                contentDescription="Chọn màu "+color
                isClickable=true
                isFocusable=true
                background=GradientDrawable().apply {
                    shape=GradientDrawable.OVAL
                    setColor(Color.parseColor(color))
                    setStroke(dp(2),UiAppearance.border(this@MainActivity))
                }
                setOnClickListener {
                    hex.setText(color)
                    hex.setSelection(hex.length())
                }
            }
            swatches.addView(swatch,
                LinearLayout.LayoutParams(dp(44),dp(44)).apply {rightMargin=dp(12)})
        }
        palette.addView(swatches)
        box.addView(palette)
        val dialog=AlertDialog.Builder(this)
            .setTitle("Màu giao diện")
            .setView(box)
            .setPositiveButton("Lưu",null)
            .setNegativeButton("Hủy",null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if(!UiAppearance.setAccent(this@MainActivity,hex.text.toString().trim())) {
                    hex.error="Nhập mã màu dạng #RRGGBB"
                } else {
                    dialog.dismiss()
                    renderPage()
                }
            }
        }
        dialog.show()
    }

    private fun buildSettings(column: LinearLayout) {
        section(column,"Giao diện")
        val appearance=card(column)
        appearance.addView(text("Chế độ hiển thị",14f,dark,true))
        val choices=listOf("Theo hệ thống","Sáng","Tối")
        val values=listOf(UiAppearance.SYSTEM,UiAppearance.LIGHT,UiAppearance.DARK)
        val themeSelect=Spinner(this).apply {
            tag="appearance_theme_mode"
            adapter=ArrayAdapter(this@MainActivity,android.R.layout.simple_spinner_item,choices)
                .apply {setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)}
            setSelection(values.indexOf(UiAppearance.mode(this@MainActivity)).coerceAtLeast(0))
            onItemSelectedListener=object:AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent:AdapterView<*>?){}
                override fun onItemSelected(parent:AdapterView<*>?,view:View?,position:Int,id:Long) {
                    val mode=values[position]
                    if(mode!=UiAppearance.mode(this@MainActivity)) {
                        UiAppearance.setMode(this@MainActivity,mode)
                        recreate()
                    }
                }
            }
        }
        appearance.addView(themeSelect,blockParams(top=5))
        val pickColor=LinearLayout(this).apply {
            tag="appearance_color_picker"
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(4),dp(12),dp(4),dp(9))
            isClickable=true
            isFocusable=true
            contentDescription="Chọn màu giao diện"
            setOnClickListener {showAccentColorPicker()}
        }
        val dot=View(this).apply {
            background=GradientDrawable().apply {
                shape=GradientDrawable.OVAL
                setColor(purple)
                setStroke(dp(2),UiAppearance.border(this@MainActivity))
            }
        }
        pickColor.addView(dot,LinearLayout.LayoutParams(dp(35),dp(35)).apply {rightMargin=dp(12)})
        val words=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL}
        words.addView(text("Màu chủ đạo",15f,dark,true))
        words.addView(text(UiAppearance.accentHex(this),12f,muted))
        pickColor.addView(words,LinearLayout.LayoutParams(0,-2,1f))
        pickColor.addView(ImageView(this).apply {
            setImageResource(android.R.drawable.ic_menu_edit)
            setColorFilter(purple)
        },LinearLayout.LayoutParams(dp(24),dp(24)))
        appearance.addView(pickColor)

        section(column, getString(R.string.access_section))
        val accessCard = card(column)
        accessStatus = text("", 15f, dark, true)
        accessCard.addView(accessStatus)
        val permissionButton = Button(this).apply {
            text = getString(R.string.grant_access)
            isAllCaps = false
            setTextColor(UiAppearance.headerText(this@MainActivity))
            setBackgroundTintList(ColorStateList.valueOf(purple))
            setOnClickListener {
                openNotificationListenerPermission()
            }
        }
        accessCard.addView(permissionButton, blockParams(top = 10))

        section(column, getString(R.string.voice_section))
        val voiceCard = card(column)
        voiceStatus = text("Đang kiểm tra giọng đọc tiếng Việt...", 14f, muted)
        voiceCard.addView(voiceStatus)
        val chooseVoice = Button(this).apply {
            text = "Chọn giọng đọc tiếng Việt"
            isAllCaps = false
            setOnClickListener { showVoicePicker() }
        }
        voiceCard.addView(chooseVoice, blockParams(top = 8))
        val installOfflineVoice = Button(this).apply {
            text = "Tải / cài đặt giọng đọc offline"
            isAllCaps = false
            setOnClickListener { openVoiceInstaller() }
        }
        voiceCard.addView(installOfflineVoice, blockParams(top = 6))
        switchRow(voiceCard, R.string.female_voice, R.string.female_hint, AppSettings.FEMALE)
        separator(voiceCard)
        val speedText = text("", 16f, dark, true)
        voiceCard.addView(speedText)
        val speedBar = SeekBar(this).apply {
            max = 15
            progress = ((AppSettings.speed(this@MainActivity) - 0.5f) * 10).toInt().coerceIn(0, 15)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                    val rate = (5 + progress) / 10.0f
                    speedText.text = getString(R.string.speed_label) +
                        ": " + String.format(Locale.US, "%.1fx", rate)
                    if (fromUser) AppSettings.setSpeed(this@MainActivity, rate)
                }
                override fun onStartTrackingTouch(seekBar: SeekBar?) {}
                override fun onStopTrackingTouch(seekBar: SeekBar?) {}
            })
        }
        speedText.text = getString(R.string.speed_label) +
            ": " + String.format(Locale.US, "%.1fx", AppSettings.speed(this))
        voiceCard.addView(speedBar, blockParams(top = 8))
        floatSlider(voiceCard, "Cao độ", AppSettings.PITCH, 0.5f, 2.0f, 1.0f)
        floatSlider(voiceCard, "Âm lượng", AppSettings.VOLUME, 0f, 1f, 1.0f)

        section(column, getString(R.string.output_section))
        val outputCard = card(column)
        switchRow(outputCard, R.string.headphone_only, R.string.headphone_hint, AppSettings.HEADPHONES_ONLY)
        separator(outputCard)
        switchRow(outputCard, "Ưu tiên giọng đọc", AppSettings.AUDIO_DUCK)
        separator(outputCard)
        audioStatus = text("", 14f, muted)
        outputCard.addView(audioStatus)
        val test = Button(this).apply {
            text = getString(R.string.preview)
            isAllCaps = false
            setTextColor(purple)
            setOnClickListener {
                if (!AudioOutputs.canSpeak(this@MainActivity)) {
                    Toast.makeText(this@MainActivity, R.string.preview_blocked, Toast.LENGTH_LONG).show()
                } else {
                    SpeechController.preview(this@MainActivity, getString(R.string.preview_text))
                }
            }
        }
        outputCard.addView(test, blockParams(top = 10))

        section(column, "Nội dung và quyền riêng tư")
        val privacy = card(column)
        switchRow(privacy, "Đọc tên người gửi", AppSettings.READ_SENDER)
        separator(privacy)
        switchRow(privacy, "Đọc nội dung tin nhắn", AppSettings.READ_CONTENT)
        section(column, "Thời gian yên lặng")
        val quiet = card(column)
        switchRow(quiet, "Tạm dừng đọc theo khung giờ", AppSettings.QUIET_HOURS)
        hourSlider(quiet, "Bắt đầu", AppSettings.QUIET_FROM, 22)
        hourSlider(quiet, "Kết thúc", AppSettings.QUIET_UNTIL, 7)

        section(column, "Chạy nền và tối ưu hóa pin")
        val batteryCard = card(column)
        batteryStatus = text("", 14f, dark, true)
        batteryCard.addView(batteryStatus)
        val batteryButton = Button(this).apply {
            text = "Mở cài đặt tối ưu hóa pin"
            isAllCaps = false
            setOnClickListener { openBatteryOptimization() }
        }
        batteryCard.addView(batteryButton, blockParams(top = 10))

        section(column, "Cập nhật ứng dụng")
        val updateCard = card(column)
        updateCard.addView(text("Phiên bản đang cài: " + packageManager.getPackageInfo(
            packageName,0).versionName, 14f, dark, true))
        updateStatus = text(UpdateManager.status(this), 13f, muted)
        updateCard.addView(updateStatus, blockParams(top = 8))
        switchRow(updateCard, "Tự động kiểm tra cập nhật", UpdateManager.AUTO_CHECK)
        switchRow(updateCard, "Tự động tải phiên bản mới", UpdateManager.AUTO_DOWNLOAD)
        updateCard.addView(text("Nguồn: " + UpdateManager.source(this), 12f, muted),
            blockParams(top = 8))
        val changeSource = Button(this).apply {
            text = "Thay đổi nguồn cập nhật"
            isAllCaps = false
            setOnClickListener { showUpdateSourceEditor() }
        }
        updateCard.addView(changeSource, blockParams(top = 6))
        val checkNow = Button(this).apply {
            text = "Kiểm tra cập nhật ngay"
            isAllCaps = false
            setOnClickListener { checkUpdate(false) }
        }
        updateCard.addView(checkNow, blockParams(top = 6))
        val downloadNow = Button(this).apply {
            text = "Tải bản cập nhật mới nhất"
            isAllCaps = false
            setOnClickListener {
                startActivity(Intent(this@MainActivity,MorpheUpdateActivity::class.java))
            }
        }
        updateCard.addView(downloadNow, blockParams(top = 6))
        installUpdateButton = Button(this).apply {
            text = "Cài bản đã tải"
            isAllCaps = false
            isEnabled = UpdateManager.ready(this@MainActivity)
            setOnClickListener { installReadyUpdate() }
        }
        updateCard.addView(installUpdateButton, blockParams(top = 6))
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED) {
            val permissionButton = Button(this).apply {
                text = "Cho phép thông báo khi tải xong"
                isAllCaps = false
                setOnClickListener {
                    requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS),561)
                }
            }
            updateCard.addView(permissionButton,blockParams(top = 6))
        }

    }

    override fun onResume() {
        super.onResume()
        if (::updatePrompt.isInitialized) updatePrompt.start(opened=activityStopped)
        activityStopped=false
        try {
            refreshOnResume()
        } catch (error: Exception) {
            CrashReporter.record(this, "activity-resume", error)
            showRecoveryScreen(error)
        }
    }

    override fun onStop() {
        if (::updatePrompt.isInitialized) updatePrompt.stop()
        activityStopped=true
        super.onStop()
    }
    private fun refreshOnResume() {
        if (voiceInstallPending) {
            voiceInstallPending = false
            SpeechController.refreshVoices(this) { voices ->
                if (isFinishing || isDestroyed) return@refreshVoices
                val offline = voices.count {
                    !it.isNetworkConnectionRequired &&
                    TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty()
                }
                Toast.makeText(this,
                    "Đã kiểm tra lại TTS: " + offline + " giọng tiếng Việt hỗ trợ offline.",
                    Toast.LENGTH_LONG).show()
                if (currentPage == "settings" && ::voiceStatus.isInitialized) updateVoiceLabel()
            }
        }
        if (currentPage == "history") renderPage()
        if (currentPage == "settings") {
            updateUpdateLabel()
            if (::accessStatus.isInitialized && ::audioStatus.isInitialized) updateStatuses()
            if (::voiceStatus.isInitialized) updateVoiceLabel()
        }
    }

    private fun updateUpdateLabel() {
        if (currentPage=="settings" && ::updateStatus.isInitialized) {
            updateStatus.text = UpdateManager.status(this)
            if (::installUpdateButton.isInitialized) {
                installUpdateButton.isEnabled = UpdateManager.ready(this)
            }
        }
    }

    private fun showUpdateSourceEditor() {
        val edit = EditText(this).apply {
            setSingleLine(true)
            setText(UpdateManager.source(this@MainActivity))
            setSelection(length())
            setPadding(dp(22),dp(12),dp(22),dp(12))
            inputType = android.text.InputType.TYPE_TEXT_VARIATION_URI or
                android.text.InputType.TYPE_CLASS_TEXT
        }
        val dialog=AlertDialog.Builder(this).setTitle("Nguồn cập nhật HTTPS")
            .setMessage("Nhập URL JSON cung cấp packageName, versionCode, " +
                "versionName, apkUrl, sha256 và sizeBytes.")
            .setView(edit)
            .setPositiveButton("Lưu",null)
            .setNeutralButton("Mặc định",null)
            .setNegativeButton("Hủy",null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if (UpdateManager.setSource(this,edit.text.toString())) {
                    dialog.dismiss()
                    renderPage()
                } else edit.error = "Chỉ chấp nhận URL HTTPS hợp lệ."
            }
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                UpdateManager.setSource(this,UpdateManager.DEFAULT_FEED)
                dialog.dismiss()
                renderPage()
            }
        }
        dialog.show()
    }

    private fun checkUpdate(download: Boolean) {
        if(currentPage!="settings") return
        if(download) {
            runCatching { UpdateDownloadService.start(this) }.onFailure {
                Toast.makeText(this,R.string.update_download_start_failed,Toast.LENGTH_LONG).show()
            }
        } else {
            updateStatus.text=getString(R.string.update_checking_new)
            Thread({
                UpdateManager.check(applicationContext)
                runOnUiThread { if(!isFinishing) updateUpdateLabel() }
            },"notifyvn-update-check").start()
        }
    }

    private fun installReadyUpdate() {
        if (!UpdateManager.ready(this)) {
            Toast.makeText(this,"Chưa có APK cập nhật hợp lệ.",Toast.LENGTH_LONG).show()
            updateUpdateLabel()
            return
        }
        if (Build.VERSION.SDK_INT>=26 && !packageManager.canRequestPackageInstalls()) {
            Toast.makeText(this,
                "Hãy cho phép cài từ nguồn này, sau đó nhấn Cài bản đã tải.",
                Toast.LENGTH_LONG).show()
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:"+packageName)))
            return
        }
        val uri = Uri.parse("content://"+packageName+".updates/update.apk")
        val install = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri,"application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            clipData = android.content.ClipData.newUri(contentResolver,"APK update",uri)
        }
        try { startActivity(install) }
        catch (_: Exception) {
            Toast.makeText(this,"Không mở được trình cài đặt Android.",Toast.LENGTH_LONG).show()
        }
    }

    private fun updateStatuses() {
        val component = ComponentName(this, NotificationReaderService::class.java)
        val granted = if (Build.VERSION.SDK_INT >= 27) {
            getSystemService(NotificationManager::class.java).isNotificationListenerAccessGranted(component)
        } else {
            val enabled = Settings.Secure.getString(contentResolver, "enabled_notification_listeners").orEmpty()
            enabled.split(":").any { it.equals(component.flattenToString(), true) }
        }
        accessStatus.text = getString(if (granted) R.string.access_ready else R.string.access_missing)
        accessStatus.setTextColor(if (granted) Color.rgb(21, 129, 83) else Color.rgb(169, 75, 47))
        audioStatus.text = getString(if (AudioOutputs.isExternalAudioConnected(this))
            R.string.output_present else R.string.output_missing)
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val unrestricted = pm.isIgnoringBatteryOptimizations(packageName)
        if (::batteryStatus.isInitialized) {
            batteryStatus.text = if (unrestricted)
                "✓ Android không áp dụng tối ưu hóa pin cho ứng dụng"
                else "⚠ Android có thể tối ưu hóa pin của ứng dụng"
            batteryStatus.setTextColor(if (unrestricted) Color.rgb(21, 129, 83)
                else Color.rgb(169, 75, 47))
        }
    }

    private fun card(parent: LinearLayout): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(16), dp(18), dp(16))
            background = MorpheStyle.card(UiAppearance.surface(this@MainActivity),purple,dp(26).toFloat(),isDark)
            elevation = 0f
        }
        parent.addView(box, blockParams())
        return box
    }

    private fun styleControls(root: View) {
        if (root is SeekBar) {
            root.progressTintList=ColorStateList.valueOf(purple)
            root.thumbTintList=ColorStateList.valueOf(purple)
        }
        if (root is Switch) {
            root.thumbTintList=ColorStateList(
                arrayOf(intArrayOf(android.R.attr.state_checked),intArrayOf()),
                intArrayOf(purple,muted))
            root.trackTintList=ColorStateList.valueOf(MorpheStyle.blend(UiAppearance.surface(this),purple,0.25f))
            root.minHeight=dp(48)
        }
        if (root is Button && root !is android.widget.CompoundButton) {
            root.isAllCaps=false
            root.textSize=14f
            root.minHeight=dp(48)
            root.setTextColor(purple)
            root.backgroundTintList=null
            root.background=android.graphics.drawable.RippleDrawable(
                ColorStateList.valueOf(MorpheStyle.blend(UiAppearance.surface(this),purple,0.35f)),
                GradientDrawable().apply {
                    setColor(MorpheStyle.blend(UiAppearance.surface(this@MainActivity),purple,0.14f))
                    cornerRadius=dp(28).toFloat()
                }, null)
            root.setPadding(dp(16),dp(10),dp(16),dp(10))
        }
        if (root is android.view.ViewGroup) {
            for(i in 0 until root.childCount) styleControls(root.getChildAt(i))
        }
    }

    private fun section(parent: LinearLayout, name: String) {
        val title = text(name, 17f, dark, true).apply {
            setPadding(dp(5), dp(17), 0, dp(10))
        }
        parent.addView(title)
    }

    private fun switchRow(parent: LinearLayout, title: Int, hint: Int, key: String) =
        switchRow(parent, getString(title), key, getString(hint))

    private fun switchRow(parent: LinearLayout, title: String, key: String, hint: String? = null) {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val labels = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        labels.addView(text(title, 16f, dark, true))
        if (!hint.isNullOrBlank()) labels.addView(text(hint, 12f, muted).apply {
            setPadding(0, dp(5), 0, 0)
        })
        row.addView(labels, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        val toggle = Switch(this).apply {
            isChecked = AppSettings.enabled(this@MainActivity, key,
                key != AppSettings.HISTORY_ENABLED)
            setOnCheckedChangeListener { _, checked ->
                AppSettings.setEnabled(this@MainActivity, key, checked)
                if (key == AppSettings.ENABLED || key == AppSettings.HISTORY_ENABLED) {
                    renderPage()
                } else if (key == UpdateManager.AUTO_CHECK) {
                    UpdateManager.schedule(this@MainActivity)
                    updateUpdateLabel()
                } else if (currentPage == "settings" && ::audioStatus.isInitialized) {
                    updateStatuses()
                }
            }
        }
        row.addView(toggle)
        parent.addView(row, blockParams(top = 6, bottom = 6))
        row.setOnClickListener { toggle.isChecked = !toggle.isChecked }
    }

    private fun displayName(packageId: String): String {
        val known = when (packageId) {
            "com.zing.zalo" -> "Zalo"
            "com.facebook.katana" -> "Facebook"
            "com.facebook.orca" -> "Messenger"
            "com.openai.chatgpt" -> "ChatGPT"
            else -> packageId
        }
        return try {
            val info = packageManager.getApplicationInfo(packageId, 0)
            packageManager.getApplicationLabel(info).toString()
        } catch (_: Exception) { known }
    }

    private fun appIcon(packageId: String): ImageView = ImageView(this).apply {
        val drawable = try {
            packageManager.getApplicationIcon(packageId)
        } catch (_: Exception) {
            getDrawable(android.R.drawable.sym_def_app_icon)
        }
        setImageDrawable(drawable)
        scaleType = ImageView.ScaleType.FIT_CENTER
        contentDescription = "Biểu tượng ứng dụng " + displayName(packageId)
    }

    private fun appSwitchRow(parent: LinearLayout, packageId: String) {
        val block = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16),dp(12),dp(16),dp(12))
            background=MorpheStyle.card(UiAppearance.surface(this@MainActivity),purple,dp(24).toFloat(),isDark)
        }
        val row = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            orientation = LinearLayout.HORIZONTAL
        }
        row.addView(appIcon(packageId), LinearLayout.LayoutParams(dp(42), dp(42)).apply {
            rightMargin = dp(12)
        })
        val labels = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        labels.addView(text(displayName(packageId), 16f, dark, true))
        labels.addView(text(packageId, 11f, muted).apply { maxLines = 2 })
        row.addView(labels, LinearLayout.LayoutParams(0,
            LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        val toggle = Switch(this).apply {
            isChecked = packageId in AppSettings.allowedApps(this@MainActivity)
            contentDescription = "Đọc thông báo " + displayName(packageId)
            setOnCheckedChangeListener { _, checked ->
                AppSettings.setApp(this@MainActivity, packageId, checked)
            }
        }
        row.addView(toggle)
        val customize = ImageView(this).apply {
            setImageResource(R.drawable.ic_settings_modern)
            setColorFilter(purple)
            contentDescription = "Tùy chỉnh nội dung đọc " + displayName(packageId)
            isClickable = true
            isFocusable = true
            setPadding(dp(7), dp(7), dp(7), dp(7))
            setOnClickListener { showTemplateEditor(packageId) }
        }
        row.addView(customize, LinearLayout.LayoutParams(dp(38), dp(38)).apply {
            leftMargin = dp(5)
        })
        block.addView(row, blockParams(top = 4, bottom = 4))
        parent.addView(block, blockParams(top = 5, bottom = 5))
    }

    private fun appTemplateRow(parent: LinearLayout, packageId: String) {
        val row=LinearLayout(this).apply {
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(16),dp(16),dp(16),dp(16))
            background=MorpheStyle.card(UiAppearance.surface(this@MainActivity),purple,dp(24).toFloat(),isDark)
            contentDescription="Sửa lời đọc " + displayName(packageId)
            isClickable=true
            isFocusable=true
            setOnClickListener { showTemplateEditor(packageId) }
        }
        row.addView(appIcon(packageId),
            LinearLayout.LayoutParams(dp(38),dp(38)).apply {rightMargin=dp(10)})
        val detail=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL}
        detail.addView(text(displayName(packageId),15f,dark,true))
        detail.addView(text(if(packageId in AppSettings.templateApps(this))
            "Đã tùy chỉnh" else "Mẫu mặc định",12f,muted))
        row.addView(detail,LinearLayout.LayoutParams(0,-2,1f))
        row.addView(ImageView(this).apply {
            setImageResource(android.R.drawable.ic_menu_edit)
            setColorFilter(purple)
            contentDescription="Chỉnh sửa " + displayName(packageId)
        },LinearLayout.LayoutParams(dp(26),dp(26)))
        parent.addView(row,blockParams(top=5,bottom=5))
    }

    private fun showTemplateAppChooser() {
        val installed=packageManager.queryIntentActivities(
            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),0)
            .map { it.activityInfo.packageName }
        val packages=(installed+AppSettings.observedPackages(this)+
            AppSettings.allowedApps(this)+AppSettings.templateApps(this))
            .filter { it!=packageName }.distinct()
            .sortedBy { displayName(it).lowercase(Locale.getDefault()) }
        val wrap=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(14),dp(6),dp(14),dp(8))
        }
        val search=EditText(this).apply {
            hint="Tìm ứng dụng"
            setSingleLine(true)
            setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP,14f)
            contentDescription="Tìm ứng dụng để sửa lời đọc"
            tag="template_app_search"
        }
        wrap.addView(search)
        val list=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL }
        val rows=mutableListOf<Pair<String,View>>()
        val scroll=ScrollView(this).apply {addView(list)}
        wrap.addView(scroll,LinearLayout.LayoutParams(-1,dp(
            (resources.configuration.screenHeightDp*0.52f).toInt().coerceIn(200,440)
        )).apply {topMargin=dp(8)})
        val dialog=AlertDialog.Builder(this).setTitle("Lời đọc theo ứng dụng")
            .setView(wrap).setNegativeButton("Đóng",null).create()
        for(pkg in packages) {
            val row=LinearLayout(this).apply {
                orientation=LinearLayout.HORIZONTAL
                gravity=Gravity.CENTER_VERTICAL
                setPadding(dp(6),dp(8),dp(6),dp(8))
                tag="template_app_row_"+pkg
            }
            row.addView(appIcon(pkg),
                LinearLayout.LayoutParams(dp(35),dp(35)).apply {rightMargin=dp(10)})
            val title=text(displayName(pkg),15f,dark,true)
            row.addView(title,LinearLayout.LayoutParams(0,-2,1f))
            row.addView(ImageView(this).apply {
                setImageResource(android.R.drawable.ic_menu_edit)
                setColorFilter(purple)
            },LinearLayout.LayoutParams(dp(24),dp(24)))
            row.setOnClickListener {dialog.dismiss();showTemplateEditor(pkg)}
            rows.add((displayName(pkg)+" "+pkg) to row)
        }
        val maxHeight=(resources.configuration.screenHeightDp*0.43f).toInt().coerceIn(140,360)
        AppSearchList.bind(this,search,list,scroll,rows,maxHeight,::separator)
        dialog.show()
        dialog.window?.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    }

    private fun showAppPicker() {
        val intent=Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val installed=packageManager.queryIntentActivities(intent,0)
            .map { it.activityInfo.packageName }
        val packages=(installed+AppSettings.observedPackages(this)+
            AppSettings.allowedApps(this)).filter {it!=packageName}.distinct()
            .sortedBy {displayName(it).lowercase(Locale.getDefault())}
        if(packages.isEmpty()) {
            Toast.makeText(this,"Chưa tìm thấy ứng dụng",Toast.LENGTH_LONG).show()
            return
        }
        val checked=AppSettings.allowedApps(this).toMutableSet()
        val root=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(14),dp(8),dp(14),dp(8))
        }
        val search=EditText(this).apply {
            tag="app_picker_search"
            hint="Tìm ứng dụng"
            setSingleLine(true)
            contentDescription="Tìm ứng dụng để đọc thông báo"
        }
        root.addView(search)
        val holder=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL}
        val scroll=ScrollView(this).apply {addView(holder)}
        val maxHeight=(resources.configuration.screenHeightDp*0.43f).toInt().coerceIn(140,360)
        root.addView(scroll,LinearLayout.LayoutParams(-1,dp(maxHeight)).apply {topMargin=dp(7)})
        val rows=mutableListOf<Pair<String,View>>()
        for(pkg in packages) {
            val row=LinearLayout(this).apply {
                orientation=LinearLayout.HORIZONTAL
                gravity=Gravity.CENTER_VERTICAL
                setPadding(dp(4),dp(7),dp(4),dp(7))
                tag="app_picker_row_"+pkg
            }
            row.addView(appIcon(pkg),LinearLayout.LayoutParams(dp(40),dp(40)).apply {
                rightMargin=dp(12)
            })
            val names=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL}
            names.addView(text(displayName(pkg),15f,dark,true))
            names.addView(text(pkg,11f,muted))
            row.addView(names,LinearLayout.LayoutParams(0,-2,1f))
            val toggle=Switch(this).apply {
                tag="app_picker_toggle_"+pkg
                isChecked=pkg in checked
                contentDescription="Đọc thông báo "+displayName(pkg)
                setOnCheckedChangeListener {_,enabled ->
                    if(enabled) checked.add(pkg) else checked.remove(pkg)
                }
            }
            row.addView(toggle)
            row.setOnClickListener {toggle.isChecked=!toggle.isChecked}
            rows.add((displayName(pkg)+" "+pkg) to row)
        }
        AppSearchList.bind(this,search,holder,scroll,rows,maxHeight,::separator)
        val dialog=AlertDialog.Builder(this)
            .setTitle("Chọn ứng dụng")
            .setView(root)
            .setPositiveButton("Lưu") {_,_ ->
                val before=AppSettings.allowedApps(this).toSet()
                (before+checked).forEach {pkg ->AppSettings.setApp(this,pkg,pkg in checked)}
                renderPage()
            }
            .setNegativeButton("Hủy",null).create()
        dialog.show()
        dialog.window?.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    }

    private fun showTemplateEditor(packageId: String) {
        val appName = displayName(packageId)
        val initial = AppSettings.template(this, packageId)
            ?: NotificationTemplates.GENERIC
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(8), dp(18), dp(10))
        }
        val help = text("Nhập câu muốn đọc. Chạm vào biến để thêm tại vị trí con trỏ.", 13f, muted)
        content.addView(help, blockParams(bottom = 8))
        val input = EditText(this).apply {
            setText(initial)
            setSelection(length())
            minLines = 3
            maxLines = 8
            hint = "Nhập mẫu nội dung..."
            inputType = android.text.InputType.TYPE_CLASS_TEXT or
                android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        }
        content.addView(input, blockParams(bottom = 8))
        val variableScroll = HorizontalScrollView(this)
        val variableButtons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        NotificationTemplates.variables.forEach { (variable, meaning) ->
            val chip = Button(this).apply {
                text = variable
                textSize = 11f
                isAllCaps = false
                contentDescription = meaning
                setOnClickListener {
                    val position = input.selectionStart.coerceIn(0, input.length())
                    input.text.insert(position, variable)
                }
            }
            variableButtons.addView(chip)
        }
        variableScroll.addView(variableButtons)
        content.addView(variableScroll, blockParams(bottom = 10))
        val preview = text("", 13f, dark).apply {
            setPadding(dp(4), dp(8), dp(4), dp(12))
        }
        fun refreshPreview() {
            preview.text = "Đọc thử: " + NotificationTemplates.render(
                input.text.toString(), "Minh", appName,
                "Bạn có thông báo mới", "Mai đi ăn không?")
        }
        refreshPreview()
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                refreshPreview()
            }
            override fun afterTextChanged(s: android.text.Editable?) {}
        })
        content.addView(preview)
        val scroll = ScrollView(this).apply {
            addView(content)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Mẫu đọc · " + appName)
            .setView(scroll)
            .setPositiveButton("Lưu", null)
            .setNeutralButton("Đặt lại", null)
            .setNegativeButton("Hủy", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val value = input.text.toString().trim()
                when {
                    value.isBlank() -> input.error = "Mẫu đọc không được để trống"
                    value.length > 1000 -> input.error = "Tối đa 1000 ký tự"
                    else -> {
                        AppSettings.setTemplate(this, packageId, value)
                        Toast.makeText(this, "Đã lưu mẫu cho " + appName, Toast.LENGTH_SHORT).show()
                        dialog.dismiss()
                        renderPage()
                    }
                }
            }
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                AppSettings.resetTemplate(this, packageId)
                Toast.makeText(this, "Đã khôi phục mặc định", Toast.LENGTH_SHORT).show()
                dialog.dismiss()
                renderPage()
            }
        }
        dialog.show()
    }

    private fun updateVoiceLabel() {
        voiceStatus.text = if (AppSettings.voice(this).isBlank())
            "Đang dùng giọng tiếng Việt mặc định (ưu tiên nữ nếu có)."
            else "Giọng đã chọn: " + AppSettings.voice(this)
    }

    private fun voiceAvailability(voice: Voice): String {
        val missing = voice.features.orEmpty().contains(
            TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)
        return when {
            missing -> "Cần cài dữ liệu"
            voice.isNetworkConnectionRequired -> "Cần Internet"
            else -> "Ngoại tuyến ✓"
        }
    }

    private fun previewVoice(voiceName: String?) {
        if (!AudioOutputs.canSpeak(this)) {
            Toast.makeText(this,
                "Chưa kết nối tai nghe. Hãy kết nối tai nghe hoặc đổi thiết bị phát ở Cài đặt.",
                Toast.LENGTH_LONG).show()
            return
        }
        SpeechController.preview(this,
            "Xin chào! Đây là giọng đọc thử thông báo bằng tiếng Việt. " +
            "Minh vừa nhắn tin cho bạn qua Zalo: Mai đi ăn không?",
            voiceName)
    }

    private fun showVoicePicker() {
        voiceStatus.text = "Đang tải danh sách giọng tiếng Việt..."
        SpeechController.availableVietnameseVoices(this) { voices ->
            if (isFinishing || isDestroyed) return@availableVietnameseVoices
            val holder = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(14), dp(10), dp(14), dp(8))
            }
            val notice = if (voices.isEmpty()) "Chưa tìm thấy giọng tiếng Việt trên máy." else
                "Chạm tên để chọn · ▶ để nghe thử. Giọng cần Internet " +
                "không thể tự động chuyển thành giọng offline."
            holder.addView(text(notice, 13f, muted), blockParams(bottom = 8))
            val selected = AppSettings.voice(this)
            lateinit var picker: AlertDialog

            fun addVoice(name: String, status: String, voiceName: String?) {
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    setPadding(dp(6), dp(10), dp(6), dp(10))
                }
                val labels = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
                val active = if (voiceName == null) selected.isBlank() else selected == voiceName
                labels.addView(text(
                    (if (active) "✓ " else "") + name,
                    14f, if (active) purple else dark, true))
                labels.addView(text(status, 12f, muted))
                row.addView(labels, LinearLayout.LayoutParams(0,
                    LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
                val play = ImageView(this).apply {
                    setImageResource(android.R.drawable.ic_media_play)
                    setColorFilter(purple)
                    contentDescription = "Nghe thử giọng " + name
                    isFocusable = true
                    isClickable = true
                    setPadding(dp(7), dp(7), dp(7), dp(7))
                    setOnClickListener { previewVoice(voiceName) }
                }
                row.addView(play, LinearLayout.LayoutParams(dp(42), dp(42)).apply {
                    leftMargin = dp(8)
                })
                row.setOnClickListener {
                    AppSettings.setVoice(this, voiceName.orEmpty())
                    updateVoiceLabel()
                    picker.dismiss()
                }
                holder.addView(row)
                separator(holder)
            }

            addVoice("Tự động (ưu tiên giọng nữ)", "Giọng tiếng Việt mặc định", null)
            voices.forEach { voice ->
                addVoice(voice.name, voice.locale.toLanguageTag() +
                    " · " + voiceAvailability(voice), voice.name)
            }
            val scroll = ScrollView(this).apply { addView(holder) }
            picker = AlertDialog.Builder(this)
                .setTitle("Giọng đọc tiếng Việt")
                .setView(scroll)
                .setNeutralButton("Tải giọng offline") { _, _ -> openVoiceInstaller() }
                .setNegativeButton("Đóng", null)
                .create()
            picker.show()
            updateVoiceLabel()
        }
    }

    private fun openVoiceInstaller() {
        AlertDialog.Builder(this)
            .setTitle("Cài giọng nói ngoại tuyến")
            .setMessage(
                "Android sẽ mở phần cài dữ liệu của bộ máy Text-to-Speech đang dùng. " +
                "Nếu nhà cung cấp hỗ trợ tiếng Việt offline, hãy tải dữ liệu rồi quay lại ứng dụng.\n\n" +
                "Giọng vốn chỉ xử lý trên máy chủ không thể tự tải về thành giọng offline. " +
                "Sau khi quay lại, ứng dụng sẽ kiểm tra và cập nhật danh sách giọng."
            )
            .setPositiveButton("Mở trình cài giọng") { _, _ ->
                val pkg = SpeechController.enginePackage()
                val actions = listOfNotNull(
                    pkg?.takeIf { it.isNotBlank() }?.let {
                        Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).setPackage(it)
                    },
                    Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA),
                    Intent("com.android.settings.TTS_SETTINGS"),
                    Intent(Settings.ACTION_SETTINGS)
                )
                var started = false
                for (intent in actions) {
                    try {
                        startActivity(intent)
                        started = true
                        voiceInstallPending = true
                        break
                    } catch (_: ActivityNotFoundException) {
                    } catch (_: SecurityException) {
                    }
                }
                if (!started) {
                    Toast.makeText(this, "Thiết bị không hỗ trợ mở trình cài giọng.",
                        Toast.LENGTH_LONG).show()
                }
            }
            .setNegativeButton("Đóng", null)
            .show()
    }

    private fun openNotificationListenerPermission() {
        val component=ComponentName(this,NotificationReaderService::class.java)
        val actions=mutableListOf<Intent>()
        if(Build.VERSION.SDK_INT>=30) {
            actions.add(Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).apply {
                putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                    component.flattenToString())
            })
        }
        actions.add(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        for(action in actions) {
            try {
                startActivity(action)
                return
            } catch (_:ActivityNotFoundException) {
            } catch (_:SecurityException) {
            }
        }
        Toast.makeText(this,"Không mở được trang cấp quyền thông báo",Toast.LENGTH_LONG).show()
    }

    private fun openBatteryOptimization() {
        val power=getSystemService(Context.POWER_SERVICE) as PowerManager
        if(Build.VERSION.SDK_INT>=23 && power.isIgnoringBatteryOptimizations(packageName)) {
            Toast.makeText(this,"Ứng dụng đã được bỏ giới hạn pin",Toast.LENGTH_SHORT).show()
            return
        }
        // Android owns this consent dialog, so it targets our package without UI automation.
        val actions=mutableListOf<Intent>()
        if(Build.VERSION.SDK_INT>=23) actions.add(
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data=Uri.parse("package:$packageName")
            })
        actions.add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data=Uri.parse("package:$packageName")
        })
        for(action in actions) {
            try {
                startActivity(action)
                return
            } catch (_:ActivityNotFoundException) {
            } catch (_:SecurityException) {
            }
        }
        Toast.makeText(this,"Không mở được tối ưu hóa pin",Toast.LENGTH_LONG).show()
    }

    private fun floatSlider(parent: LinearLayout, title: String,
                            key: String, min: Float, max: Float, fallback: Float) {
        val label = text(title, 15f, dark, true)
        val bar = SeekBar(this).apply {
            this.max = ((max - min) * 10).toInt()
            progress = ((AppSettings.number(this@MainActivity, key, fallback) - min) * 10).toInt()
                .coerceIn(0, this.max)
            label.text = title + ": " +
                String.format(Locale.US, "%.1f", min + progress / 10f)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(view: SeekBar?, step: Int, byUser: Boolean) {
                    val value = min + step / 10f
                    label.text = title + ": " + String.format(Locale.US, "%.1f", value)
                    if (byUser) AppSettings.setNumber(this@MainActivity, key, value)
                }
                override fun onStartTrackingTouch(view: SeekBar?) {}
                override fun onStopTrackingTouch(view: SeekBar?) {}
            })
        }
        parent.addView(label, blockParams(top = 12))
        parent.addView(bar)
    }

    private fun hourSlider(parent: LinearLayout, title: String, key: String, fallback: Int) {
        val label = text("", 15f, dark, true)
        val bar = SeekBar(this).apply {
            max = 23
            progress = AppSettings.hour(this@MainActivity, key, fallback)
            label.text = title + ": " + String.format(Locale.US, "%02d:00", progress)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(view: SeekBar?, hour: Int, byUser: Boolean) {
                    label.text = title + ": " + String.format(Locale.US, "%02d:00", hour)
                    if (byUser) AppSettings.setHour(this@MainActivity, key, hour)
                }
                override fun onStartTrackingTouch(view: SeekBar?) {}
                override fun onStopTrackingTouch(view: SeekBar?) {}
            })
        }
        parent.addView(label, blockParams(top = 12))
        parent.addView(bar)
    }

    private fun separator(parent: LinearLayout) {
        parent.addView(View(this).apply {
            setBackgroundColor(UiAppearance.border(this@MainActivity))
        },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1)).apply {
                topMargin = dp(14); bottomMargin = dp(14)
            })
    }

    private fun text(content: String, sp: Float, color: Int, bold: Boolean = false): TextView =
        TextView(this).apply {
            text = content
            textSize = sp
            setTextColor(color)
            if (bold) setTypeface(typeface, Typeface.BOLD)
        }

    private fun blockParams(top: Int = 0, bottom: Int = 0): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(top); bottomMargin = dp(bottom)
        }

    private fun dp(value: Int) = (value * resources.displayMetrics.density + 0.5f).toInt()
}
