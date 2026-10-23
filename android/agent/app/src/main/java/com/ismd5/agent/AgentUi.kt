package com.ismd5.agent

import android.app.Activity
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*

/** Small native view helpers; colors follow the system day/night resources. */
class AgentUi(val activity: Activity) {
    fun dp(value: Int) = (value * activity.resources.displayMetrics.density).toInt()
    fun color(id: Int): Int = when(id) {
        R.color.agent_accent -> AgentAppearance.accent(activity)
        R.color.agent_soft -> MorpheStyle.blend(activity.getColor(R.color.agent_surface),AgentAppearance.accent(activity),0.18f)
        else -> activity.getColor(id)
    }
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
        val card = column().apply { setPadding(dp(18), dp(18), dp(18), dp(18)); background = MorpheStyle.card(color(R.color.agent_surface),accent,dp(26).toFloat(),AgentAppearance.isDark(activity)) }
        host.addView(card, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(16) })
        card.addView(label(title, 18f, true))
        description?.let { space(card, 6); card.addView(label(it, 13f, tint = muted)) }
        space(card, 14); return card
    }
    fun button(host: LinearLayout, label: String, primary: Boolean = false, action: () -> Unit) = Button(activity).apply {
        text = label; textSize = 14f; isAllCaps = false; gravity = Gravity.CENTER; minHeight = dp(50)
        setPadding(dp(14), dp(10), dp(14), dp(10)); setTextColor(if (primary) (if(Color.luminance(accent)>0.45) Color.BLACK else Color.WHITE) else accent)
        background = android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(color(R.color.agent_stroke)),shape(if (primary) accent else color(R.color.agent_soft), 28),null)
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
            override fun getView(position: Int, view: View?, parent: ViewGroup): View = item(position, view, false)
            override fun getDropDownView(position: Int, view: View?, parent: ViewGroup): View = item(position, view, true)
            private fun item(position: Int, reuse: View?, dropdown: Boolean): View = (reuse as? TextView ?: TextView(activity)).apply {
                text = getItem(position); textSize = 14f; setTextColor(this@AgentUi.text); minHeight = dp(52)
                isSingleLine = true; ellipsize = android.text.TextUtils.TruncateAt.END
                setPaddingRelative(dp(14), dp(10), dp(if(dropdown) 14 else 48), dp(10)); gravity = Gravity.CENTER_VERTICAL
                // The selected child must not cover the Spinner's rounded field background.
                setBackgroundColor(if(dropdown) color(R.color.agent_surface) else Color.TRANSPARENT)
            }
        }
        fun field(stroke:Int):LayerDrawable {
            val arrow=activity.getDrawable(R.drawable.ic_expand_more)!!.mutate().apply {setTint(muted)}
            return LayerDrawable(arrayOf(shape(color(R.color.agent_background), 12, stroke),arrow)).apply {
                setLayerSize(1,dp(24),dp(24))
                setLayerGravity(1,Gravity.END or Gravity.CENTER_VERTICAL)
                setLayerInsetRelative(1,0,0,dp(12),0)
            }
        }
        select.backgroundTintList=null
        select.background=StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused),field(accent))
            addState(intArrayOf(android.R.attr.state_pressed),field(accent))
            addState(intArrayOf(),field(color(R.color.agent_stroke)))
        }
        select.setPadding(0,0,0,0)
        select.minimumHeight=dp(52)
        select.setPopupBackgroundDrawable(shape(color(R.color.agent_surface),12,color(R.color.agent_stroke)))
        select.dropDownWidth=ViewGroup.LayoutParams.MATCH_PARENT
        select.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: AdapterView<*>?) {}
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) { changed(position) }
        }
        host.addView(select, LinearLayout.LayoutParams(-1, -2)); return select
    }
    fun toggle(host:LinearLayout,label:String?=null,changed:(Boolean)->Unit):Switch {
        val toggle=Switch(activity).apply {
            minHeight=dp(50);textSize=14f;setTextColor(this@AgentUi.text)
            thumbTintList=ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked),intArrayOf()),intArrayOf(accent,muted))
            trackTintList=ColorStateList.valueOf(color(R.color.agent_soft))
            text=label ?: activity.getString(R.string.ui_off)
            contentDescription=label ?: (host.getChildAt(0) as? TextView)?.text
            setPadding(0,dp(6),0,dp(6))
            setOnCheckedChangeListener {_,enabled->
                if(label==null) text=activity.getString(if(enabled) R.string.ui_on else R.string.ui_off)
                changed(enabled)
            }
        }
        host.addView(toggle,LinearLayout.LayoutParams(-1,-2))
        return toggle
    }
    fun section(host: LinearLayout, title: String, detail: String) {
        host.addView(label(title, 26f, true)); space(host, 20)
    }
}
