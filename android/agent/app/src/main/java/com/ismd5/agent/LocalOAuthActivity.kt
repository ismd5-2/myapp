package com.ismd5.agent

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.util.concurrent.Executors

/** Explicit token grants and a foreground external-browser PKCE flow. */
class LocalOAuthActivity:Activity() {
    private val worker=Executors.newSingleThreadExecutor()
    private var pending:LocalOAuthTokenClient?=null
    private var token:LocalOAuthTokenClient.Token?=null
    private lateinit var use:Button
    private lateinit var details:TextView
    private lateinit var status:TextView
    private var changing=false
    private var browserPending=false
    private val handler=android.os.Handler(android.os.Looper.getMainLooper())
    override fun attachBaseContext(base:Context) {super.attachBaseContext(AgentAppearance.wrap(base))}
    private fun invalidate() {
        if(changing) return
        token=null
        if(::use.isInitialized) use.isEnabled=false
        if(::details.isInitialized) details.text=""
        if(::status.isInitialized && pending==null && !browserPending) status.setText(R.string.oauth_idle)
    }
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState)
        val ui=AgentUi(this)
        val root=ui.column().apply {
            background=MorpheStyle.backdrop(ui.color(R.color.agent_background),ui.accent)
            setPadding(ui.dp(16),ui.dp(16),ui.dp(16),ui.dp(10))
        }
        ui.button(root,getString(R.string.ws_back)){finish()}
        status=ui.label(getString(R.string.oauth_idle),13f,true,ui.accent)
        root.addView(status)
        val tabs=LocalApiTabs(ui,root,listOf(R.string.oauth_request,R.string.oauth_token,R.string.oauth_profiles))
        tabs.tabs.layoutParams=LinearLayout.LayoutParams(-1,0,1f)
        fun panel(index:Int):LinearLayout {
            val scroll=ScrollView(this).apply {isFillViewport=true}
            val content=ui.column();scroll.addView(content)
            tabs.panels[index].addView(scroll,LinearLayout.LayoutParams(-1,-1))
            return content
        }
        val configPanel=ui.card(panel(0),getString(R.string.oauth_title))
        val tokenPanel=ui.card(panel(1),getString(R.string.oauth_token))
        val profilePanel=ui.card(panel(2),getString(R.string.oauth_profiles),getString(R.string.oauth_storage))
        val profiles=LocalToolStore(this,"oauth2")
        val environment=LocalToolStore(this,"environment")
        val environmentName=intent?.getStringExtra("environment_name") ?: "default"
        tokenPanel.addView(ui.label(getString(R.string.ws_environment,environmentName),13f,tint=ui.muted))
        val name=ui.field(profilePanel,getString(R.string.local_name),"",InputType.TYPE_CLASS_TEXT)
            .apply {setText("OAuth2")}
        val endpoint=ui.field(configPanel,getString(R.string.oauth_endpoint),"https://example.com/oauth/token",
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        val grants=listOf("client_credentials","refresh_token","authorization_code")
        var grant=grants[0]
        var updateFields:()->Unit={}
        val grantSelect=ui.select(configPanel,listOf(getString(R.string.oauth_client_credentials),getString(R.string.oauth_refresh_token),getString(R.string.oauth_authorization_code))){
            if(grant!=grants[it]) {grant=grants[it];invalidate();updateFields()}
        }
        val auths=listOf("basic","post","none")
        var auth=auths[0]
        val authSelect=ui.select(configPanel,listOf(getString(R.string.oauth_basic),
            getString(R.string.oauth_post),getString(R.string.oauth_public))) {
            if(auth!=auths[it]) {auth=auths[it];invalidate();updateFields()}
        }
        val id=ui.field(configPanel,getString(R.string.oauth_client_id),"",InputType.TYPE_CLASS_TEXT)
        val secretPanel=ui.column().also {configPanel.addView(it)}
        val secret=ui.field(secretPanel,getString(R.string.oauth_client_secret),"",
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        val refreshPanel=ui.column().also {configPanel.addView(it)}
        val refresh=ui.field(refreshPanel,getString(R.string.oauth_refresh_token),"",
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        val scope=ui.field(configPanel,getString(R.string.oauth_scope),"",InputType.TYPE_CLASS_TEXT)
        val authorizationPanel=ui.column().also {configPanel.addView(it)}
        val authorization=ui.field(authorizationPanel,getString(R.string.oauth_authorization_endpoint),
            "https://example.com/oauth/authorize",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        authorizationPanel.addView(ui.label(getString(R.string.oauth_browser_help,LocalOAuthBrowser.REDIRECT),13f,tint=ui.muted))
        updateFields={
            authorizationPanel.visibility=if(grant=="authorization_code") View.VISIBLE else View.GONE
            refreshPanel.visibility=if(grant=="refresh_token") View.VISIBLE else View.GONE
            secretPanel.visibility=if(auth!="none") View.VISIBLE else View.GONE
        }
        updateFields()
        val variable=ui.field(tokenPanel,getString(R.string.oauth_variable),"",InputType.TYPE_CLASS_TEXT)
            .apply {setText("access_token")}
        details=ui.label("",13f,tint=ui.muted)
        tokenPanel.addView(details)
        fun variables()=environment.get(environmentName)?.optJSONObject("variables") ?: JSONObject()
        fun read():JSONObject {
            val title=name.text.toString().trim()
            require(title.length in 1..80)
            return JSONObject().put("name",title).put("endpoint",endpoint.text.toString().trim())
                .put("grant",grant).put("clientAuth",auth).put("clientId",id.text.toString())
                .put("clientSecret",secret.text.toString()).put("refreshToken",refresh.text.toString())
                .put("scope",scope.text.toString()).put("variable",variable.text.toString().trim())
                .put("authorizationEndpoint",authorization.text.toString().trim())
        }
        fun notice(resource:Int)=Toast.makeText(this,resource,Toast.LENGTH_LONG).show()
        fun showToken(value:LocalOAuthTokenClient.Token?) {
            token=value
            if(value!=null) status.setText(if(value.expired()) R.string.oauth_expired else R.string.oauth_ready)
            use.isEnabled=value!=null && !value.expired()
            details.text=if(value==null) "" else {
                val expiry=value.expiresAt?.let {
                    java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.SHORT,
                        java.text.DateFormat.MEDIUM,resources.configuration.locales[0]).format(java.util.Date(it))
                } ?: getString(R.string.oauth_expiry_unknown)
                getString(R.string.oauth_metadata,expiry,value.scope ?: "—")
            }
        }
        fun validToken(entry:JSONObject):LocalOAuthTokenClient.Token? {
            val saved=entry.optJSONObject("token") ?: return null
            return runCatching {LocalOAuthTokenClient.restore(saved)}.getOrNull()?.takeIf {
                it.binding==LocalOAuthTokenClient.binding(entry,variables())
            }
        }
        use=ui.button(tokenPanel,getString(R.string.oauth_use),true) {
            val value=token
            if(value==null || value.expired()) {notice(R.string.oauth_expired);return@button}
            val key=variable.text.toString().trim()
            if(!key.matches(Regex("[A-Za-z_][A-Za-z0-9_]{0,49}"))) {
                notice(R.string.oauth_invalid);return@button
            }
            try {
                if(value.binding!=LocalOAuthTokenClient.binding(read(),variables())) {
                    invalidate();notice(R.string.oauth_invalid);return@button
                }
                android.app.AlertDialog.Builder(this)
                    .setMessage(getString(R.string.oauth_apply_confirm,key,environmentName))
                    .setNegativeButton(android.R.string.cancel,null)
                    .setPositiveButton(R.string.oauth_use){_,_->
                        try {
                            check(!value.expired())
                            check(value.binding==LocalOAuthTokenClient.binding(read(),variables()))
                            val current=environment.get(environmentName)
                                ?: JSONObject().put("name",environmentName)
                            val values=current.optJSONObject("variables") ?: JSONObject()
                            values.put(key,value.accessToken)
                            require(values.length()<=60 && values.toString().length<=10000)
                            environment.put(current.put("variables",values))
                            setResult(RESULT_OK,Intent().putExtra("environment_name",environmentName)
                                .putExtra("token_variable",key))
                            finish()
                        } catch(e:Exception) {notice(R.string.oauth_invalid)}
                    }.show()
            } catch(e:Exception) {notice(R.string.oauth_invalid)}
        }.apply {isEnabled=false}
        val saved=profiles.names().toMutableList()
        val options=(listOf(getString(R.string.local_choose))+saved).toMutableList()
        var selected=""
        val selectedProfile=ui.select(profilePanel,options) {index->selected=if(index>0) saved[index-1] else ""}
        fun save(entry:JSONObject) {
            profiles.put(entry)
            val title=entry.getString("name")
            if(title !in saved) {
                saved.add(title);options.add(title)
                (selectedProfile.adapter as android.widget.ArrayAdapter<*>).notifyDataSetChanged()
            }
            selected=title;selectedProfile.setSelection(saved.indexOf(title)+1)
        }
        val more=ui.button(profilePanel,getString(R.string.local_more_actions)) {}
        val menu=android.widget.PopupMenu(this,more)
        more.setOnClickListener {if(pending==null && !browserPending) menu.show()}
        for(title in listOf(R.string.local_save,R.string.local_load,R.string.local_delete))
            menu.menu.add(0,title,menu.menu.size(),title)
        menu.setOnMenuItemClickListener {item->
            try {
                if(pending==null && !browserPending) when(item.itemId) {
                    R.string.local_save -> {
                        val entry=read()
                        LocalOAuthTokenClient.binding(entry,variables())
                        token?.takeIf {it.binding==LocalOAuthTokenClient.binding(entry,variables())}
                            ?.let {entry.put("token",it.json())}
                        save(entry);notice(R.string.local_saved)
                    }
                    R.string.local_load -> profiles.get(selected)?.let {entry->
                        changing=true
                        try {
                            name.setText(entry.getString("name"));endpoint.setText(entry.getString("endpoint"))
                            id.setText(entry.optString("clientId"));secret.setText(entry.optString("clientSecret"))
                            authorization.setText(entry.optString("authorizationEndpoint"))
                            refresh.setText(entry.optString("refreshToken"));scope.setText(entry.optString("scope"))
                            variable.setText(entry.optString("variable","access_token"))
                            grant=entry.optString("grant","client_credentials")
                            auth=entry.optString("clientAuth","basic")
                            grantSelect.setSelection(grants.indexOf(grant).coerceAtLeast(0))
                            authSelect.setSelection(auths.indexOf(auth).coerceAtLeast(0));updateFields()
                        } finally {changing=false}
                        showToken(validToken(entry))
                    }
                    R.string.local_delete -> if(selected.isNotBlank())
                        android.app.AlertDialog.Builder(this)
                            .setMessage(getString(R.string.local_confirm_delete,selected))
                            .setNegativeButton(android.R.string.cancel,null)
                            .setPositiveButton(android.R.string.ok){_,_->
                                try {
                                    profiles.delete(selected)
                                    val index=saved.indexOf(selected)
                                    if(index>=0) {saved.removeAt(index);options.removeAt(index+1)}
                                    selected="";selectedProfile.setSelection(0)
                                    (selectedProfile.adapter as android.widget.ArrayAdapter<*>).notifyDataSetChanged()
                                    invalidate()
                                } catch(e:Exception) {notice(R.string.oauth_storage_failed)}
                            }.show()
                }
            } catch(e:Exception) {notice(R.string.oauth_invalid)}
            true
        }
        val get=ui.button(root,getString(R.string.oauth_get),true) {}
        val cancel=ui.button(root,getString(R.string.oauth_cancel)) {}.apply {visibility=View.GONE}
        val inputs=listOf(name,endpoint,authorization,id,secret,refresh,scope,variable,grantSelect,authSelect,selectedProfile,more)
        fun busy(active:Boolean) {
            get.isEnabled=!active;cancel.visibility=if(active) View.VISIBLE else View.GONE
            inputs.forEach {it.isEnabled=!active}
        }
        fun failed(error:Throwable) {
            val failure=error as? LocalOAuthTokenClient.Failure
            status.text=if(failure==null) getString(R.string.oauth_invalid)
                else getString(R.string.oauth_failed,failure.reason,failure.status?.toString() ?: "—")
        }
        fun exchange(entry:JSONObject,vars:JSONObject,proof:LocalOAuthBrowser.Exchange?=null) {
            val client=LocalOAuthTokenClient()
            pending=client;busy(true);status.setText(R.string.oauth_running)
            worker.execute {
                val result=runCatching {client.fetch(entry,vars,proof)}
                runOnUiThread {
                    if(isDestroyed || pending!==client) return@runOnUiThread
                    pending=null;busy(false)
                    result.onSuccess {value->
                        changing=true
                        try {value.refreshToken?.let {refresh.setText(it);entry.put("refreshToken",it)}}
                        finally {changing=false}
                        showToken(value);tabs.tabs.currentTab=1
                        try {save(entry.put("token",value.json()))}
                        catch(e:Exception) {status.setText(R.string.oauth_storage_failed)}
                    }.onFailure {failed(it)}
                }
            }
        }
        get.setOnClickListener {
            if(pending==null && !browserPending) try {
                val entry=read()
                val vars=variables()
                LocalOAuthTokenClient.binding(entry,vars)
                validToken(profiles.get(entry.getString("name")) ?: JSONObject())?.let {
                    if(it.binding==LocalOAuthTokenClient.binding(entry,vars)) entry.put("token",it.json())
                }
                save(entry)
                showToken(null)
                if(grant=="authorization_code") {
                    val session=LocalOAuthBrowser.create(entry,vars)
                    LocalOAuthBrowser.begin(this,session) {result->
                        browserPending=false;handler.removeCallbacksAndMessages(null)
                        if(!isDestroyed) {
                            busy(false)
                            result.onSuccess {exchange(entry,vars,it)}.onFailure {failed(it)}
                        }
                    }
                    browserPending=true;busy(true);status.setText(R.string.oauth_browser_waiting)
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW,android.net.Uri.parse(session.url.toString()))
                            .addCategory(Intent.CATEGORY_BROWSABLE))
                        handler.postDelayed({
                            if(browserPending) {
                                LocalOAuthBrowser.cancel(this);browserPending=false;busy(false)
                                status.setText(R.string.oauth_browser_expired)
                            }
                        },10*60*1000L)
                    } catch(e:Exception) {
                        LocalOAuthBrowser.cancel(this);browserPending=false;busy(false)
                        status.setText(R.string.oauth_browser_unavailable)
                    }
                } else exchange(entry,vars)
            } catch(e:Exception) {busy(false);notice(R.string.oauth_invalid)}
        }
        cancel.setOnClickListener {
            LocalOAuthBrowser.cancel(this);browserPending=false;handler.removeCallbacksAndMessages(null)
            pending?.cancel();pending=null;busy(false);status.setText(R.string.oauth_cancelled)
        }
        val watcher=object:android.text.TextWatcher {
            override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int) {}
            override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int) {invalidate()}
            override fun afterTextChanged(s:android.text.Editable?) {}
        }
        listOf(endpoint,authorization,id,secret,refresh,scope).forEach {it.addTextChangedListener(watcher)}
        setContentView(root)
        WindowCompat.setDecorFitsSystemWindows(window,false)
        WindowCompat.getInsetsController(window,root).isAppearanceLightStatusBars=!AgentAppearance.isDark(this)
        ViewCompat.setOnApplyWindowInsetsListener(root){view,insets->
            val bars=insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime=insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(ui.dp(16)+bars.left,ui.dp(16)+bars.top,
                ui.dp(16)+bars.right,ui.dp(10)+maxOf(bars.bottom,ime.bottom));insets
        }
    }
    override fun onDestroy() {
        LocalOAuthBrowser.cancel(this);browserPending=false;handler.removeCallbacksAndMessages(null)
        pending?.cancel();pending=null;worker.shutdownNow()
        super.onDestroy()
    }
}
