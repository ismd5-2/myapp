package com.ismd5.agent

import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TabHost
import android.widget.TabWidget

/** Native tabs with horizontally scrollable labels and independently measured panels. */
class LocalApiTabs(ui:AgentUi,host:LinearLayout,titles:List<Int>) {
    val panels=titles.map {ui.column().apply {setPadding(0,ui.dp(12),0,ui.dp(8))}}
    val tabs=TabHost(ui.activity)
    init {
        val layout=ui.column()
        val strip=TabWidget(ui.activity).apply {id=android.R.id.tabs;orientation=LinearLayout.HORIZONTAL}
        val scroll=HorizontalScrollView(ui.activity).apply {
            isHorizontalScrollBarEnabled=false
            addView(strip,FrameLayout.LayoutParams(-2,-2))
        }
        val frames=FrameLayout(ui.activity).apply {id=android.R.id.tabcontent}
        layout.addView(scroll,LinearLayout.LayoutParams(-1,-2))
        layout.addView(frames,LinearLayout.LayoutParams(-1,-2))
        tabs.addView(layout)
        host.addView(tabs,LinearLayout.LayoutParams(-1,-2))
        tabs.setup()
        titles.forEachIndexed {i,title->
            val panel=panels[i].apply {id=View.generateViewId()}
            frames.addView(panel,FrameLayout.LayoutParams(-1,-2))
            val label=ui.label(ui.activity.getString(title),13f,true).apply {
                gravity=Gravity.CENTER
                minHeight=ui.dp(48)
                setPadding(ui.dp(14),ui.dp(8),ui.dp(14),ui.dp(8))
                isFocusable=true
            }
            tabs.addTab(tabs.newTabSpec(i.toString()).setIndicator(label).setContent(panel.id))
        }
        fun refresh() {
            panels.forEachIndexed {i,panel->panel.visibility=if(i==tabs.currentTab) View.VISIBLE else View.GONE}
            titles.indices.forEach {i->
                strip.getChildAt(i).background=ui.shape(if(i==tabs.currentTab)
                    ui.color(R.color.agent_soft) else android.graphics.Color.TRANSPARENT,16)
            }
            frames.requestLayout()
        }
        tabs.setOnTabChangedListener {refresh()}
        refresh()
    }
}
