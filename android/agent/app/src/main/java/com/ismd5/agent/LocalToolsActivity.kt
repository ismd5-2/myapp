package com.ismd5.agent

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import org.json.JSONArray
import java.util.concurrent.Executors

/** Independent on-device API client and local UIAutomator editor, Morphe native UI. */
class LocalToolsActivity : Activity() {
    private lateinit var ui: AgentUi
    private lateinit var content: LinearLayout
    private lateinit var apiTab:TextView
    private lateinit var scriptsTab:TextView
    private val background=Executors.newSingleThreadExecutor()
    private var receiverActive=false
    private var runStatus: TextView?=null
    private val receiver=object: BroadcastReceiver() {
        override fun onReceive(context:Context?,intent:Intent?) {
            if(intent?.action!=AgentService.ACTION_STATUS) return
            val message=intent.getStringExtra(AgentService.EXTRA_MESSAGE) ?: return
            val extra=intent.getStringExtra(AgentService.EXTRA_PREVIEW)
            runStatus?.text=listOfNotNull(message,extra).joinToString(" · ")
        }
    }
    override fun attachBaseContext(base:Context) {super.attachBaseContext(AgentAppearance.wrap(base))}
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState)
        ui=AgentUi(this)
        val root=ui.column().apply {
            background=MorpheStyle.backdrop(ui.color(R.color.agent_background),ui.accent)
            setPadding(ui.dp(16),ui.dp(22),ui.dp(16),ui.dp(10))
        }
        root.addView(ui.label(getString(R.string.local_tools_title),24f,true))
        ui.space(root,8)
        val navigation=LinearLayout(this)
        val api=TextView(this).apply {
            text=getString(R.string.local_api_title);gravity=Gravity.CENTER
            textSize=14f;setTextColor(ui.accent);setPadding(ui.dp(8),ui.dp(15),ui.dp(8),ui.dp(15))
            setOnClickListener {showApi()}
        }
        val scripts=TextView(this).apply {
            text=getString(R.string.local_script_title);gravity=Gravity.CENTER
            textSize=14f;setTextColor(ui.accent);setPadding(ui.dp(8),ui.dp(15),ui.dp(8),ui.dp(15))
            setOnClickListener {showScripts()}
        }
        apiTab=api
        scriptsTab=scripts
        navigation.addView(api,LinearLayout.LayoutParams(0,-2,1f))
        navigation.addView(scripts,LinearLayout.LayoutParams(0,-2,1f))
        navigation.background=ui.shape(ui.color(R.color.agent_surface),26,ui.color(R.color.agent_stroke))
        root.addView(navigation)
        ui.space(root,14)
        val scroll=ScrollView(this).apply {isFillViewport=true;clipToPadding=false}
        content=ui.column()
        scroll.addView(content)
        root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        setContentView(root)
        WindowCompat.setDecorFitsSystemWindows(window,false)
        WindowCompat.getInsetsController(window,root).isAppearanceLightStatusBars=!AgentAppearance.isDark(this)
        ViewCompat.setOnApplyWindowInsetsListener(root) {view,insets->
            val bars=insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime=insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(ui.dp(16)+bars.left,ui.dp(22)+bars.top,
                ui.dp(16)+bars.right,ui.dp(10)+maxOf(bars.bottom,ime.bottom))
            insets
        }
        showApi()
    }
    override fun onStart() {
        super.onStart()
        ContextCompat.registerReceiver(this,receiver,IntentFilter(AgentService.ACTION_STATUS),ContextCompat.RECEIVER_NOT_EXPORTED)
        receiverActive=true
    }
    override fun onStop() {
        if(receiverActive) {unregisterReceiver(receiver);receiverActive=false}
        super.onStop()
    }
    override fun onDestroy() {background.shutdownNow();super.onDestroy()}
    private fun clipboard()=getSystemService(ClipboardManager::class.java)
    private fun exportItems(kind:String,store:LocalToolStore) {
        android.app.AlertDialog.Builder(this)
            .setMessage(R.string.local_clipboard_warning)
            .setNegativeButton(android.R.string.cancel,null)
            .setPositiveButton(R.string.local_export) {_,_->
                val value=JSONObject().put("format","ismd5-local-tools")
                    .put("version",1).put("kind",kind).put("items",store.read()).toString(2)
                clipboard().setPrimaryClip(ClipData.newPlainText(kind,value))
                notice(getString(R.string.local_copied))
            }.show()
    }
    private fun importItems(kind:String,store:LocalToolStore,onDone:()->Unit) {
        try {
            val text=clipboard().primaryClip?.getItemAt(0)?.coerceToText(this)?.toString()
                ?: error("Clipboard is empty")
            require(text.length<=160000) {"Import too large"}
            val data=JSONObject(text)
            require(data.getString("format")=="ismd5-local-tools" &&
                data.getInt("version")==1 && data.getString("kind")==kind) {"Invalid import"}
            val items=data.getJSONArray("items")
            require(items.length()<=50)
            val current=store.read()
            val indexed=linkedMapOf<String,JSONObject>()
            for(i in 0 until current.length()) {
                val entry=current.getJSONObject(i);indexed[entry.getString("name")]=entry
            }
            for(i in 0 until items.length()) {
                val entry=items.getJSONObject(i)
                if(kind=="api") LocalApiClient.validate(entry) else LocalAutomation.validate(entry)
                val name=entry.getString("name")
                require(name.length in 1..80)
                indexed[name]=entry
            }
            require(indexed.size<=50)
            val next=JSONArray()
            indexed.values.forEach {next.put(it)}
            store.save(next)
            notice(getString(R.string.local_imported))
            onDone()
        } catch(e:Exception) {error(e)}
    }
    private fun notice(message:String)=Toast.makeText(this,message,Toast.LENGTH_LONG).show()
    private fun error(err:Throwable) {notice(err.message?.take(160) ?: getString(R.string.local_error))}
    private fun multiline(host:LinearLayout,title:Int,lines:Int=4):EditText {
        return ui.field(host,getString(title),"",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE)
            .apply {isSingleLine=false;minLines=lines;maxLines=12;setHorizontallyScrolling(false);gravity=Gravity.TOP}
    }
    private fun highlight(api:Boolean) {
        apiTab.background=ui.shape(if(api) ui.color(R.color.agent_soft) else android.graphics.Color.TRANSPARENT,24)
        scriptsTab.background=ui.shape(if(!api) ui.color(R.color.agent_soft) else android.graphics.Color.TRANSPARENT,24)
    }
    private fun showApi() {
        highlight(true)
        runStatus=null
        content.removeAllViews()
        val presets=LocalToolStore(this,"api")
        val environment=LocalToolStore(this,"environment")
        val card=ui.card(content,getString(R.string.local_api_title))
        val name=ui.field(card,getString(R.string.local_name),"My API",InputType.TYPE_CLASS_TEXT)
        val methodNames=listOf("GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS")
        var method="GET"
        val methodSelect=ui.select(card,methodNames) {index->method=methodNames[index]}
        val url=ui.field(card,getString(R.string.local_url),"https://api.example.com/v1",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        val headers=multiline(card,R.string.local_headers,3).apply {setText("{}")}
        val body=multiline(card,R.string.local_body,5)
        val authModes=listOf("none","bearer","basic")
        var auth="none"
        val authSelect=ui.select(card,listOf(getString(R.string.local_auth_none),"Bearer Token","Basic Auth")){auth=authModes[it]}
        val credential=ui.field(card,getString(R.string.local_credential),"",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        val vars=multiline(card,R.string.local_environment,3).apply {
            setText(environment.get("default")?.optJSONObject("variables")?.toString(2) ?: "{}")
        }
        val expected=ui.field(card,getString(R.string.local_expect_status),"200",InputType.TYPE_CLASS_NUMBER)
        val contains=ui.field(card,getString(R.string.local_expect_contains),"",InputType.TYPE_CLASS_TEXT)
        val result=ui.card(content,getString(R.string.local_api_response))
        val output=ui.label("",12f,tint=ui.muted)
        output.setTextIsSelectable(true);result.addView(output)

        val saved=presets.names()
        var selected=""
        ui.select(card,listOf(getString(R.string.local_choose))+saved) {index->
            selected=if(index>0) saved[index-1] else ""
        }
        fun read():JSONObject = JSONObject()
            .put("name",name.text.toString().trim())
            .put("method",method)
            .put("url",url.text.toString().trim())
            .put("headers",JSONObject(headers.text.toString()))
            .put("body",body.text.toString())
            .put("auth",auth)
            .put("credential",credential.text.toString())
        fun readEnvironment():JSONObject {
            val parsed=JSONObject(vars.text.toString())
            require(parsed.length()<=60 && parsed.toString().length<=10000)
            for(key in parsed.keys()) require(parsed.get(key) is String && key.matches(Regex("[A-Za-z_][A-Za-z0-9_]{0,49}")))
            return parsed
        }
        ui.button(card,getString(R.string.local_api_send),true) {
            try {
                val request=read()
                LocalApiClient.validate(request)
                val variables=readEnvironment()
                environment.put(JSONObject().put("name","default").put("variables",variables))
                output.text=getString(R.string.local_running)
                background.execute {
                    try {
                        val response=LocalApiClient.execute(request,variables)
                        val status=response.getInt("status")
                        val expectedCode=expected.text.toString().toIntOrNull()
                        val expectedText=contains.text.toString()
                        val pass=(expectedCode==null || expectedCode==status) &&
                            (expectedText.isEmpty() || response.getString("body").contains(expectedText))
                        val display="HTTP $status · ${response.getLong("durationMs")}ms · ${if(pass) "PASS" else "FAIL"}\n" +
                            response.getJSONObject("headers").toString(2).take(12000)+"\n\n"+
                            response.getString("body")+
                            if(response.getBoolean("truncated")) "\n[TRUNCATED]" else ""
                        runOnUiThread {if(!isDestroyed) output.text=display}
                    } catch(e:Exception) {runOnUiThread {if(!isDestroyed) output.text=e.message}}
                }
            } catch(e:Exception) {error(e)}
        }
        ui.button(card,getString(R.string.local_save)) {
            try {
                val entry=read()
                LocalApiClient.validate(entry)
                presets.put(entry)
                environment.put(JSONObject().put("name","default").put("variables",readEnvironment()))
                notice(getString(R.string.local_saved))
            } catch(e:Exception) {error(e)}
        }
        ui.button(card,getString(R.string.local_load)) {
            try {
                val item=presets.get(selected) ?: return@button
                name.setText(item.getString("name"))
                url.setText(item.getString("url"))
                headers.setText(item.getJSONObject("headers").toString(2))
                body.setText(item.optString("body"))
                credential.setText(item.optString("credential"))
                methodSelect.setSelection(methodNames.indexOf(item.optString("method","GET")).coerceAtLeast(0))
                authSelect.setSelection(authModes.indexOf(item.optString("auth","none")).coerceAtLeast(0))
            } catch(e:Exception) {error(e)}
        }
        ui.button(card,getString(R.string.local_export)) {exportItems("api",presets)}
        ui.button(card,getString(R.string.local_import)) {importItems("api",presets) {showApi()}}
        ui.button(card,getString(R.string.local_delete)) {
            if(selected.isNotEmpty()) {
                android.app.AlertDialog.Builder(this)
                    .setMessage(getString(R.string.local_confirm_delete,selected))
                    .setNegativeButton(android.R.string.cancel,null)
                    .setPositiveButton(android.R.string.ok) {_,_->
                        presets.delete(selected);showApi()
                    }.show()
            }
        }
    }
    private fun showScripts() {
        highlight(false)
        content.removeAllViews()
        val scripts=LocalToolStore(this,"scripts")
        val card=ui.card(content,getString(R.string.local_script_title))
        val editor=multiline(card,R.string.local_script_json,10).apply {
            setText("""{
  "name": "Demo",
  "repeat": 1,
  "steps": [
    {"type": "wait", "ms": 1000},
    {"type": "home"}
  ]
}""")
        }
        val names=scripts.names()
        var selected=""
        ui.select(card,listOf(getString(R.string.local_choose))+names) {pos->
            selected=if(pos>0) names[pos-1] else ""
        }
        ui.button(card,getString(R.string.local_load)) {
            scripts.get(selected)?.let {editor.setText(it.toString(2))}
        }
        ui.button(card,getString(R.string.local_save)) {
            try {
                val script=LocalAutomation.validate(JSONObject(editor.text.toString()))
                scripts.put(script)
                notice(getString(R.string.local_saved))
            } catch(e:Exception) {error(e)}
        }
        ui.button(card,getString(R.string.local_script_start),true) {
            try {
                val script=LocalAutomation.validate(JSONObject(editor.text.toString()))
                scripts.put(script)
                startForegroundService(Intent(this,AgentService::class.java)
                    .setAction(AgentService.ACTION_LOCAL_RUN)
                    .putExtra(AgentService.EXTRA_LOCAL_NAME,script.getString("name")))
            } catch(e:Exception) {error(e)}
        }
        ui.button(card,getString(R.string.local_script_stop)) {
            startForegroundService(Intent(this,AgentService::class.java).setAction(AgentService.ACTION_LOCAL_STOP))
        }
        ui.button(card,getString(R.string.local_export)) {exportItems("scripts",scripts)}
        ui.button(card,getString(R.string.local_import)) {importItems("scripts",scripts) {showScripts()}}
        ui.button(card,getString(R.string.local_delete)) {
            if(selected.isNotEmpty()) {
                android.app.AlertDialog.Builder(this)
                    .setMessage(getString(R.string.local_confirm_delete,selected))
                    .setNegativeButton(android.R.string.cancel,null)
                    .setPositiveButton(android.R.string.ok) {_,_->scripts.delete(selected);showScripts()}
                    .show()
            }
        }
        val state=ui.card(content,getString(R.string.local_status))
        runStatus=ui.label(when(AutomationGate.current()) {
            "local" -> getString(R.string.local_script_running)
            "admin" -> getString(R.string.local_automation_busy)
            else -> getString(R.string.local_idle)
        },13f,true,ui.accent)
        state.addView(runStatus)
    }
}
