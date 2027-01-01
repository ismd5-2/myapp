package com.ismd5.agent

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

internal fun AgentUi.recorderPage(title:Int):LinearLayout {
    val scroll=ScrollView(activity)
    val body=column()
    body.setPadding(dp(16),dp(18),dp(16),dp(12))
    body.addView(label(activity.getString(title),24f,true))
    space(body,16)
    scroll.addView(body)
    scroll.background=MorpheStyle.backdrop(color(R.color.agent_background),accent)
    WindowCompat.setDecorFitsSystemWindows(activity.window,false)
    WindowCompat.getInsetsController(activity.window,scroll).isAppearanceLightStatusBars=!AgentAppearance.isDark(activity)
    ViewCompat.setOnApplyWindowInsetsListener(scroll) {view,insets->
        val bars=insets.getInsets(WindowInsetsCompat.Type.systemBars())
        view.setPadding(bars.left,bars.top,bars.right,bars.bottom)
        insets
    }
    activity.setContentView(scroll)
    return body
}

class RecorderActivity:Activity() {
    private val ui by lazy {AgentUi(this)}
    private var video=false
    private var pending:String?=null
    override fun attachBaseContext(base:Context) {super.attachBaseContext(AgentAppearance.wrap(base))}
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        pending=state?.getString("pending")
        video=state?.getBoolean("video") ?: false
    }
    override fun onSaveInstanceState(out:Bundle) {
        out.putString("pending",pending)
        out.putBoolean("video",video)
        super.onSaveInstanceState(out)
    }
    override fun onResume() {
        super.onResume()
        RecordingSession.consentVisible=true
        RecordingSession.changed={if(!isFinishing) render()}
        render()
        if(intent.getBooleanExtra("discard",false)) {
            intent.removeExtra("discard")
            confirmDiscard()
        }
    }
    override fun onPause() {
        RecordingSession.changed=null
        if(pending==null) RecordingSession.consentVisible=false
        super.onPause()
    }
    override fun onDestroy() {
        if(pending!=null && !isChangingConfigurations) RecordingSession.consentVisible=false
        super.onDestroy()
    }
    override fun onRequestPermissionsResult(requestCode:Int,permissions:Array<out String>,results:IntArray) {
        super.onRequestPermissionsResult(requestCode,permissions,results)
        render()
    }
    private fun notice(id:Int)=Toast.makeText(this,id,Toast.LENGTH_LONG).show()
    private fun render() {
        val body=ui.recorderPage(R.string.quick_record)
        val token=RecordingSession.id
        val remote=RecordingSession.remote
        if(token!=null) {
            val card=ui.card(body,getString(if(remote) R.string.rec_remote else R.string.local_record_running),
                getString(if(remote) R.string.rec_remote_desc else R.string.local_record_review))
            if(VideoCaptureService.active!=null) {
                card.addView(ui.label(getString(R.string.rec_video_running),16f,true,ui.accent))
            } else if(remote && !RecordingSession.paused) {
                card.addView(ui.label(getString(R.string.rec_video_notice),13f))
                ui.button(card,getString(R.string.rec_video_add)) {requestVideo(token)}
            }
            if(!remote) ui.button(card,getString(if(RecordingSession.paused) R.string.rec_resume else R.string.rec_pause)) {
                if(token==RecordingSession.id) RecordingSession.pause(!RecordingSession.paused)
            }
            ui.button(card,getString(R.string.rec_stop),true) {
                if(token==RecordingSession.id) RecordingSession.finish(false)
                finish()
            }
            if(!remote) ui.button(card,getString(R.string.local_record_cancel)) {confirmDiscard()}
        } else if(RecordingSession.draft!=null) {
            val card=ui.card(body,getString(R.string.rec_draft),getString(R.string.rec_finish))
            ui.button(card,getString(R.string.rec_review),true) {RecordingSession.review(this);finish()}
        } else {
            val accessibility=AgentAccessibilityService.active!=null
            val notifications=RecordingSession.ready(this)
            val card=ui.card(body,getString(R.string.rec_preflight),getString(R.string.rec_permissions))
            if(!accessibility) ui.button(card,getString(R.string.control_accessibility)) {
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
            if(!notifications) ui.button(card,getString(R.string.pair_open_notification_settings)) {
                if(Build.VERSION.SDK_INT>=33 &&
                    checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED &&
                    !getPreferences(MODE_PRIVATE).getBoolean("asked",false)) {
                    getPreferences(MODE_PRIVATE).edit().putBoolean("asked",true).apply()
                    requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),7)
                } else startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE,packageName))
            }
            ui.toggle(card,getString(R.string.rec_video_only)) {video=it}.isChecked=video
            card.addView(ui.label(getString(R.string.rec_video_notice),13f,tint=ui.muted))
            ui.button(card,getString(R.string.local_record_start),true) {
                if(video) requestVideo("local") else begin(null)
            }.isEnabled=accessibility && notifications && pending==null
        }
        ui.item(body,R.drawable.ic_monitor,getString(R.string.rec_videos)) {
            startActivity(Intent(this,RecordingLibraryActivity::class.java))
        }
    }
    private fun confirmDiscard() {
        val token=RecordingSession.id ?: return
        if(RecordingSession.remote) return
        AlertDialog.Builder(this).setMessage(R.string.rec_discard).setNegativeButton(android.R.string.cancel,null)
            .setPositiveButton(R.string.local_record_cancel) {_,_->
                if(RecordingSession.id==token) RecordingSession.finish(true)
                finish()
            }.show()
    }

    @Suppress("DEPRECATION")
    private fun requestVideo(token:String) {
        if(pending!=null) return
        pending=token
        try {startActivityForResult(getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent(),71)}
        catch(_:Exception) {pending=null;video=false;notice(R.string.rec_video_error);render()}
    }
    @Deprecated("Platform Activity result")
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?) {
        super.onActivityResult(requestCode,resultCode,data)
        if(requestCode!=71) return
        val request=pending ?: return
        pending=null
        video=false
        if(resultCode!=RESULT_OK || data==null) {
            if(request=="local") AlertDialog.Builder(this).setMessage(R.string.rec_denied)
                .setNegativeButton(android.R.string.cancel,null)
                .setPositiveButton(R.string.local_record_start) {_,_->begin(null)}.show()
            else notice(R.string.rec_denied)
        } else if(request=="local") begin(data)
        else if(request==RecordingSession.id && RecordingSession.remote) addVideo(data)
    }
    private fun begin(grant:Intent?) {
        if(!RecordingSession.beginLocal(this)) {
            notice(when {
                AutomationGate.current()!="idle" -> R.string.local_automation_busy
                AgentAccessibilityService.active==null -> R.string.local_record_permission
                !RecordingSession.ready(this) -> R.string.rec_channel
                else -> R.string.rec_overlay_error
            })
            render()
            return
        }
        if(grant!=null) addVideo(grant)
        moveTaskToBack(true)
        finish()
    }
    private fun addVideo(grant:Intent) {
        try {startForegroundService(Intent(this,VideoCaptureService::class.java)
            .putExtra("session",RecordingSession.id).putExtra("grant",grant))}
        catch(_:Exception) {RecordingSession.finish(false);notice(R.string.rec_video_error)}
    }
}
