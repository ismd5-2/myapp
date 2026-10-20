package com.ismd5.agent

import android.app.Activity
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*

/** Small native view helpers; colors follow the system day/night resources. */
class AgentUi(val activity: Activity) {
    fun dp(value: Int) = (value * activity.resources.displayMetrics.density).toInt()
    fun color(id: Int) = activity.getColor(id)
    val text get() = color(R.color.agent_text)
    val muted get() = color(R.color.agent_muted)
    val accent get() = color(R.color.agent_accent)
    fun shape(fill: Int, radius: Int = 16, stroke: Int? = null) = GradientDrawable().apply {
        setColor(fill); cornerRadius = dp(radius).toFloat(); stroke?.let { setStroke(dp(1), it) }
    }
    fun column() = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
    fun label(value: String, size: Float = 14f, bold: Boolean = false, tint: Int = text) = TextView(activity).apply {
        text = value; textSize = size; setTextColor(tint); setLineSpacing(dp(3).toFloat(), 1f)
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }
    fun space(host: LinearLayout, height: Int = 12) { host.addView(View(activity), LinearLayout.LayoutParams(1, dp(height))) }
    fun card(host: LinearLayout, title: String, description: String? = null): LinearLayout {
        val card = column().apply { setPadding(dp(18), dp(18), dp(18), dp(18)); background = shape(color(R.color.agent_surface), 20) }
        host.addView(card, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(16) })
        card.addView(label(title, 18f, true))
        description?.let { space(card, 6); card.addView(label(it, 13f, tint = muted)) }
        space(card, 14); return card
    }
    fun button(host: LinearLayout, label: String, primary: Boolean = false, action: () -> Unit) = Button(activity).apply {
        text = label; textSize = 14f; isAllCaps = false; gravity = Gravity.CENTER; minHeight = dp(50)
        setPadding(dp(14), dp(10), dp(14), dp(10)); setTextColor(if (primary) Color.WHITE else accent)
        background = shape(if (primary) Color.rgb(8, 127, 117) else color(R.color.agent_soft), 12)
        setOnClickListener { action() }; host.addView(this, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })
    }
    fun field(host: LinearLayout, title: String, hintText: String, type: Int): EditText {
        host.addView(label(title, 12f, true, muted)); space(host, 6)
        return EditText(activity).apply {
            hint = hintText; inputType = type; isSingleLine = true; textSize = 15f
            setTextColor(this@AgentUi.text); setHintTextColor(muted); setPadding(dp(14), dp(12), dp(14), dp(12)); minHeight = dp(52)
            background = StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_focused), shape(color(R.color.agent_background), 12, accent))
                addState(intArrayOf(), shape(color(R.color.agent_background), 12, color(R.color.agent_stroke)))
            }
            host.addView(this, LinearLayout.LayoutParams(-1, -2)); space(host, 14)
        }
    }
    fun select(host: LinearLayout, options: List<String>, changed: (Int) -> Unit): Spinner {
        val select = Spinner(activity, Spinner.MODE_DROPDOWN)
        select.adapter = object : ArrayAdapter<String>(activity, android.R.layout.simple_spinner_item, options) {
            override fun getView(position: Int, view: View?, parent: ViewGroup): View = item(position, view)
            override fun getDropDownView(position: Int, view: View?, parent: ViewGroup): View = item(position, view)
            private fun item(position: Int, reuse: View?): View = (reuse as? TextView ?: TextView(activity)).apply {
                text = getItem(position); textSize = 14f; setTextColor(this@AgentUi.text); minHeight = dp(48)
                setPadding(dp(14), dp(10), dp(14), dp(10)); gravity = Gravity.CENTER_VERTICAL
                setBackgroundColor(color(R.color.agent_surface))
            }
        }
        select.background = shape(color(R.color.agent_background), 12, color(R.color.agent_stroke))
        select.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: AdapterView<*>?) {}
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) { changed(position) }
        }
        host.addView(select, LinearLayout.LayoutParams(-1, -2)); return select
    }
    fun radio(host: LinearLayout, changed: (Boolean) -> Unit): RadioGroup {
        val group = RadioGroup(activity).apply { orientation = RadioGroup.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        for ((index, label) in listOf(activity.getString(R.string.ui_off), activity.getString(R.string.ui_on)).withIndex()) {
            group.addView(RadioButton(activity).apply {
                id = View.generateViewId(); tag = index == 1; text = label; textSize = 14f; minHeight = dp(50)
                setTextColor(this@AgentUi.text); buttonTintList = ColorStateList.valueOf(accent)
            }, RadioGroup.LayoutParams(0, -2, 1f))
        }
        group.check(group.getChildAt(0).id)
        group.setOnCheckedChangeListener { _, id -> changed(group.findViewById<RadioButton>(id).tag == true) }
        host.addView(group, LinearLayout.LayoutParams(-1, -2)); return group
    }
    fun setRadio(group: RadioGroup, enabled: Boolean) { group.check(group.getChildAt(if (enabled) 1 else 0).id) }
    fun section(host: LinearLayout, title: String, detail: String) {
        host.addView(label(title, 26f, true)); space(host, 4); host.addView(label(detail, 14f, tint = muted)); space(host, 20)
    }
}
