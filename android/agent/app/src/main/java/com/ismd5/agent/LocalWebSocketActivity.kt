package com.ismd5.agent

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class LocalWebSocketActivity:Activity() {
    private lateinit var session:LocalWebSocketClient
    private lateinit var status:TextView
    private lateinit var log:TextView
    private val events=ArrayDeque<String>()
    private val clock=SimpleDateFormat("HH:mm:ss",Locale.ROOT)
    override fun attachBaseContext(base:Context) {super.attachBaseContext(AgentAppearance.wrap(base))}
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState)
        val ui=AgentUi(this)
        val root=ui.column().apply {
            background=MorpheStyle.backdrop(ui.color(R.color.agent_background),ui.accent)
            setPadding(ui.dp(16),ui.dp(16),ui.dp(16),ui.dp(10))
        }
        ui.button(root,getString(R.string.ws_back)) {finish()}
        status=ui.label(getString(R.string.ws_closed),14f,true,ui.accent)
        root.addView(status)
        val pages=LocalApiTabs(ui,root,listOf(R.string.ws_connection,R.string.ws_message,R.string.ws_events))
        pages.tabs.layoutParams=LinearLayout.LayoutParams(-1,0,1f)
        fun panel(index:Int):LinearLayout {
            val scroll=ScrollView(this).apply {isFillViewport=true}
            val content=ui.column()
            scroll.addView(content)
            pages.panels[index].addView(scroll,LinearLayout.LayoutParams(-1,-1))
            return content
        }
        val connection=panel(0)
        val messages=panel(1)
        val eventPanel=panel(2)
        val card=ui.card(connection,getString(R.string.ws_title),getString(R.string.ws_foreground))
        val store=LocalToolStore(this,"websocket")
        val name=ui.field(card,getString(R.string.local_name),"",InputType.TYPE_CLASS_TEXT)
        val url=ui.field(card,getString(R.string.local_url),"wss://example.com/socket",
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        val headers=ui.field(card,getString(R.string.local_headers),"",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE)
            .apply {isSingleLine=false;minLines=3;setText("{}");setHorizontallyScrolling(false)}
        val environmentName=intent?.getStringExtra("environment_name") ?: "default"
        card.addView(ui.label(getString(R.string.ws_environment,environmentName),13f,tint=ui.muted))
        val controls=ui.column()
        card.addView(controls)
        lateinit var connect:android.widget.Button
        lateinit var disconnect:android.widget.Button
        lateinit var send:android.widget.Button
        session=LocalWebSocketClient {event->
            runOnUiThread {if(!isDestroyed) {
                if(event.kind in setOf("connecting","open","closing","closed","error") &&
                    event.kind!=session.state()) return@runOnUiThread
                val label=when(event.kind) {
                    "connecting"->getString(R.string.ws_connecting)
                    "open"->getString(R.string.ws_open)
                    "closing"->getString(R.string.ws_closing)
                    "closed"->getString(R.string.ws_closed)
                    "error"->getString(R.string.ws_failed)
                    "limit"->getString(R.string.ws_limit)
                    "received","received_binary"->getString(R.string.ws_received)
                    else->getString(R.string.ws_sent)
                }
                if(event.kind in setOf("connecting","open","closing","closed","error")) {
                    status.text=label+(event.code?.let {" · $it"} ?: "")
                    val idle=session.state() in setOf("closed","error")
                    connect.isEnabled=idle;disconnect.isEnabled=!idle
                    disconnect.visibility=if(idle) View.GONE else View.VISIBLE
                    send.isEnabled=session.state()=="open"
                    if(event.kind=="open") pages.tabs.currentTab=1
                    url.isEnabled=idle;headers.isEnabled=idle
                }
                append(label+(if(event.kind.endsWith("_binary")) " [Base64]" else ""),event.text)
            }}
        }
        fun attempt(action:()->Unit) {
            try {action()} catch(e:Exception) {
                Toast.makeText(this,getString(when(e.message) {
                    "WS_MESSAGE_TOO_LARGE"->R.string.ws_limit
                    "WS_NOT_CONNECTED"->R.string.ws_closed
                    "WS_RESERVED_HEADER"->R.string.ws_reserved_header
                    else->R.string.ws_invalid
                }),Toast.LENGTH_LONG).show()
            }
        }
        fun profile():JSONObject {
            val title=name.text.toString().trim()
            require(title.length in 1..80)
            val entry=JSONObject().put("name",title).put("url",url.text.toString().trim())
                .put("headers",JSONObject(headers.text.toString()))
            LocalWebSocketClient.request(entry.getString("url"),entry.getJSONObject("headers"),
                LocalToolStore(this,"environment").get(environmentName)?.optJSONObject("variables") ?: JSONObject())
            return entry
        }
        connect=ui.button(controls,getString(R.string.ws_connect),true) {
            attempt {
                val vars=LocalToolStore(this,"environment").get(environmentName)?.optJSONObject("variables") ?: JSONObject()
                session.connect(LocalWebSocketClient.request(url.text.toString(),JSONObject(headers.text.toString()),vars))
            }
        }
        disconnect=ui.button(root,getString(R.string.ws_disconnect)) {session.disconnect()}
            .apply {isEnabled=false;visibility=View.GONE}
        val saved=store.names().toMutableList()
        val options=(listOf(getString(R.string.local_choose))+saved).toMutableList()
        var selected=""
        val selector=ui.select(card,options) {index->selected=if(index==0) "" else saved[index-1]}
        val more=ui.button(card,getString(R.string.local_more_actions)) {}
        val menu=android.widget.PopupMenu(this,more)
        more.setOnClickListener {menu.show()}
        val profileActions=mutableMapOf<Int,()->Unit>()
        fun profileAction(title:Int,action:()->Unit) {
            menu.menu.add(0,title,profileActions.size,title)
            profileActions[title]=action
        }
        menu.setOnMenuItemClickListener {item->profileActions[item.itemId]?.invoke();true}
        profileAction(R.string.local_save) {
            attempt {
                val item=profile();store.put(item)
                val title=item.getString("name")
                if(title !in saved) {
                    saved.add(title);options.add(title)
                    (selector.adapter as android.widget.ArrayAdapter<*>).notifyDataSetChanged()
                }
                selector.setSelection(saved.indexOf(title)+1)
                Toast.makeText(this,R.string.local_saved,Toast.LENGTH_SHORT).show()
            }
        }
        profileAction(R.string.local_load) {
            attempt {
                check(session.state() in setOf("closed","error"))
                store.get(selected)?.let {
                    name.setText(it.getString("name"));url.setText(it.getString("url"))
                    headers.setText(it.getJSONObject("headers").toString(2))
                }
            }
        }
        profileAction(R.string.local_delete) {
            if(selected.isNotEmpty()) android.app.AlertDialog.Builder(this)
                .setMessage(getString(R.string.local_confirm_delete,selected))
                .setNegativeButton(android.R.string.cancel,null)
                .setPositiveButton(android.R.string.ok){_,_->
                    attempt {
                        store.delete(selected)
                        val index=saved.indexOf(selected)
                        if(index>=0) {saved.removeAt(index);options.removeAt(index+1)}
                        selected="";selector.setSelection(0)
                        (selector.adapter as android.widget.ArrayAdapter<*>).notifyDataSetChanged()
                    }
                }.show()
        }
        val messageCard=ui.card(messages,getString(R.string.ws_message))
        var binary=false
        ui.select(messageCard,listOf(getString(R.string.ws_text),getString(R.string.ws_binary))) {binary=it==1}
        val message=ui.field(messageCard,getString(R.string.ws_message),"",
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE).apply {
                isSingleLine=false;minLines=3;maxLines=10;gravity=Gravity.TOP
                setHorizontallyScrolling(false)
            }
        send=ui.button(messageCard,getString(R.string.ws_send),true) {
            attempt {session.send(message.text.toString(),binary)}
        }.apply {isEnabled=false}
        val history=ui.card(eventPanel,getString(R.string.ws_events))
        log=ui.label("",12f,tint=ui.muted).apply {setTextIsSelectable(true)}
        history.addView(log)
        ui.button(history,getString(R.string.ws_clear)) {events.clear();log.text=""}
        ui.button(history,getString(R.string.ws_copy)) {
            android.app.AlertDialog.Builder(this).setMessage(R.string.local_clipboard_warning)
                .setNegativeButton(android.R.string.cancel,null)
                .setPositiveButton(R.string.ws_copy){_,_->
                    getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("WebSocket",log.text))
                    Toast.makeText(this,R.string.local_copied,Toast.LENGTH_SHORT).show()
                }.show()
        }
        setContentView(root)
        WindowCompat.setDecorFitsSystemWindows(window,false)
        WindowCompat.getInsetsController(window,root).isAppearanceLightStatusBars=!AgentAppearance.isDark(this)
        ViewCompat.setOnApplyWindowInsetsListener(root){view,insets->
            val bars=insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime=insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(ui.dp(16)+bars.left,ui.dp(16)+bars.top,
                ui.dp(16)+bars.right,ui.dp(10)+maxOf(bars.bottom,ime.bottom))
            insets
        }
    }
    private fun append(label:String,text:String) {
        events.addLast(clock.format(Date())+" · "+label+if(text.isEmpty()) "" else "\n"+text.take(12000))
        while(events.size>100 || events.sumOf {it.length}>65536) events.removeFirst()
        log.text=events.joinToString("\n\n")
    }
    override fun onStop() {
        if(::session.isInitialized) session.disconnect()
        super.onStop()
    }
    override fun onDestroy() {
        if(::session.isInitialized) session.disconnect()
        super.onDestroy()
    }
}
