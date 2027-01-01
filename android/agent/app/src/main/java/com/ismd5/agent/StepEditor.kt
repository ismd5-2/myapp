package com.ismd5.agent

import android.app.AlertDialog
import android.content.Intent
import android.text.InputType
import android.view.DragEvent
import android.view.Gravity
import android.view.View
import android.widget.*
import androidx.core.widget.doAfterTextChanged
import org.json.JSONArray
import org.json.JSONObject

/** The JSON editor and the native editor share a single document. */
internal class StepEditor(private val ui:AgentUi, host:LinearLayout, private val source:EditText) {
    private val activity=ui.activity
    private fun label(id:Int)=activity.getString(id)
    private val list=ui.column()
    private var updating=false
    private val name=ui.field(host,label(R.string.local_name),"",InputType.TYPE_CLASS_TEXT)
    private val count:EditText
    private val ask:Switch
    init {
        host.addView(ui.label(label(R.string.step_hold),12f,tint=ui.muted))
        host.addView(list)
        ui.space(host)
        host.addView(ui.label(label(R.string.script_rules),16f,true))
        count=ui.field(host,label(R.string.script_repeat),"1",InputType.TYPE_CLASS_TEXT)
        ask=ui.toggle(host,label(R.string.script_ask)) { on -> change { it.put("onError",if(on) "ask" else "stop") } }
        name.doAfterTextChanged { text-> change {it.put("name",text.toString())} }
        count.doAfterTextChanged { text->
            val value=text.toString()
            change {it.put("repeat",value.toIntOrNull() ?: value)}
        }
        source.doAfterTextChanged { if(!updating) render() }
        render()
    }
    private fun change(update:(JSONObject)->Unit) {
        if(updating) return
        updating=true
        try {
            val doc=JSONObject(source.text.toString())
            update(doc)
            source.setText(doc.toString(2))
        } catch(_:Exception) { invalid() } finally {updating=false}
    }
    private fun invalid()=Toast.makeText(activity,R.string.local_error,Toast.LENGTH_SHORT).show()
    private fun title(step:JSONObject)=when(val type=step.getString("type")) {
        "tap"->label(R.string.step_tap)
        "swipe"->label(R.string.step_swipe)
        "wait"->label(R.string.step_wait)
        else->type
    }
    private fun detail(step:JSONObject)=when(step.optString("type")) {
        "tap" -> "X "+step.optString("x")+" · Y "+step.optString("y")
        "wait" -> step.optString("ms")+" ms"
        "swipe" -> step.optString("durationMs")+" ms"
        else -> ""
    }
    private fun render() {
        updating=true
        list.removeAllViews()
        try {
            val doc=JSONObject(source.text.toString())
            val steps=doc.getJSONArray("steps")
            require(steps.length()<=200)
            name.setText(doc.optString("name"))
            count.setText(doc.optString("repeat","1"))
            ask.isChecked=doc.optString("onError")=="ask"
            for(i in 0 until steps.length()) {
                val step=steps.getJSONObject(i)
                val row=LinearLayout(activity).apply {
                    gravity=Gravity.CENTER_VERTICAL
                    background=ui.shape(ui.color(R.color.agent_surface),15)
                    isFocusable=true
                    setOnClickListener {edit(i)}
                    addView(ui.icon(R.drawable.ic_handle,ui.muted),LinearLayout.LayoutParams(ui.dp(32),ui.dp(24)))
                    addView(ui.column().apply {
                        addView(ui.label("${i+1}   "+title(step),14f,true))
                        val hint=detail(step)
                        if(hint.isNotBlank()) addView(ui.label(hint,12f,tint=ui.muted))
                    },LinearLayout.LayoutParams(0,-2,1f))
                    addView(ui.icon(R.drawable.ic_right),LinearLayout.LayoutParams(ui.dp(32),ui.dp(20)))
                    minimumHeight=ui.dp(58)
                    setOnLongClickListener { it.startDragAndDrop(null,View.DragShadowBuilder(it),it,0) }
                    setOnDragListener {target,event->
                        val dragged=event.localState as? View
                        if(dragged==null || dragged.parent!==list) false else {
                            when(event.action) {
                                DragEvent.ACTION_DRAG_ENTERED -> target.alpha=.55f
                                DragEvent.ACTION_DRAG_EXITED,DragEvent.ACTION_DRAG_ENDED -> target.alpha=1f
                                DragEvent.ACTION_DROP -> {
                                    val from=list.indexOfChild(dragged)/2
                                    target.post {move(from,i)}
                                }
                            }
                            true
                        }
                    }
                }
                list.addView(row)
                ui.space(list,6)
            }
        } catch(_:Exception) {
            list.removeAllViews()
            list.addView(ui.label(label(R.string.local_error)))
        } finally {updating=false}
    }
    private fun move(from:Int,to:Int) {
        change {doc->reorder(doc.getJSONArray("steps"),from,to)}
        render()
    }
    private fun edit(index:Int) {
        val doc=JSONObject(source.text.toString())
        val steps=doc.getJSONArray("steps")
        val step=steps.getJSONObject(index)
        val fields=ui.column().apply {setPadding(ui.dp(20),ui.dp(12),ui.dp(20),ui.dp(8))}
        val numbers=listOf("x","y","x1","y1","x2","y2","ms","durationMs","timeoutMs")
            .filter {step.has(it)}.associateWith {key->
                val title=if(key=="ms" || key=="durationMs") label(R.string.step_duration) else key.uppercase()
                ui.field(fields,title,"",InputType.TYPE_CLASS_NUMBER).apply {setText(step.optString(key))}
            }
        val condition=ui.field(fields,label(R.string.script_if),"",InputType.TYPE_CLASS_TEXT)
        condition.setText(step.optString("ifResourceId"))
        lateinit var dialog:AlertDialog
        fun modified():JSONObject?=try {
            val value=JSONObject(step.toString())
            numbers.forEach {(key,input)->value.put(key,input.text.toString().toInt())}
            val id=condition.text.toString().trim()
            if(id.isEmpty()) value.remove("ifResourceId") else value.put("ifResourceId",id)
            LocalAutomation.validate(singleStep(value))
            value
        } catch(_:Exception){invalid();null}
        ui.button(fields,label(R.string.script_test),true) {
            val value=modified() ?: return@button
            AlertDialog.Builder(activity).setMessage(activity.getString(R.string.script_confirm,index+1,title(value),android.os.Build.MODEL))
                .setNegativeButton(android.R.string.cancel,null)
                .setPositiveButton(android.R.string.ok) {_,_->
                    activity.startForegroundService(Intent(activity,AgentService::class.java)
                        .setAction(AgentService.ACTION_LOCAL_RUN)
                        .putExtra(AgentService.EXTRA_STEP,singleStep(value).toString()))
                }.show()
        }
        if(index>0) ui.button(fields,label(R.string.step_up)) {dialog.dismiss();move(index,index-1)}
        if(index<steps.length()-1) ui.button(fields,label(R.string.step_down)) {dialog.dismiss();move(index,index+1)}
        ui.button(fields,label(R.string.step_remove)) {
            steps.remove(index)
            source.setText(doc.toString(2))
            dialog.dismiss()
        }
        dialog=AlertDialog.Builder(activity).setTitle(title(step)).setView(ScrollView(activity).apply {addView(fields)})
            .setNegativeButton(android.R.string.cancel,null).setPositiveButton(android.R.string.ok,null).show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val value=modified() ?: return@setOnClickListener
            steps.put(index,value)
            source.setText(doc.toString(2))
            dialog.dismiss()
        }
    }
    companion object {
        fun singleStep(step:JSONObject)=JSONObject().put("name","Preview").put("repeat",1).put("steps",JSONArray().put(step))
        fun reorder(steps:JSONArray,from:Int,to:Int) {
            require(from in 0 until steps.length() && to in 0 until steps.length())
            if(from==to) return
            val moved=steps.get(from)
            val delta=if(to>from) 1 else -1
            var i=from
            while(i!=to) {
                steps.put(i,steps.get(i+delta))
                i+=delta
            }
            steps.put(to,moved)
        }
    }
}
