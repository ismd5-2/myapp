package com.ismd5.agent

import android.os.Build
import android.view.Gravity
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

internal class AgentOverview(private val ui:AgentUi, private val connect:()->Unit) {
    private val context=ui.activity
    private val ready=ui.label("",12f,true,ui.accent)
    private val mode=ui.label("",14f,true)
    private val control:TextView
    private val session:TextView
    private val recent=ui.column()
    val page=ui.column()
    init {
        with(ui) {
            val hero=column().apply {
                setPadding(dp(14),dp(16),dp(14),dp(8))
                background=MorpheStyle.card(color(R.color.agent_surface),accent,dp(26).toFloat(),AgentAppearance.isDark(context))
            }
            val top=LinearLayout(context).apply {gravity=Gravity.CENTER_VERTICAL}
            top.addView(column().apply {
                ready.setPadding(dp(10),dp(5),dp(10),dp(5))
                ready.background=shape(color(R.color.agent_surface),22)
                addView(ready)
                space(this,8)
                addView(label(Build.MANUFACTURER.replaceFirstChar { it.uppercaseChar() },24f,true))
                addView(label("Android "+Build.VERSION.RELEASE,14f,tint=muted))
            }, LinearLayout.LayoutParams(0,-2,1.35f))
            top.addView(ImageView(context).apply {
                setImageResource(R.drawable.ic_device_scene)
                adjustViewBounds=true
            },LinearLayout.LayoutParams(0,dp(115),1f))
            hero.addView(top)
            val first=LinearLayout(context).apply {
                gravity=Gravity.CENTER_VERTICAL
                minimumHeight=dp(50)
                isFocusable=true
                setOnClickListener { connect() }
                addView(icon(R.drawable.ic_link),LinearLayout.LayoutParams(dp(21),dp(21)))
                mode.setPadding(dp(9),0,dp(5),0)
                addView(mode,LinearLayout.LayoutParams(0,-2,1f))
            }
            control=label("",12f,true,muted).apply {maxWidth=dp(117)}
            first.addView(control)
            hero.addView(first)
            val second=LinearLayout(context).apply {
                gravity=Gravity.CENTER_VERTICAL
                minimumHeight=dp(50)
                isFocusable=true
                setOnClickListener {connect()}
                addView(icon(R.drawable.ic_monitor),LinearLayout.LayoutParams(dp(21),dp(21)))
                addView(label("Dashboard",14f,true).apply {setPadding(dp(9),0,dp(5),0)},LinearLayout.LayoutParams(0,-2,1f))
            }
            session=label("",12f,true,muted).apply {maxWidth=dp(117)}
            second.addView(session)
            hero.addView(second)
            page.addView(hero)
            space(page)
            val actions=LinearLayout(context)
            button(actions,context.getString(R.string.quick_record),true) {
                Destination.SCRIPTS.open(ui,"record")
            }.apply {
                setCompoundDrawablesWithIntrinsicBounds(icon(R.drawable.ic_record,currentTextColor).drawable,null,null,null)
                setPadding(dp(8),0,dp(8),0)
                layoutParams=LinearLayout.LayoutParams(0,-2,1.2f).apply {marginEnd=dp(8)}
            }
            button(actions,context.getString(R.string.script_list)) { Destination.SCRIPTS.open(ui) }
                .layoutParams=LinearLayout.LayoutParams(0,-2,1f)
            page.addView(actions)
            space(page,18)
            page.addView(label(context.getString(R.string.recent_scripts),17f,true))
            space(page,10)
            recent.background=shape(color(R.color.agent_surface),22)
            page.addView(recent)
        }
    }
    fun status(controlMode:String,controlText:String,sessionText:String,active:Boolean) {
        mode.text=controlMode
        control.text=controlText
        session.text=sessionText
        ready.text=context.getString(if(active) R.string.control_ready else R.string.go_setup)
    }
    fun refresh() {
        recent.removeAllViews()
        runCatching {
            val scripts=LocalToolStore(context,"scripts").read()
            for(i in scripts.length()-1 downTo (scripts.length()-3).coerceAtLeast(0)) {
                val script=scripts.getJSONObject(i)
                val name=script.getString("name")
                ui.item(recent,R.drawable.ic_steps,name,context.getString(R.string.script_steps,script.getJSONArray("steps").length())) {
                    Destination.SCRIPTS.open(ui,"scripts",name)
                }
            }
            if(scripts.length()==0) ui.item(recent,R.drawable.ic_steps,context.getString(R.string.script_empty)) {Destination.SCRIPTS.open(ui)}
        }.onFailure {recent.addView(ui.label(context.getString(R.string.local_error)))}
    }
}
