package com.ismd5.agent

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.drawable.Drawable
import android.net.Uri
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.*
import java.util.concurrent.Executors

/** Selected apps have recycled rows and a bounded icon cache loaded off the UI thread. */
class SelectedAppsView(private val owner:Activity,private val remove:(String)->Unit):LinearLayout(owner) {
    private data class Entry(val pkg:String,val name:String,val version:String,val system:Boolean,val icon:Drawable?,val installed:Boolean)
    private val ui=AgentUi(owner)
    private val loader=Executors.newSingleThreadExecutor()
    private var packages=emptyList<String>()
    private var entries=emptyList<Entry>()
    private var pending:java.util.concurrent.Future<*>?=null
    private var revision=0
    private var closed=false
    private val empty=ui.label(owner.getString(R.string.ui_no_selection),13f,tint=ui.muted)
    private val list=ListView(owner)
    private val adapter=object:BaseAdapter() {
        override fun getCount()=entries.size
        override fun getItem(position:Int)=entries[position]
        override fun getItemId(position:Int)=position.toLong()
        override fun getView(position:Int,convert:View?,parent:ViewGroup):View {
            val row=convert as? LinearLayout ?: LinearLayout(owner).apply {
                gravity=Gravity.CENTER_VERTICAL;setPadding(0,ui.dp(6),0,ui.dp(6))
                addView(ImageView(owner),LayoutParams(ui.dp(40),ui.dp(40)))
                addView(ui.column().apply {
                    setPadding(ui.dp(10),0,ui.dp(4),0)
                    addView(ui.label("",14f,true));addView(ui.label("",11f,tint=ui.muted))
                },LayoutParams(0,-2,1f))
                addView(Button(owner).apply {text="×";textSize=22f;isAllCaps=false;minWidth=0;setPadding(0,0,0,0);background=null;setTextColor(ui.accent)},LayoutParams(ui.dp(48),ui.dp(48)))
            }
            val entry=entries[position]
            (row.getChildAt(0) as ImageView).setImageDrawable(entry.icon ?: owner.getDrawable(android.R.drawable.sym_def_app_icon))
            (row.getChildAt(1) as LinearLayout).apply {
                (getChildAt(0) as TextView).text=entry.name
                (getChildAt(1) as TextView).text=entry.pkg+"\n"+entry.version+" · "+owner.getString(if(!entry.installed) R.string.ui_not_installed else if(entry.system) R.string.ui_system_app else R.string.ui_user_app)
            }
            row.setOnClickListener {details(entry)}
            row.contentDescription=owner.getString(R.string.ui_app_details,entry.name)
            (row.getChildAt(2) as Button).apply {
                contentDescription=owner.getString(R.string.ui_remove_app,entry.name)
                setOnClickListener {remove(entry.pkg)}
            }
            return row
        }
    }
    init {
        orientation=VERTICAL
        addView(empty);list.adapter=adapter;list.dividerHeight=ui.dp(1)
        list.visibility=GONE;list.isNestedScrollingEnabled=true
        list.setOnTouchListener {view,event->
            view.parent.requestDisallowInterceptTouchEvent(event.actionMasked!=MotionEvent.ACTION_UP && event.actionMasked!=MotionEvent.ACTION_CANCEL)
            false
        }
        addView(list,LayoutParams(-1,ui.dp(100)))
    }
    fun setPackages(values:List<String>) {
        if(closed || packages==values) return
        pending?.cancel(true)
        packages=values.toList();val generation=++revision
        entries=emptyList();adapter.notifyDataSetChanged()
        empty.text=owner.getString(if(values.isEmpty()) R.string.ui_no_selection else R.string.ui_loading_apps)
        empty.visibility=VISIBLE;list.visibility=GONE
        if(values.isEmpty()) return
        pending=loader.submit {
            val pm=owner.packageManager
            val loaded=values.map {pkg->
                if(Thread.currentThread().isInterrupted) return@submit
                runCatching {
                    val info=pm.getApplicationInfo(pkg,0)
                    Entry(pkg,info.loadLabel(pm).toString(),pm.getPackageInfo(pkg,0).versionName.orEmpty(),
                        info.flags and ApplicationInfo.FLAG_SYSTEM!=0,runCatching {info.loadIcon(pm)}.getOrNull(),true)
                }.getOrElse {Entry(pkg,pkg,"",false,null,false)}
            }
            owner.runOnUiThread {
                if(closed || revision!=generation || owner.isDestroyed || owner.isFinishing) return@runOnUiThread
                entries=loaded;adapter.notifyDataSetChanged()
                empty.visibility=GONE;list.visibility=VISIBLE
                list.layoutParams.height=ui.dp((values.size*96).coerceIn(96,320));list.requestLayout()
            }
        }
    }
    private fun details(entry:Entry) {
        val dialog=AlertDialog.Builder(owner).setTitle(entry.name)
            .setMessage(entry.pkg+"\n"+owner.getString(R.string.ui_version_label,entry.version)+"\n"+
                owner.getString(if(!entry.installed) R.string.ui_not_installed else if(entry.system) R.string.ui_system_app else R.string.ui_user_app))
            .setPositiveButton(R.string.ui_done,null)
        if(entry.installed) dialog.setNeutralButton(R.string.ui_app_info) {_,_->
            owner.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+entry.pkg)))
        }
        dialog.show()
    }
    fun close() {closed=true;revision++;loader.shutdownNow();entries=emptyList()}
}
