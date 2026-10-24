package com.ismd5.agent

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.*
import android.provider.Settings
import android.view.*
import android.widget.*
import org.json.JSONObject
import java.util.Locale

/** Morphe-inspired full screen updater; existing SHA-256 and package signer checks remain in UpdateManager. */
class MorpheUpdateActivity:Activity() {
    private val timer=Handler(Looper.getMainLooper())
    private val manager get()=AgentUpdateManager
    private val accent get()=AgentAppearance.accent(this)
    private val surface get()=getColor(R.color.agent_surface)
    private val bg get()=getColor(R.color.agent_background)
    private val fg get()=getColor(R.color.agent_text)
    private val muted get()=getColor(R.color.agent_muted)
    private fun dp(v:Int)=(resources.displayMetrics.density*v+0.5f).toInt()
    private lateinit var root:LinearLayout
    private lateinit var body:FrameLayout
    private lateinit var actions:LinearLayout
    private lateinit var heading:TextView
    private lateinit var subtitle:TextView
    private var stage="not-initialized"
    private var installAfterDownload=false
    private var ring:Ring?=null
    private var progressText:TextView?=null
    private var bytesText:TextView?=null
    private val refresh=object:Runnable {
        override fun run() {
            if(isFinishing || isDestroyed) return
            val next=manager.stage(this@MorpheUpdateActivity)
            if(stage!=next) {
                stage=next
                render()
                if(next=="ready" && installAfterDownload) {
                    installAfterDownload=false
                    install()
                }
            }
            if(stage=="downloading") {
                val percent=manager.downloadPercent(this@MorpheUpdateActivity).coerceIn(0,100)
                ring?.percent=percent
                progressText?.text=percent.toString()+"%"
                val bytes=release().optLong("sizeBytes",0)
                bytesText?.text=if(bytes>0) String.format(Locale.getDefault(),getString(R.string.morphe_update_bytes),
                    bytes*percent/100.0/1048576.0,bytes/1048576.0) else ""
            }
            timer.postDelayed(this,500)
        }
    }
    private fun release()=runCatching {
        JSONObject(getSharedPreferences("agent_update_preferences",0)
            .getString("release","{}") ?: "{}")
    }.getOrDefault(JSONObject())
    private fun label(value:String,size:Float,bold:Boolean=false,tint:Int=fg)=TextView(this).apply {
        text=value;textSize=size;setTextColor(tint)
        if(bold) setTypeface(null,Typeface.BOLD)
        setLineSpacing(dp(3).toFloat(),1f)
    }
    private fun button(title:String,filled:Boolean=false,clicked:()->Unit)=Button(this).apply {
        text=title;isAllCaps=false;textSize=15f
        setTextColor(if(filled) Color.WHITE else fg)
        background=GradientDrawable().apply {
            setColor(if(filled) accent else surface)
            cornerRadius=dp(30).toFloat()
            setStroke(dp(1),if(filled) accent else muted)
        }
        minHeight=dp(52)
        setOnClickListener{clicked()}
    }
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor=bg;window.navigationBarColor=bg
        root=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(20),dp(20),dp(20),dp(24));setBackgroundColor(bg)
        }
        val row=LinearLayout(this).apply {gravity=Gravity.CENTER_VERTICAL}
        row.addView(ImageView(this).apply {setImageResource(R.drawable.ic_agent)},
            LinearLayout.LayoutParams(dp(48),dp(48)))
        val labels=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL;setPadding(dp(13),0,0,0)}
        heading=label("",21f,true);subtitle=label("",13f,tint=muted)
        labels.addView(heading);labels.addView(subtitle)
        row.addView(labels)
        root.addView(row)
        body=FrameLayout(this)
        root.addView(body,LinearLayout.LayoutParams(-1,0,1f).apply {topMargin=dp(22)})
        actions=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL}
        root.addView(actions)
        setContentView(root)
    }
    override fun onResume(){super.onResume();timer.post(refresh)}
    override fun onPause(){timer.removeCallbacks(refresh);super.onPause()}
    private fun render() {
        body.removeAllViews();actions.removeAllViews()
        ring=null;progressText=null;bytesText=null
        val meta=release()
        val version=manager.availableVersion(this).ifBlank {meta.optString("versionName","—")}
        heading.text=when(stage) {
            "downloading"->getString(R.string.morphe_update_downloading)
            "ready"->getString(R.string.morphe_update_ready)
            "available"->getString(R.string.morphe_update_available)
            else->getString(R.string.morphe_update_title)
        }
        subtitle.text=getString(R.string.morphe_update_app_version,version)
        if(stage=="downloading") {
            ring=Ring()
            body.addView(ring,FrameLayout.LayoutParams(dp(225),dp(225),Gravity.CENTER))
            val labels=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL;gravity=Gravity.CENTER}
            progressText=label("0%",42f,true).apply {gravity=Gravity.CENTER}
            bytesText=label("",14f,tint=muted).apply {gravity=Gravity.CENTER}
            labels.addView(progressText);labels.addView(bytesText)
            body.addView(labels,FrameLayout.LayoutParams(-2,-2,Gravity.CENTER))
        } else {
            val scroller=ScrollView(this)
            val panel=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL}
            panel.addView(label(getString(R.string.morphe_update_from_to,version),16f,true))
            val total=meta.optLong("sizeBytes",0)
            if(total>0) panel.addView(label(String.format(Locale.getDefault(),
                getString(R.string.morphe_update_size),total/1048576.0),13f,tint=muted))
            panel.addView(label(getString(R.string.morphe_update_changes),18f,true),
                LinearLayout.LayoutParams(-1,-2).apply {topMargin=dp(28);bottomMargin=dp(12)})
            var count=0
            for((key,title) in listOf("features" to R.string.morphe_update_features,"fixes" to R.string.morphe_update_fixes,"improvements" to R.string.morphe_update_improvements)) {
                val changes=meta.optJSONObject("changes")?.optJSONArray(key) ?: continue
                if(changes.length()==0) continue
                count+=changes.length()
                panel.addView(label(getString(title)+" · "+changes.length(),14f,true,accent),
                    LinearLayout.LayoutParams(-1,-2).apply {topMargin=dp(9)})
                for(i in 0 until minOf(changes.length(),20))
                    panel.addView(label("• "+changes.optString(i).take(180),14f),
                        LinearLayout.LayoutParams(-1,-2).apply {topMargin=dp(6)})
            }
            if(count==0) panel.addView(label(meta.optString("notes").take(1500)
                .ifBlank{getString(R.string.morphe_update_no_notes)},
                14f,tint=muted))
            val history=meta.optJSONArray("history")
            if(history!=null && history.length()>0) {
                panel.addView(label(getString(R.string.morphe_update_history),18f,true),
                    LinearLayout.LayoutParams(-1,-2).apply {topMargin=dp(22)})
                for(i in 0 until minOf(history.length(),10)) {
                    val item=history.optJSONObject(i) ?: continue
                    panel.addView(label("● v"+item.optString("versionName")+" · "+item.optString("date"),13f,tint=muted))
                }
            }
            scroller.addView(panel);body.addView(scroller)
        }
        if(stage=="available" || stage=="ready" || stage.isEmpty()) {
            actions.addView(button(when(stage) {
                "ready"->getString(R.string.morphe_update_install);""->getString(R.string.morphe_update_check);else->getString(R.string.morphe_update_download)
            },true) {
                when(stage) {
                    "ready"->install()
                    ""->Thread({manager.check(this@MorpheUpdateActivity)},"ota-check").start()
                    else->runCatching {
                        UpdateDownloadService.start(this)
                        installAfterDownload=true
                    }.onFailure {
                        Toast.makeText(this,getString(R.string.morphe_update_download_failed),Toast.LENGTH_LONG).show()
                    }
                }
            },LinearLayout.LayoutParams(-1,dp(54)).apply {bottomMargin=dp(10)})
        }
        actions.addView(button(getString(R.string.morphe_update_close)){installAfterDownload=false;finish()},LinearLayout.LayoutParams(-1,dp(54)))
    }
    private fun install() {
        if(!manager.ready(this)) {
            Toast.makeText(this,getString(R.string.morphe_update_invalid),Toast.LENGTH_SHORT).show()
            return
        }
        if(Build.VERSION.SDK_INT>=26 && !packageManager.canRequestPackageInstalls()) {
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:"+packageName)))
            return
        }
        val uri=Uri.parse("content://"+packageName+".updates/update.apk")
        val view=Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri,"application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            clipData=ClipData.newUri(contentResolver,"Verified APK",uri)
        }
        runCatching {startActivity(view)}.onFailure {
            Toast.makeText(this,getString(R.string.morphe_update_install_failed),Toast.LENGTH_LONG).show()
        }
    }
    private inner class Ring:View(this@MorpheUpdateActivity) {
        var percent=0
            set(value){field=value;invalidate()}
        private val p=Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style=Paint.Style.STROKE;strokeWidth=dp(9).toFloat()
            strokeCap=Paint.Cap.ROUND
        }
        override fun onDraw(canvas:Canvas) {
            super.onDraw(canvas)
            val margin=dp(13).toFloat()
            val rect=RectF(margin,margin,width-margin,height-margin)
            p.color=muted;p.alpha=55;canvas.drawArc(rect,0f,360f,false,p)
            p.color=accent;p.alpha=255
            canvas.drawArc(rect,-90f,percent.coerceIn(0,100)*3.6f,false,p)
        }
    }
}
