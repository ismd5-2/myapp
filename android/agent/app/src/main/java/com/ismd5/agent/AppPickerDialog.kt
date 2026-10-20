package com.ismd5.agent

import android.app.*
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.view.*
import android.widget.*
import androidx.core.view.*
import java.text.Normalizer
import java.util.Locale
import java.util.concurrent.Executors

object AppSearch {
    fun key(value: String): String = Normalizer.normalize(value.lowercase(Locale.ROOT).replace('đ', 'd'), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")
    fun matches(name: String, pkg: String, query: String) = key(name + " " + pkg).contains(key(query.trim()))
}

/** Recycled rows; selection survives search/filter changes until Done, Cancel never writes. */
class AppPickerDialog(private val owner: Activity, initial: List<String>, private val saved: (List<String>) -> Unit) : Dialog(owner, R.style.AgentTheme) {
    private data class Entry(val pkg: String, val name: String, val version: String, val system: Boolean, val info: ApplicationInfo?)
    private val ui = AgentUi(owner)
    private val selected = initial.toMutableSet()
    private val loader = Executors.newSingleThreadExecutor()
    private var all = emptyList<Entry>()
    private var visible = emptyList<Entry>()
    private lateinit var summary: TextView
    private lateinit var list: ListView
    private var query = ""
    private var category = 0
    private val adapter = object : BaseAdapter() {
        override fun getCount() = visible.size
        override fun getItem(position: Int) = visible[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convert: View?, parent: ViewGroup): View {
            val row = convert as? LinearLayout ?: LinearLayout(owner).apply {
                gravity = Gravity.CENTER_VERTICAL; setPadding(ui.dp(4), ui.dp(10), ui.dp(4), ui.dp(10))
                addView(ImageView(owner), LinearLayout.LayoutParams(ui.dp(42), ui.dp(42)))
                addView(ui.column().apply { setPadding(ui.dp(12), 0, ui.dp(8), 0); addView(ui.label("", 15f, true)); addView(ui.label("", 11f, tint = ui.muted)) }, LinearLayout.LayoutParams(0, -2, 1f))
                addView(CheckBox(owner).apply { isClickable = false; isFocusable = false; buttonTintList = android.content.res.ColorStateList.valueOf(ui.accent) })
                addView(Button(owner).apply { text = "ⓘ"; textSize = 18f; minWidth = 0; setPadding(0,0,0,0); background = null; setTextColor(ui.accent) }, LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)))
            }
            val app = visible[position]
            row.isFocusable = true
            row.setOnClickListener { toggle(app) }
            (row.getChildAt(0) as ImageView).apply {
                setImageDrawable(runCatching { app.info?.loadIcon(owner.packageManager) }.getOrNull() ?: owner.getDrawable(android.R.drawable.sym_def_app_icon)); importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            (row.getChildAt(1) as LinearLayout).apply {
                (getChildAt(0) as TextView).text = app.name
                (getChildAt(1) as TextView).text = app.pkg + "\n" + app.version + " · " + owner.getString(if (app.system) R.string.ui_system_app else R.string.ui_user_app)
            }
            (row.getChildAt(2) as CheckBox).isChecked = selected.contains(app.pkg)
            (row.getChildAt(3) as Button).apply {
                contentDescription = owner.getString(R.string.ui_app_details, app.name)
                setOnClickListener { details(app) }
            }
            row.contentDescription = owner.getString(if (selected.contains(app.pkg)) R.string.ui_app_selected else R.string.ui_app_unselected, app.name) + ", " + app.pkg
            return row
        }
    }
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val root = ui.column().apply { setBackgroundColor(ui.color(R.color.agent_background)) }
        val header = ui.column().apply { setPadding(ui.dp(20),ui.dp(16),ui.dp(20),ui.dp(12)) }
        header.addView(ui.label(owner.getString(R.string.network_choose), 23f, true))
        summary = ui.label("", 12f, tint = ui.muted); header.addView(summary)
        val search = ui.field(header, owner.getString(R.string.ui_search_apps), owner.getString(R.string.ui_search_hint), android.text.InputType.TYPE_CLASS_TEXT)
        search.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, st: Int, c: Int, a: Int) {}
            override fun onTextChanged(s: CharSequence?, st: Int, b: Int, c: Int) { query = s.toString(); filter() }
            override fun afterTextChanged(s: android.text.Editable?) {}
        })
        ui.select(header, listOf(owner.getString(R.string.ui_all_apps), owner.getString(R.string.ui_user_app), owner.getString(R.string.ui_system_app))) { category = it; filter() }
        root.addView(header)
        val frame = FrameLayout(owner)
        list = ListView(owner).apply { dividerHeight = ui.dp(1); adapter = this@AppPickerDialog.adapter; setPadding(ui.dp(16),0,ui.dp(16),0) }
        val empty = ui.label(owner.getString(R.string.ui_loading_apps), 14f, tint = ui.muted).apply { gravity = Gravity.CENTER }
        frame.addView(list, FrameLayout.LayoutParams(-1,-1)); frame.addView(empty, FrameLayout.LayoutParams(-1,-1)); list.emptyView = empty
        list.setOnItemClickListener { _, _, index, _ -> toggle(visible[index]) }
        root.addView(frame, LinearLayout.LayoutParams(-1,0,1f))
        val footer = LinearLayout(owner).apply { setPadding(ui.dp(16),ui.dp(8),ui.dp(16),ui.dp(8)) }
        fun footerButton(text: Int, fn: () -> Unit) { footer.addView(Button(owner).apply { this.text = owner.getString(text); isAllCaps=false; setTextColor(ui.accent); setOnClickListener { fn() } }, LinearLayout.LayoutParams(0,ui.dp(52),1f)) }
        footerButton(R.string.ui_cancel) { dismiss() }; footerButton(R.string.ui_clear_selection) { selected.clear(); filter() }; footerButton(R.string.ui_done) { saved(selected.sorted()); dismiss() }
        root.addView(footer); setContentView(root)
        window?.let { w ->
            WindowCompat.setDecorFitsSystemWindows(w, false)
            WindowCompat.getInsetsController(w, root).apply {
                val night = owner.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK == android.content.res.Configuration.UI_MODE_NIGHT_YES
                isAppearanceLightStatusBars = !night; isAppearanceLightNavigationBars = !night
            }
            w.setLayout(-1,-1); w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()); val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left,bars.top,bars.right,maxOf(bars.bottom,ime.bottom)); insets
        }
        val selectedAtOpen = selected.toList()
        loader.execute {
            val pm = owner.packageManager
            val apps = pm.getInstalledApplications(0).filter { it.uid != owner.applicationInfo.uid && AgentConfig.validPackage(it.packageName) }.map {
                Entry(it.packageName, runCatching { it.loadLabel(pm).toString() }.getOrDefault(it.packageName),
                    runCatching { pm.getPackageInfo(it.packageName,0).versionName ?: "—" }.getOrDefault("—"), it.flags and ApplicationInfo.FLAG_SYSTEM != 0, it)
            }.toMutableList()
            for (pkg in selectedAtOpen) if (apps.none { it.pkg == pkg }) apps.add(Entry(pkg,pkg,owner.getString(R.string.ui_not_installed),false,null))
            owner.runOnUiThread {
                if (!isShowing || owner.isFinishing || owner.isDestroyed) return@runOnUiThread
                all = apps.sortedBy { AppSearch.key(it.name) }; empty.text = owner.getString(R.string.ui_no_apps); filter()
            }
        }
    }
    private fun toggle(app: Entry) {
        if (selected.contains(app.pkg)) selected.remove(app.pkg)
        else if (selected.size >= 50) Toast.makeText(owner, R.string.ui_app_limit, Toast.LENGTH_SHORT).show()
        else if (app.info != null) selected.add(app.pkg)
        filter()
    }
    private fun filter() {
        if (!::summary.isInitialized) return
        visible = all.filter { AppSearch.matches(it.name,it.pkg,query) && (category == 0 || (category == 1 && !it.system) || (category == 2 && it.system)) }
        summary.text = owner.getString(R.string.ui_app_count, selected.size, visible.size)
        adapter.notifyDataSetChanged()
    }
    private fun details(app: Entry) {
        AlertDialog.Builder(owner).setTitle(app.name).setMessage(app.pkg + "\n" + owner.getString(R.string.ui_version_label, app.version) + "\n" + owner.getString(if (app.system) R.string.ui_system_app else R.string.ui_user_app))
            .setPositiveButton(R.string.ui_done, null).setNeutralButton(R.string.ui_app_info) { _, _ ->
                owner.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + app.pkg)))
            }.show()
    }
    override fun dismiss() { loader.shutdownNow(); super.dismiss() }
}
