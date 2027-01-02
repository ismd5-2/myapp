package com.ismd5.agent

import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

internal fun AgentUi.icon(drawable:Int, tint:Int=accent) = ImageView(activity).apply {
    setImageResource(drawable)
    imageTintList=ColorStateList.valueOf(tint)
    importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO
}

internal fun AgentUi.item(host:LinearLayout, drawable:Int, title:String, detail:String="", click:()->Unit):TextView {
    val row=LinearLayout(activity).apply {
        gravity=Gravity.CENTER_VERTICAL
        minimumHeight=dp(56)
        contentDescription=title
        setPadding(dp(8),dp(9),dp(8),dp(9))
        isFocusable=true
        setOnClickListener { click() }
    }
    row.addView(icon(drawable).apply {
        background=shape(color(R.color.agent_soft),14)
        setPadding(dp(8),dp(8),dp(8),dp(8))
    },LinearLayout.LayoutParams(dp(38),dp(38)))
    val sub=label(detail,12f,tint=muted)
    row.addView(column().apply {
        setPadding(dp(11),0,dp(4),0)
        addView(label(title,14f,true))
        addView(sub)
    },LinearLayout.LayoutParams(0,-2,1f))
    sub.visibility=if(detail.isEmpty()) View.GONE else View.VISIBLE
    row.addView(icon(R.drawable.ic_right,muted),LinearLayout.LayoutParams(dp(16),dp(16)))
    host.addView(row,LinearLayout.LayoutParams(-1,-2))
    return sub
}

internal enum class Destination(val title:Int, val image:Int, val page:Int) {
    HOME(R.string.nav_home,R.drawable.ic_overview,4),
    CONNECT(R.string.ui_tab_connection,R.drawable.ic_link,0),
    SCRIPTS(R.string.local_footer_automation,R.drawable.ic_automation,-1),
    POSTMAN(R.string.local_footer_postman,R.drawable.ic_api_tools,-1),
    MORE(R.string.nav_more,R.drawable.ic_more,5);
    fun open(ui:AgentUi, pageName:String=if(this==POSTMAN) "api" else "scripts", name:String?=null) {
        val activity=ui.activity
        if(page>=0) {
            activity.startActivity(Intent(activity,MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("open_tab",page))
            activity.finish()
        } else {
            activity.startActivity(Intent(activity,LocalToolsActivity::class.java)
                .putExtra("page",pageName).putExtra("scriptName",name))
        }
    }
}

internal class MorpheNavigation(private val ui:AgentUi, select:(Destination)->Unit) {
    val bar=LinearLayout(ui.activity).apply {
        background=ui.shape(ui.color(R.color.agent_surface),30,ui.color(R.color.agent_stroke))
        setPadding(ui.dp(4),ui.dp(6),ui.dp(4),ui.dp(6))
        elevation=ui.dp(3).toFloat()
        layoutParams=LinearLayout.LayoutParams(-1,-2).apply {
            setMargins(ui.dp(8),ui.dp(6),ui.dp(8),ui.dp(10))
        }
    }
    init {
        for(dest in Destination.entries) {
            val item=ui.column().apply {
                gravity=Gravity.CENTER_HORIZONTAL
                minimumHeight=ui.dp(52)
                isFocusable=true
                contentDescription=context.getString(dest.title)
                addView(ui.icon(dest.image).apply {
                    setPadding(ui.dp(6),ui.dp(5),ui.dp(6),ui.dp(5))
                },LinearLayout.LayoutParams(ui.dp(48),ui.dp(31)))
                addView(ui.label(contentDescription.toString(),11f,true).apply {
                    gravity=Gravity.CENTER
                    importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO
                })
                setOnClickListener {select(dest)}
            }
            val weight=when(dest) {
                Destination.HOME -> 1.12f
                Destination.SCRIPTS -> 1.24f
                Destination.MORE -> .82f
                else -> 1f
            }
            bar.addView(item,LinearLayout.LayoutParams(0,-2,weight))
        }
    }
    fun highlight(dest:Destination) {
        Destination.entries.forEachIndexed { i,d ->
            val item=bar.getChildAt(i) as LinearLayout
            item.isSelected=d==dest
            val color=if(d==dest) ui.accent else ui.muted
            val image=item.getChildAt(0) as ImageView
            image.background=ui.shape(if(d==dest) ui.color(R.color.agent_soft) else Color.TRANSPARENT,24)
            image.imageTintList=ColorStateList.valueOf(color)
            (item.getChildAt(1) as TextView).setTextColor(color)
        }
    }
}
