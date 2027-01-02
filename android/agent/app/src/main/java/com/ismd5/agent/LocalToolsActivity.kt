package com.ismd5.agent

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.ClipData
import android.content.ClipboardManager
import android.net.Uri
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
    private var selectedPage = ""
    private lateinit var navigation:MorpheNavigation
    private lateinit var scroll:ScrollView
    private lateinit var heading:TextView
    private val background=Executors.newSingleThreadExecutor()
    private var receiverActive=false
    private var runStatus: TextView?=null
    private var selectedFile:Uri?=null
    private var fileLabel:TextView?=null
    // Never put request secrets or unsaved script text in an Activity state Bundle.
    private companion object {
        var apiDraft:JSONObject?=null
        var scriptDraft:String?=null
    }
    private var applyOAuthToken:((String,String)->Unit)?=null
    private var captureDraft:(()->Unit)?=null
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?) {
        super.onActivityResult(requestCode,resultCode,data)
        if(requestCode==712 && resultCode==RESULT_OK) {
            val env=data?.getStringExtra("environment_name") ?: return
            val key=data.getStringExtra("token_variable") ?: return
            if(key.matches(Regex("[A-Za-z_][A-Za-z0-9_]{0,49}")))
                runCatching {applyOAuthToken?.invoke(env,key)}.onFailure {error(it)}
        }
        if(requestCode==711 && resultCode==RESULT_OK) {
            val file=data?.data ?: return
            if(file.scheme!="content") return
            runCatching {
                contentResolver.takePersistableUriPermission(file,Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            selectedFile=file
            fileLabel?.text=file.lastPathSegment?.takeLast(70) ?: getString(R.string.local_file_selected)
        }
    }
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
        heading=ui.label(getString(R.string.local_tools_title),24f,true)
        root.addView(heading)
        ui.space(root,8)
        scroll=ScrollView(this).apply {isFillViewport=true;clipToPadding=false}
        content=ui.column()
        scroll.addView(content)
        root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        navigation=MorpheNavigation(ui) { dest ->
            when(dest) {
                Destination.POSTMAN -> if(selectedPage!="api") showApi()
                Destination.SCRIPTS -> if(selectedPage!="scripts") showScripts()
                else -> { captureDraft?.invoke(); dest.open(ui) }
            }
        }
        root.addView(navigation.bar)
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
        val target=savedInstanceState?.getString("page") ?: intent.getStringExtra("page")
        if(target=="scripts" || target=="record") {
            showScripts()
            if(target=="record") startActivity(Intent(this,RecorderActivity::class.java))
        } else showApi()
    }
    override fun onSaveInstanceState(out:Bundle) {
        captureDraft?.invoke()
        out.putString("page",selectedPage)
        super.onSaveInstanceState(out)
    }
    override fun onStart() {
        super.onStart()
        ContextCompat.registerReceiver(this,receiver,IntentFilter(AgentService.ACTION_STATUS),ContextCompat.RECEIVER_NOT_EXPORTED)
        receiverActive=true
    }
    override fun onResume() {
        super.onResume()
        if(selectedPage=="scripts" && RecordingSession.draft!=null) showScripts()
    }
    override fun onStop() {
        captureDraft?.invoke()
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
            val items=if(kind=="api" && data.has("info")) {
                PostmanCollectionCompat.import(data)
            } else {
                require(data.getString("format")=="ismd5-local-tools" &&
                    data.getInt("version")==1 && data.getString("kind")==kind) {"Invalid import"}
                data.getJSONArray("items")
            }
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
        val dest=if(api) Destination.POSTMAN else Destination.SCRIPTS
        heading.text=getString(dest.title)
        navigation.highlight(dest)
        scroll.scrollTo(0,0)
    }
    private fun animateDestination() {
        content.animate().cancel()
        content.removeAllViews()
        content.alpha = 0f
        content.translationY = ui.dp(10).toFloat()
        content.post {
            if (!isFinishing && !isDestroyed)
                content.animate().alpha(1f).translationY(0f).setDuration(180L)
                    .setInterpolator(android.view.animation.DecelerateInterpolator()).start()
        }
    }
    private fun showApi() {
        selectedPage = "api"
        captureDraft?.invoke()
        captureDraft=null
        selectedFile=null
        highlight(true)
        runStatus=null
        animateDestination()
        val presets=LocalToolStore(this,"api")
        val environment=LocalToolStore(this,"environment")
        val card=ui.card(content,getString(R.string.local_api_title))
        val name=ui.field(card,getString(R.string.local_name),"My API",InputType.TYPE_CLASS_TEXT)
        val methodNames=listOf("GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS")
        var method="GET"
        val methodSelect=ui.select(card,methodNames) {index->method=methodNames[index]}
        val url=ui.field(card,getString(R.string.local_url),"https://api.example.com/v1",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        val requestTabs=LocalApiTabs(ui,card,listOf(
            R.string.local_tab_params,R.string.local_tab_headers,R.string.local_tab_body,
            R.string.local_tab_auth,R.string.local_tab_tests,R.string.local_tab_settings))
        val paramsPanel=requestTabs.panels[0]
        val headersPanel=requestTabs.panels[1]
        val bodyPanel=requestTabs.panels[2]
        val authPanel=requestTabs.panels[3]
        val testsPanel=requestTabs.panels[4]
        val settingsPanel=requestTabs.panels[5]
        val headers=multiline(headersPanel,R.string.local_headers,3).apply {setText("{}")}
        val query=multiline(paramsPanel,R.string.local_query,2).apply {setText("{}")}
        val bodyModes=listOf("raw","json","form","multipart","graphql")
        var bodyMode="raw"
        val modeSelect=ui.select(bodyPanel,bodyModes){bodyMode=bodyModes[it]}
        val body=multiline(bodyPanel,R.string.local_body,5)
        val form=multiline(bodyPanel,R.string.local_form_fields,3).apply {setText("{}")}
        val graphql=multiline(bodyPanel,R.string.local_graphql_vars,3).apply {setText("{}")}
        fileLabel=ui.label(getString(R.string.local_file_none),13f,tint=ui.muted)
        bodyPanel.addView(fileLabel)
        ui.button(bodyPanel,getString(R.string.local_choose_file)) {
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE);type="*/*"
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            },711)
        }
        val authModes=listOf("none","bearer","basic","oauth2","apikey")
        var auth="none"
        val authSelect=ui.select(authPanel,listOf(getString(R.string.local_auth_none),"Bearer Token","Basic Auth",
            "OAuth2 access token","API Key")){auth=authModes[it]}
        val credential=ui.field(authPanel,getString(R.string.local_credential),"",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        val apiKeyName=ui.field(authPanel,getString(R.string.local_api_key_name),"X-API-Key",InputType.TYPE_CLASS_TEXT)
        var apiKeyLocation="header"
        val locationSelect=ui.select(authPanel,listOf("API Key: Header","API Key: Query")) {
            apiKeyLocation=if(it==0) "header" else "query"
        }
        var followRedirects=false
        val redirectSwitch=ui.toggle(settingsPanel,getString(R.string.local_redirects)) {followRedirects=it}
        var environmentName=getPreferences(MODE_PRIVATE).getString("api_environment","default") ?: "default"
        val environmentNames=(listOf("default")+environment.names()).distinct().toMutableList()
        val environmentSelect=ui.select(settingsPanel,environmentNames) {}
        val environmentLabel=ui.field(settingsPanel,getString(R.string.local_environment_name),"",
            InputType.TYPE_CLASS_TEXT).apply {setText(environmentName)}
        val vars=multiline(settingsPanel,R.string.local_environment,3).apply {
            setText(environment.get(environmentName)?.optJSONObject("variables")?.toString(2) ?: "{}")
        }
        fun saveEnvironment():JSONObject {
            val title=environmentLabel.text.toString().trim()
            require(title.length in 1..80)
            val variables=JSONObject(vars.text.toString())
            require(variables.length()<=60 && variables.toString().length<=10000)
            for(key in variables.keys()) require(variables.get(key) is String &&
                key.matches(Regex("[A-Za-z_][A-Za-z0-9_]{0,49}")))
            environment.put(JSONObject().put("name",title).put("variables",variables))
            if(title !in environmentNames) {
                environmentNames.add(title)
                (environmentSelect.adapter as android.widget.ArrayAdapter<*>).notifyDataSetChanged()
            }
            environmentName=title
            getPreferences(MODE_PRIVATE).edit().putString("api_environment",title).apply()
            return variables
        }
        environmentSelect.setSelection(environmentNames.indexOf(environmentName).coerceAtLeast(0))
        environmentSelect.onItemSelectedListener=object:android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent:android.widget.AdapterView<*>?) {}
            override fun onItemSelected(parent:android.widget.AdapterView<*>?,view:android.view.View?,position:Int,id:Long) {
                val next=environmentNames[position]
                if(next==environmentName) return
                try {
                    saveEnvironment()
                    environmentName=next
                    environmentLabel.setText(next)
                    vars.setText(environment.get(next)?.optJSONObject("variables")?.toString(2) ?: "{}")
                    getPreferences(MODE_PRIVATE).edit().putString("api_environment",next).apply()
                } catch(e:Exception) {
                    error(e)
                    environmentSelect.setSelection(environmentNames.indexOf(environmentName).coerceAtLeast(0))
                }
            }
        }
        ui.button(settingsPanel,getString(R.string.local_save_environment)) {
            try {saveEnvironment();notice(getString(R.string.local_saved))} catch(e:Exception) {error(e)}
        }
        applyOAuthToken={env,key->
            if(env==environmentName) {
                vars.setText(environment.get(env)?.optJSONObject("variables")?.toString(2) ?: "{}")
                auth="oauth2"
                authSelect.setSelection(authModes.indexOf("oauth2"))
                credential.setText("{{"+key+"}}")
            }
        }
        val expected=ui.field(testsPanel,getString(R.string.local_expect_status),"200",InputType.TYPE_CLASS_NUMBER)
        val contains=ui.field(testsPanel,getString(R.string.local_expect_contains),"",InputType.TYPE_CLASS_TEXT)
        val assertPath=ui.field(testsPanel,getString(R.string.local_assert_path),"$.data.ok",InputType.TYPE_CLASS_TEXT)
        val assertEquals=ui.field(testsPanel,getString(R.string.local_assert_equals),"",InputType.TYPE_CLASS_TEXT)
        val extractPath=ui.field(testsPanel,getString(R.string.local_extract_path),"$.data.token",InputType.TYPE_CLASS_TEXT)
        val extractVar=ui.field(testsPanel,getString(R.string.local_extract_var),"auth_token",InputType.TYPE_CLASS_TEXT)
        val result=ui.card(content,getString(R.string.local_api_response))
        val summary=ui.label("",13f,true,ui.accent)
        result.addView(summary)
        val responseTabs=LocalApiTabs(ui,result,listOf(R.string.local_tab_body,
            R.string.local_tab_headers,R.string.local_tab_tests))
        val output=ui.label("",12f,tint=ui.muted)
        output.setTextIsSelectable(true);responseTabs.panels[0].addView(output)
        val responseHeaders=ui.label("",12f,tint=ui.muted).apply {setTextIsSelectable(true)}
        responseTabs.panels[1].addView(responseHeaders)
        val responseTests=ui.label("",12f,tint=ui.muted).apply {setTextIsSelectable(true)}
        responseTabs.panels[2].addView(responseTests)
        ui.button(result,getString(R.string.local_copy_response)) {
            android.app.AlertDialog.Builder(this).setMessage(R.string.local_clipboard_warning)
                .setNegativeButton(android.R.string.cancel,null)
                .setPositiveButton(R.string.local_copy_response){_,_->
                    clipboard().setPrimaryClip(ClipData.newPlainText("response",output.text))
                    notice(getString(R.string.local_copied))
                }.show()
        }

        val saved=presets.names().toMutableList()
        var selected=""
        val savedOptions=(listOf(getString(R.string.local_choose))+saved).toMutableList()
        val savedSelect=ui.select(card,savedOptions) {index->
            selected=if(index>0) saved[index-1] else ""
        }
        fun read():JSONObject = JSONObject()
            .put("name",name.text.toString().trim())
            .put("method",method)
            .put("url",url.text.toString().trim())
            .put("headers",JSONObject(headers.text.toString()))
            .put("query",JSONObject(query.text.toString()))
            .put("body",body.text.toString())
            .put("bodyMode",bodyMode)
            .put("formFields",JSONObject(form.text.toString()))
            .put("multipartFields",JSONObject(form.text.toString()))
            .put("graphqlVariables",JSONObject(graphql.text.toString()))
            .put("fileUri",selectedFile?.toString() ?: "")
            .put("fileName",selectedFile?.lastPathSegment?.takeLast(100) ?: "file")
            .put("fileMime",selectedFile?.let {contentResolver.getType(it)} ?: "application/octet-stream")
            .put("auth",auth)
            .put("apiKeyName",apiKeyName.text.toString().ifBlank {"X-API-Key"})
            .put("apiKeyLocation",apiKeyLocation)
            .put("followRedirects",followRedirects)
            .put("expectedStatus",expected.text.toString().toIntOrNull() ?: JSONObject.NULL)
            .put("expectedContains",contains.text.toString())
            .put("assertPath",assertPath.text.toString())
            .put("assertEquals",assertEquals.text.toString())
            .put("extractPath",extractPath.text.toString())
            .put("extractVar",extractVar.text.toString())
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
                val variables=saveEnvironment()
                val responseEnvironment=environmentName
                output.text=getString(R.string.local_running)
                background.execute {
                    try {
                        val response=LocalApiClient.execute(request,variables,this@LocalToolsActivity)
                        val status=response.getInt("status")
                        val checks=LocalApiAssertions.evaluate(request,response,variables)
                        environment.put(JSONObject().put("name",responseEnvironment).put("variables",variables))
                        val history=LocalToolStore(applicationContext,"history")
                        if(history.read().length()>=50) {
                            val current=history.read()
                            val recent=JSONArray()
                            for(j in 1 until current.length()) recent.put(current.getJSONObject(j))
                            history.save(recent)
                        }
                        history.put(JSONObject().put("name","Request "+System.currentTimeMillis())
                            .put("request",request.optString("name")).put("status",status)
                            .put("durationMs",response.getLong("durationMs")))
                        val pass=checks.getBoolean("passed")
                        val rawBody=response.getString("body")
                        val formatted=runCatching {
                            if(rawBody.trimStart().startsWith("[")) JSONArray(rawBody).toString(2)
                            else JSONObject(rawBody).toString(2)
                        }.getOrDefault(rawBody)
                        runOnUiThread {if(!isDestroyed) {
                            summary.text="HTTP $status · ${response.getLong("durationMs")} ms · " +
                                "${response.getLong("sizeBytes")} B · ${if(pass) "PASS" else "FAIL"}"
                            output.text=formatted+if(response.getBoolean("truncated")) "\n[TRUNCATED]" else ""
                            responseHeaders.text=response.getJSONObject("headers").toString(2)
                            responseTests.text=checks.getJSONArray("checks").toString(2)
                            if(environmentName==responseEnvironment) vars.setText(variables.toString(2))
                        }}
                    } catch(e:Exception) {runOnUiThread {if(!isDestroyed) output.text=e.message}}
                }
            } catch(e:Exception) {error(e)}
        }
        ui.button(card,getString(R.string.local_save)) {
            try {
                val entry=read()
                LocalApiClient.validate(entry)
                presets.put(entry)
                val savedName=entry.getString("name")
                if(savedName !in saved) {
                    saved.add(savedName);savedOptions.add(savedName)
                    (savedSelect.adapter as android.widget.ArrayAdapter<*>).notifyDataSetChanged()
                }
                savedSelect.setSelection(saved.indexOf(savedName)+1)
                selected=savedName
                saveEnvironment()
                notice(getString(R.string.local_saved))
            } catch(e:Exception) {error(e)}
        }
        fun loadRequest(item:JSONObject) {
                name.setText(item.getString("name"))
                url.setText(item.getString("url"))
                headers.setText(item.optJSONObject("headers")?.toString(2) ?: "{}")
                query.setText(item.optJSONObject("query")?.toString(2) ?: "{}")
                body.setText(item.optString("body"))
                form.setText((item.optJSONObject("formFields") ?: item.optJSONObject("multipartFields"))?.toString(2) ?: "{}")
                graphql.setText(item.optJSONObject("graphqlVariables")?.toString(2) ?: "{}")
                credential.setText(item.optString("credential"))
                expected.setText(if(item.isNull("expectedStatus")) "" else item.optString("expectedStatus"))
                contains.setText(item.optString("expectedContains"))
                assertPath.setText(item.optString("assertPath"))
                assertEquals.setText(item.optString("assertEquals"))
                extractPath.setText(item.optString("extractPath"))
                extractVar.setText(item.optString("extractVar"))
                apiKeyName.setText(item.optString("apiKeyName","X-API-Key"))
                locationSelect.setSelection(if(item.optString("apiKeyLocation","header")=="query") 1 else 0)
                redirectSwitch.isChecked=item.optBoolean("followRedirects",false)
                selectedFile=item.optString("fileUri").takeIf {it.isNotBlank()}?.let {Uri.parse(it)}
                fileLabel?.text=selectedFile?.lastPathSegment ?: getString(R.string.local_file_none)
                modeSelect.setSelection(bodyModes.indexOf(item.optString("bodyMode","raw")).coerceAtLeast(0))
                methodSelect.setSelection(methodNames.indexOf(item.optString("method","GET")).coerceAtLeast(0))
                authSelect.setSelection(authModes.indexOf(item.optString("auth","none")).coerceAtLeast(0))
        }
        apiDraft?.let {runCatching {loadRequest(it)}}
        captureDraft={runCatching {apiDraft=read()}}
        val more=ui.button(card,getString(R.string.local_more_actions)) {}
        val menu=android.widget.PopupMenu(this,more)
        more.setOnClickListener {menu.show()}
        val actions=mutableMapOf<Int,()->Unit>()
        fun apiAction(title:Int,action:()->Unit) {
            menu.menu.add(0,title,actions.size,title)
            actions[title]=action
        }
        menu.setOnMenuItemClickListener {item->actions[item.itemId]?.invoke();true}
        apiAction(R.string.oauth_title) {
            try {
                saveEnvironment()
                startActivityForResult(Intent(this,LocalOAuthActivity::class.java)
                    .putExtra("environment_name",environmentName),712)
            } catch(e:Exception) {error(e)}
        }
        apiAction(R.string.ws_title) {
            try {
                saveEnvironment()
                startActivity(Intent(this,LocalWebSocketActivity::class.java)
                    .putExtra("environment_name",environmentName))
            } catch(e:Exception) {error(e)}
        }
        apiAction(R.string.local_load) {
            try {presets.get(selected)?.let {loadRequest(it)}} catch(e:Exception) {error(e)}
        }
        apiAction(R.string.local_run_collection) {
            val all=presets.read()
            android.app.AlertDialog.Builder(this)
                .setMessage(getString(R.string.local_run_collection_confirm,all.length()))
                .setNegativeButton(android.R.string.cancel,null)
                .setPositiveButton(R.string.local_run_collection){_,_->
                    val variables=try {readEnvironment()} catch(e:Exception) {
                        error(e);return@setPositiveButton
                    }
                    val responseEnvironment=environmentName
                    output.text=getString(R.string.local_running)
                    background.execute {
                        val results=StringBuilder()
                        var passed=0
                        for(i in 0 until all.length()) {
                            val request=all.getJSONObject(i)
                            try {
                                val response=LocalApiClient.execute(request,variables,this@LocalToolsActivity)
                                val checks=LocalApiAssertions.evaluate(request,response,variables)
                                if(checks.getBoolean("passed")) passed++
                                results.append(request.optString("name")).append(": HTTP ")
                                    .append(response.getInt("status")).append(" ")
                                    .append(if(checks.getBoolean("passed")) "PASS" else "FAIL")
                                    .append('\n')
                            } catch(e:Exception) {
                                results.append(request.optString("name")).append(": ERROR ")
                                    .append(e.javaClass.simpleName).append('\n')
                            }
                        }
                        environment.put(JSONObject().put("name",responseEnvironment).put("variables",variables))
                        val text="Collection: $passed/${all.length()} PASS\n"+results.toString()
                        runOnUiThread {if(!isDestroyed) output.text=text}
                    }
                }.show()
        }
        apiAction(R.string.local_history) {
            val history=LocalToolStore(this,"history").read()
            val text=(0 until history.length()).reversed().take(30).joinToString("\n") {
                val item=history.getJSONObject(it)
                "${item.optString("request")}: HTTP ${item.optInt("status")} · ${item.optInt("durationMs")}ms"
            }
            output.text=text.ifBlank {getString(R.string.local_history_empty)}
        }
        apiAction(R.string.local_export) {exportItems("api",presets)}
        apiAction(R.string.local_export_postman) {
            android.app.AlertDialog.Builder(this).setMessage(R.string.local_clipboard_warning)
                .setNegativeButton(android.R.string.cancel,null)
                .setPositiveButton(R.string.local_export_postman){_,_->
                    val value=PostmanCollectionCompat.export(presets.read()).toString(2)
                    clipboard().setPrimaryClip(ClipData.newPlainText("postman",value))
                    notice(getString(R.string.local_copied))
                }.show()
        }
        apiAction(R.string.local_import) {importItems("api",presets) {showApi()}}
        apiAction(R.string.local_delete) {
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
        selectedPage = "scripts"
        captureDraft?.invoke()
        captureDraft=null
        highlight(false)
        animateDestination()
        val scripts=LocalToolStore(this,"scripts")
        val record=ui.card(content,getString(R.string.quick_record))
        ui.button(record,getString(if(LocalActionRecorder.isRecording()) R.string.local_record_running else R.string.local_record_start),true) {
            startActivity(Intent(this,RecorderActivity::class.java))
        }
        ui.item(record,R.drawable.ic_monitor,getString(R.string.rec_videos)) {
            startActivity(Intent(this,RecordingLibraryActivity::class.java))
        }
        val library=ui.card(content,getString(R.string.script_store))
        val state=ui.card(content,getString(R.string.local_status))
        runStatus=ui.label(when(AutomationGate.current()) {
            "local" -> getString(if(LocalActionRecorder.isRecording()) R.string.local_record_running else R.string.local_script_running)
            "recorder" -> getString(R.string.rec_remote)
            "admin" -> getString(R.string.local_automation_busy)
            else -> getString(R.string.local_idle)
        },13f,true,ui.accent)
        state.addView(runStatus)
        ui.button(state,getString(R.string.local_script_stop)) {
            startForegroundService(Intent(this,AgentService::class.java).setAction(AgentService.ACTION_LOCAL_STOP))
        }
        val card=ui.card(content,getString(R.string.local_script_title))
        val advanced=ui.column()
        val editor=multiline(advanced,R.string.local_script_json,10)
        val empty=JSONObject().put("name",getString(R.string.script_new)).put("repeat",1).put("steps",JSONArray())
        val pending=RecordingSession.draft
        val opened=pending!=null && (scriptDraft==null || scriptDraft==empty.toString(2))
        if(opened) {
            scriptDraft=pending.toString(2)
            RecordingSession.takeDraft(pending)
            scroll.post {scroll.smoothScrollTo(0,card.top)}
        }
        editor.setText(scriptDraft ?: empty.toString(2))
        captureDraft={ scriptDraft=editor.text.toString() }
        StepEditor(ui,card,editor)
        fun load(value:JSONObject) {
            fun applyDraft() {
                RecordingSession.takeDraft(value)
                editor.setText(value.toString(2))
                captureDraft?.invoke()
                scroll.post { scroll.smoothScrollTo(0,card.top) }
            }
            if(editor.text.toString()!=empty.toString(2) && editor.text.toString()!=value.toString(2))
                android.app.AlertDialog.Builder(this).setMessage(R.string.script_replace)
                    .setNegativeButton(android.R.string.cancel,null)
                    .setPositiveButton(android.R.string.ok) {_,_->applyDraft()}.show()
            else applyDraft()
        }
        RecordingSession.draft?.let {draft->
            ui.item(record,R.drawable.ic_record,getString(R.string.rec_draft)) { load(draft) }
        }
        val names=runCatching { scripts.names() }.getOrElse {error(it); emptyList()}
        names.asReversed().forEach {name->
            ui.item(library,R.drawable.ic_steps,name) {scripts.get(name)?.let {load(it)}}
        }
        ui.button(library,getString(R.string.script_new)) { load(empty) }
        intent.getStringExtra("scriptName")?.let {name->
            intent.removeExtra("scriptName")
            scripts.get(name)?.let {load(it)}
        }
        fun save(run:Boolean) {
            try {
                val script=LocalAutomation.validate(JSONObject(editor.text.toString()))
                val name=script.getString("name")
                fun saveNow() {
                    try {
                        scripts.put(script)
                        if(run) startForegroundService(Intent(this,AgentService::class.java)
                            .setAction(AgentService.ACTION_LOCAL_RUN).putExtra(AgentService.EXTRA_LOCAL_NAME,name))
                        else notice(getString(R.string.local_saved))
                        if(name !in names) showScripts()
                    } catch(e:Exception) {error(e)}
                }
                val previous=scripts.get(name)
                if(previous!=null && previous.toString()!=script.toString())
                    android.app.AlertDialog.Builder(this).setMessage(getString(R.string.script_overwrite,name))
                        .setNegativeButton(android.R.string.cancel,null)
                        .setPositiveButton(android.R.string.ok) {_,_->saveNow()}.show()
                else saveNow()
            } catch(e:Exception) {error(e)}
        }
        ui.button(card,getString(R.string.local_save)) {save(false)}
        ui.button(card,getString(R.string.local_script_start),true) {save(true)}
        ui.button(card,getString(R.string.advanced_json)) {
            advanced.visibility=if(advanced.visibility==android.view.View.GONE) android.view.View.VISIBLE else android.view.View.GONE
        }
        advanced.visibility=android.view.View.GONE
        card.addView(advanced)
        // Visual step builder: every action is editable as JSON before execution.
        val visual=ui.card(content,getString(R.string.local_builder_title))
        val operations=listOf("tap","swipe","wait","tapText","waitText","text",
            "back","home","recent","ocrContains","launchApp","apiRequest")
        var operation=operations.first()
        ui.select(visual,operations) {operation=operations[it]}
        val first=ui.field(visual,getString(R.string.local_builder_value),getString(R.string.rec_hint),
            InputType.TYPE_CLASS_TEXT)
        val second=ui.field(visual,getString(R.string.local_builder_extra),"",InputType.TYPE_CLASS_TEXT)
        ui.button(visual,getString(R.string.local_builder_add),true) {
            try {
                val step=when(operation) {
                    "tap" -> {
                        val coords=first.text.toString().split(",").map {it.trim().toInt()}
                        require(coords.size==2)
                        JSONObject().put("type","tap").put("x",coords[0]).put("y",coords[1])
                    }
                    "swipe" -> {
                        val values=first.text.toString().split(",").map {it.trim().toInt()}
                        require(values.size==4)
                        JSONObject().put("type","swipe").put("x1",values[0]).put("y1",values[1])
                            .put("x2",values[2]).put("y2",values[3])
                            .put("durationMs",second.text.toString().toIntOrNull() ?: 350)
                    }
                    "wait" -> JSONObject().put("type","wait")
                        .put("ms",first.text.toString().toInt())
                    "tapText","waitText" -> JSONObject().put("type",operation)
                        .put("value",first.text.toString()).put("match","contains")
                        .apply {if(operation=="waitText")
                            put("timeoutMs",second.text.toString().toIntOrNull() ?: 10000)}
                    "text","ocrContains" -> JSONObject().put("type",operation)
                        .put("value",first.text.toString())
                    "launchApp" -> JSONObject().put("type",operation)
                        .put("packageName",first.text.toString())
                    "apiRequest" -> JSONObject().put("type",operation)
                        .put("requestName",first.text.toString())
                        .apply {second.text.toString().toIntOrNull()?.let {put("expectedStatus",it)}}
                    else -> JSONObject().put("type",operation)
                }
                val script=JSONObject(editor.text.toString())
                script.getJSONArray("steps").put(step)
                LocalAutomation.validate(script)
                editor.setText(script.toString(2))
            } catch(e:Exception) {error(e)}
        }
        ui.button(visual,getString(R.string.local_builder_undo)) {
            try {
                val script=JSONObject(editor.text.toString())
                val steps=script.getJSONArray("steps")
                if(steps.length()>0) {steps.remove(steps.length()-1);editor.setText(script.toString(2))}
            } catch(e:Exception) {error(e)}
        }
        val manage=ui.card(content,getString(R.string.script_store))
        var selected=""
        ui.select(manage,listOf(getString(R.string.local_choose))+names) {pos->
            selected=if(pos>0) names[pos-1] else ""
        }
        ui.button(manage,getString(R.string.local_export)) {exportItems("scripts",scripts)}
        ui.button(manage,getString(R.string.local_import)) {importItems("scripts",scripts) {showScripts()}}
        ui.button(manage,getString(R.string.local_delete)) {
            if(selected.isNotEmpty()) {
                android.app.AlertDialog.Builder(this)
                    .setMessage(getString(R.string.local_confirm_delete,selected))
                    .setNegativeButton(android.R.string.cancel,null)
                    .setPositiveButton(android.R.string.ok) {_,_->scripts.delete(selected);showScripts()}
                    .show()
            }
        }
    }
}
