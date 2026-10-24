package com.ismd5.agent

import android.content.Context
import android.net.Uri
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.Credentials
import okhttp3.FormBody
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.json.JSONTokener
import java.net.URI
import java.util.concurrent.TimeUnit

/** Postman-inspired local HTTP client. No network interception or insecure TLS bypass. */
object LocalApiClient {
    private const val RESPONSE_LIMIT=524288L
    private const val REQUEST_LIMIT=131072
    private const val FILE_LIMIT=10*1024*1024
    private val methods=setOf("GET","HEAD","OPTIONS","POST","PUT","PATCH","DELETE")
    private val jar=object:CookieJar {
        private val cookies=mutableMapOf<String,List<Cookie>>()
        @Synchronized override fun saveFromResponse(url:okhttp3.HttpUrl, cookies:List<Cookie>) {
            this.cookies[url.host]=cookies.filter {it.expiresAt>System.currentTimeMillis()}
        }
        @Synchronized override fun loadForRequest(url:okhttp3.HttpUrl):List<Cookie> =
            cookies[url.host].orEmpty().filter {it.matches(url) && it.expiresAt>System.currentTimeMillis()}
    }
    private val engine=OkHttpClient.Builder().cookieJar(jar).retryOnConnectionFailure(false)
        .connectTimeout(10,TimeUnit.SECONDS).readTimeout(30,TimeUnit.SECONDS)
        .callTimeout(45,TimeUnit.SECONDS).followRedirects(false).build()
    fun substitute(value:String,variables:JSONObject):String {
        val pattern=Regex("\\{\\{([A-Za-z_][A-Za-z0-9_]{0,49})\\}\\}")
        return pattern.replace(value) {match->
            val key=match.groupValues[1]
            if(!variables.has(key)) throw IllegalArgumentException("Missing environment variable: $key")
            variables.getString(key)
        }
    }
    fun validateJson(text:String) {
        val parser=JSONTokener(text)
        val parsed=parser.nextValue()
        require((parsed is JSONObject || parsed is org.json.JSONArray) && parser.nextClean()=='\u0000') {
            "Expected a JSON object or array"
        }
    }
    private fun fields(raw:JSONObject,key:String,max:Int=60):JSONObject =
        (raw.optJSONObject(key) ?: JSONObject()).also {require(it.length()<=max) {"Too many $key"}}
    fun validate(request:JSONObject):JSONObject {
        val method=request.optString("method","GET").uppercase()
        require(method in methods) {"Unsupported method"}
        require(request.getString("url").length in 8..4096) {"Invalid URL"}
        require(request.optString("body","").toByteArray().size<=REQUEST_LIMIT) {"Body too large"}
        val mode=request.optString("bodyMode","raw")
        require(mode in setOf("raw","json","form","multipart","graphql")) {"Invalid body mode"}
        if(method in setOf("GET","HEAD","OPTIONS"))
            require(request.optString("body","").isEmpty() && mode=="raw") {"Method does not accept body"}
        for(key in listOf("headers","query","formFields","multipartFields")) {
            val obj=fields(request,key,if(key=="headers") 40 else 60)
            for(name in obj.keys()) {
                require(name.length in 1..100 && obj.optString(name).length<=8192) {"Invalid $key"}
                if(key=="headers") {
                    require(name.matches(Regex("[!#\\$%&'*+.^_`|~0-9A-Za-z-]+")))
                    require(obj.getString(name).all {it.code in 32..126 || it=='\t'}) {"Invalid header"}
                }
            }
        }
        require(request.optString("auth","none") in setOf("none","bearer","oauth2","basic","apikey"))
        require(request.optString("credential","").length<=8192)
        require(request.optString("apiKeyName","X-API-Key").length in 1..100)
        require(request.optString("fileUri","").length<=1500)
        require(request.optString("fileField","file").length in 1..80)
        return request
    }
    fun execute(raw:JSONObject,variables:JSONObject=JSONObject(),context:Context?=null):JSONObject {
        validate(raw)
        val method=raw.optString("method","GET").uppercase()
        val substituted=substitute(raw.getString("url"),variables)
        val uri=URI(substituted)
        require(uri.scheme?.lowercase() in setOf("http","https") && uri.host!=null &&
            uri.userInfo==null && uri.fragment==null && substituted.length<=4096) {"Invalid HTTP URL"}
        var url=substituted.toHttpUrl().newBuilder()
        for(key in fields(raw,"query").keys())
            url.addQueryParameter(substitute(key,variables),
                substitute(fields(raw,"query").getString(key),variables))
        val auth=raw.optString("auth","none")
        val credential=substitute(raw.optString("credential",""),variables)
        if(auth=="apikey" && raw.optString("apiKeyLocation","header")=="query")
            url.addQueryParameter(raw.optString("apiKeyName","api_key"),credential)
        val builder=Request.Builder().url(url.build())
        val headers=fields(raw,"headers",40)
        for(name in headers.keys()) {
            val v=substitute(headers.getString(name),variables)
            require(v.length<=8192 && v.all {it.code in 32..126 || it=='\t'}) {"Invalid header"}
            builder.header(name,v)
        }
        when(auth) {
            "bearer","oauth2" -> builder.header("Authorization","Bearer $credential")
            "basic" -> builder.header("Authorization",Credentials.basic(
                credential.substringBefore(':'),credential.substringAfter(':',"")))
            "apikey" -> if(raw.optString("apiKeyLocation","header")!="query")
                builder.header(raw.optString("apiKeyName","X-API-Key"),credential)
        }
        val mode=raw.optString("bodyMode","raw")
        val text=substitute(raw.optString("body",""),variables)
        require(text.toByteArray().size<=REQUEST_LIMIT) {"Body too large"}
        val requestBody:RequestBody?=when(method) {
            "GET","HEAD","OPTIONS" -> null
            else -> when(mode) {
                "form" -> FormBody.Builder().apply {
                    val form=fields(raw,"formFields")
                    for(key in form.keys()) add(substitute(key,variables),substitute(form.getString(key),variables))
                }.build()
                "multipart" -> MultipartBody.Builder().setType(MultipartBody.FORM).apply {
                    val form=fields(raw,"multipartFields")
                    for(key in form.keys()) addFormDataPart(key,substitute(form.getString(key),variables))
                    val selected=raw.optString("fileUri","")
                    if(selected.isNotBlank()) {
                        val resolver=context?.contentResolver ?: error("File permission unavailable")
                        val file=Uri.parse(selected)
                        require(file.scheme=="content") {"Only Android document files are supported"}
                        val bytes=resolver.openInputStream(file)?.use {stream->
                            val buffer=ByteArray(FILE_LIMIT+1)
                            var total=0
                            while(total<buffer.size) {
                                val amount=stream.read(buffer,total,buffer.size-total)
                                if(amount<0) break
                                total+=amount
                            }
                            require(total<=FILE_LIMIT) {"File too large"}
                            buffer.copyOf(total)
                        } ?: error("Selected file unavailable")
                        val mime=raw.optString("fileMime","application/octet-stream")
                            .toMediaType()
                        addFormDataPart(raw.optString("fileField","file"),
                            raw.optString("fileName","attachment"),bytes.toRequestBody(mime))
                    }
                }.build()
                "graphql" -> JSONObject().put("query",text)
                    .put("variables",raw.optJSONObject("graphqlVariables") ?: JSONObject())
                    .toString().toRequestBody("application/json; charset=utf-8".toMediaType())
                "json" -> {
                    validateJson(text)
                    text.toRequestBody("application/json; charset=utf-8".toMediaType())
                }
                else -> text.toRequestBody(
                    raw.optString("contentType","application/json; charset=utf-8").toMediaType())
            }
        }
        builder.method(method,requestBody)
        val redirects=raw.optBoolean("followRedirects",false)
        val start=System.nanoTime()
        engine.newBuilder().followRedirects(redirects).followSslRedirects(redirects).build()
            .newCall(builder.build()).execute().use {response ->
                val source=response.body?.source()
                source?.request(RESPONSE_LIMIT+1)
                val buffer=source?.buffer
                val bytes=buffer?.readByteArray(minOf(buffer.size,RESPONSE_LIMIT+1)) ?: ByteArray(0)
                val truncated=bytes.size>RESPONSE_LIMIT
                val mime=response.body?.contentType()
                val charset=mime?.charset(Charsets.UTF_8) ?: Charsets.UTF_8
                val headersResult=JSONObject()
                for((key,values) in response.headers.toMultimap())
                    if(!key.equals("set-cookie",true) && !key.equals("authorization",true))
                        headersResult.put(key,values.joinToString("; ").take(2000))
                return JSONObject().put("status",response.code)
                    .put("durationMs",(System.nanoTime()-start)/1_000_000)
                    .put("sizeBytes",minOf(bytes.size.toLong(),RESPONSE_LIMIT))
                    .put("headers",headersResult)
                    .put("body",String(bytes.take(RESPONSE_LIMIT.toInt()).toByteArray(),charset))
                    .put("truncated",truncated)
            }
    }
}
