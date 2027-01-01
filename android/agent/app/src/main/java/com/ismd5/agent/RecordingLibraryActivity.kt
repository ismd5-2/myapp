package com.ismd5.agent

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.text.format.DateFormat
import android.text.format.DateUtils
import android.widget.LinearLayout
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import org.json.JSONArray
import java.io.File

class RecordingLibraryActivity:Activity() {
    private val ui by lazy {AgentUi(this)}
    private var exporting:File?=null
    private var player:VideoView?=null

    override fun attachBaseContext(base:Context) {super.attachBaseContext(AgentAppearance.wrap(base))}
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        exporting=RecordingFiles.clips(this).find {it.name==state?.getString("export")}
        render()
    }
    override fun onSaveInstanceState(out:Bundle) {
        out.putString("export",exporting?.name)
        super.onSaveInstanceState(out)
    }
    override fun onDestroy() {player?.stopPlayback();super.onDestroy()}

    @Suppress("DEPRECATION")
    private fun render() {
        val page=ui.recorderPage(R.string.rec_videos)
        val files=RecordingFiles.clips(this)
        if(files.isEmpty()) page.addView(ui.label(getString(R.string.rec_video_empty)))
        files.forEach {file->
            val title=DateFormat.format("yyyy-MM-dd · HH:mm:ss",file.lastModified()).toString()
            val row=ui.card(page,title,android.text.format.Formatter.formatShortFileSize(this,file.length()))
            ui.button(row,getString(R.string.rec_video_local),true) {preview(file)}
            ui.button(row,getString(R.string.rec_video_export)) {
                exporting=file
                startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type="video/mp4"
                    putExtra(Intent.EXTRA_TITLE,"Agent-"+file.lastModified()+".mp4")
                },72)
            }
            ui.button(row,getString(R.string.local_delete)) {
                AlertDialog.Builder(this).setMessage(R.string.rec_video_delete)
                    .setNegativeButton(android.R.string.cancel,null)
                    .setPositiveButton(android.R.string.ok) {_,_->
                        if(!RecordingFiles.delete(file)) notice(false)
                        render()
                    }.show()
            }
        }
    }
    private fun preview(file:File) {
        val body=ui.column()
        val video=VideoView(this)
        player=video
        body.addView(video,LinearLayout.LayoutParams(-1,0,2f))
        val list=ui.column()
        val markers=runCatching {JSONArray(RecordingFiles.markers(file).readText())}.getOrNull()
        for(i in 0 until (markers?.length() ?: 0)) {
            val row=markers?.optJSONObject(i) ?: continue
            val ms=row.optInt("ms").coerceAtLeast(0)
            ui.button(list,getString(R.string.rec_at,row.optInt("step"),DateUtils.formatElapsedTime(ms/1000L))) {
                video.seekTo(ms)
                video.start()
            }
        }
        if(list.childCount>0) body.addView(android.widget.ScrollView(this).apply {addView(list)},
            LinearLayout.LayoutParams(-1,0,1f))
        val dialog=AlertDialog.Builder(this).setView(body).setNegativeButton(android.R.string.cancel,null)
            .setOnDismissListener {video.stopPlayback();player=null}.show()
        dialog.window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        dialog.window?.setLayout(-1,(resources.displayMetrics.heightPixels*0.85).toInt())
        video.setMediaController(MediaController(this))
        video.setOnErrorListener {_,_,_->notice(false);dialog.dismiss();true}
        video.setVideoPath(file.absolutePath)
        video.start()
    }

    @Deprecated("Platform Activity result")
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?) {
        super.onActivityResult(requestCode,resultCode,data)
        if(requestCode!=72) return
        val source=exporting ?: return
        exporting=null
        val uri=data?.data ?: return
        if(resultCode!=RESULT_OK || uri.scheme!="content") return
        Thread {
            val success=runCatching {
                source.inputStream().use {input->
                    checkNotNull(contentResolver.openOutputStream(uri,"wt")).use {output->input.copyTo(output)}
                }
            }.isSuccess
            runOnUiThread {notice(success)}
        }.start()
    }
    private fun notice(ok:Boolean)=Toast.makeText(applicationContext,
        if(ok) R.string.rec_video_exported else R.string.rec_video_failed,Toast.LENGTH_LONG).show()
}
