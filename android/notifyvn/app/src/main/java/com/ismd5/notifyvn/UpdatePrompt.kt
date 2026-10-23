package com.ismd5.notifyvn

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView

/** A small in-app Snackbar-like surface; Android Toast cannot contain action buttons. */
class UpdatePrompt(private val activity:Activity, private val install:()->Unit) {
    private val handler=Handler(Looper.getMainLooper())
    private var running=false
    private var shown=""
    private var banner:View?=null
    private val poll=object:Runnable {
        override fun run() {
            if(!running || activity.isFinishing || activity.isDestroyed) return
            val stage=UpdateManager.stage(activity)
            val percent=UpdateManager.downloadPercent(activity)
            val version=UpdateManager.availableVersion(activity)
            val key="$stage:$version:$percent"
            if(key!=shown) {
                shown=key
                if(stage.isEmpty()) hide() else render(stage,version,percent)
            }
            handler.postDelayed(this,650)
        }
    }
    fun start(opened:Boolean=false) {
        if(opened) UpdateManager.onAppOpened(activity)
        if(running)return
        running=true
        handler.post(poll)
    }
    fun stop() {
        running=false
        handler.removeCallbacks(poll)
        hide()
        shown=""
    }
    private fun hide() {
        val view=banner
        if(view!=null) (view.parent as? FrameLayout)?.removeView(view)
        banner=null
    }
    private fun dp(value:Int)=(value*activity.resources.displayMetrics.density+0.5f).toInt()
    private fun render(stage:String,version:String,percent:Int) {
        hide()
        val root=activity.findViewById<FrameLayout>(android.R.id.content) ?: return
        val card=LinearLayout(activity).apply {
            orientation=LinearLayout.VERTICAL
            background=GradientDrawable().apply {
                setColor(UiAppearance.surface(activity))
                cornerRadius=dp(15).toFloat()
                setStroke(dp(1),UiAppearance.border(activity))
            }
            elevation=dp(12).toFloat()
            setPadding(dp(16),dp(12),dp(16),dp(13))
        }
        val message=when(stage) {
            "ready"->activity.getString(R.string.update_banner_ready,version)
            "downloading"->activity.getString(R.string.update_banner_downloading,version,percent.coerceIn(0,100))
            else->activity.getString(R.string.update_banner_available,version)
        }
        card.addView(TextView(activity).apply {
            text=message
            textSize=14f
            setTextColor(UiAppearance.foreground(activity))
            setTypeface(null,Typeface.BOLD)
            setMaxLines(3)
        })
        if(stage=="downloading") {
            card.addView(ProgressBar(activity,null,android.R.attr.progressBarStyleHorizontal).apply {
                isIndeterminate=percent<=0
                progress=percent.coerceIn(0,100)
                max=100
            },LinearLayout.LayoutParams(-1,dp(9)).apply {topMargin=dp(10)})
        } else {
            val actions=LinearLayout(activity).apply {
                orientation=LinearLayout.HORIZONTAL
                gravity=Gravity.END
            }
            val defer=Button(activity).apply {
                text=activity.getString(R.string.update_action_defer)
                isAllCaps=false
                setOnClickListener { UpdateManager.defer(activity); hide(); shown="" }
            }
            actions.addView(defer,LinearLayout.LayoutParams(0,dp(46),1f))
            actions.addView(Button(activity).apply {
                text=activity.getString(if(stage=="ready") R.string.update_action_install
                    else R.string.update_action_update)
                isAllCaps=false
                setOnClickListener {
                    hide()
                    shown=""
                    if(stage=="ready") install()
                    else {
                        runCatching { UpdateDownloadService.start(activity) }.onFailure {
                            android.widget.Toast.makeText(activity,
                                activity.getString(R.string.update_download_start_failed),android.widget.Toast.LENGTH_LONG).show()
                        }
                    }
                }
            },LinearLayout.LayoutParams(0,dp(46),1f))
            card.addView(actions,LinearLayout.LayoutParams(-1,-2).apply {topMargin=dp(7)})
        }
        root.addView(card,FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM).apply {
            leftMargin=dp(12);rightMargin=dp(12);bottomMargin=dp(95)
        })
        banner=card
    }
}
