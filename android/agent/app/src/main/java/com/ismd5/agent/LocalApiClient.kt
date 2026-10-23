package com.ismd5.agent

import okhttp3.Credentials
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.URI
import java.util.concurrent.TimeUnit

/** Postman-style on-device HTTP client; each request is explicitly user initiated. */
object LocalApiClient {
    private const val RESPONSE_LIMIT=524288L
    private const val REQUEST_LIMIT=131072
    private val methods=setOf("GET","HEAD","OPTIONS","POST","PUT","PATCH","DELETE")
    private val engine = OkHttpClient.Builder()
        .connectTimeout(10,TimeUnit.SECONDS)
        .readTimeout(30,TimeUnit.SECONDS)
        .callTimeout(45,TimeUnit.SECONDS)
        .followRedirects(false)
        .build()

    fun substitute(value:String, variables:JSONObject):String {
        val pattern=Regex("\\{\\{([A-Za-z_][A-Za-z0-9_]{0,49})}}")
        return pattern.replace(value) {match ->
            val key=match.groupValues[1]
            if(!variables.has(key)) throw IllegalArgumentException("Missing environment variable: $key")
            variables.getString(key)
        }
    }
    fun validate(request:JSONObject):JSONObject {
        val method=request.optString("method","GET").uppercase()
        require(method in methods) {"Unsupported method"}
        val raw=request.getString("url")
        require(raw.length in 8..4096) {"Invalid URL"}
        val body=request.optString("body","")
        require(body.toByteArray().size<=REQUEST_LIMIT) {"Body too large"}
        val headers=request.optJSONObject("headers") ?: JSONObject()
        require(headers.length()<=40) {"Too many headers"}
        for(key in headers.keys()) {
            require(key.length in 1..100 && key.matches(Regex("[!#\\$%&'*+.^_`|~0-9A-Za-z-]+"))) {"Invalid header"}
            val v=headers.getString(key)
            require(v.length<=8192 && v.all { it.code in 32..126 || it=='\t' }) {"Invalid header value"}
        }
        val auth=request.optString("auth","none")
        require(auth in setOf("none","bearer","basic")) {"Unsupported authentication"}
        require(request.optString("credential","").length<=8192)
        return request
    }
    fun execute(raw: JSONObject, variables:JSONObject = JSONObject()): JSONObject {
        validate(raw)
        val method=raw.optString("method","GET").uppercase()
        val target=substitute(raw.getString("url"),variables)
        val uri=URI(target)
        require(uri.scheme?.lowercase() in setOf("http","https") && uri.host!=null &&
            uri.userInfo==null && uri.fragment==null && target.length<=4096) {"Invalid HTTP URL"}
        val body=substitute(raw.optString("body",""),variables)
        require(body.toByteArray().size<=REQUEST_LIMIT) {"Body too large"}
        val builder=Request.Builder().url(target)
        val headers=raw.optJSONObject("headers") ?: JSONObject()
        for(key in headers.keys()) {
            val value=substitute(headers.getString(key),variables)
            require(value.length<=8192 && '\r' !in value && '\n' !in value) {"Invalid header"}
            builder.header(key,value)
        }
        val credential=substitute(raw.optString("credential",""),variables)
        when(raw.optString("auth","none")) {
            "bearer" -> builder.header("Authorization","Bearer $credential")
            "basic" -> builder.header("Authorization",Credentials.basic(
                credential.substringBefore(':'),credential.substringAfter(':',"")))
        }
        val contentType=raw.optString("contentType","application/json; charset=utf-8")
        val requestBody=when(method) {
            "GET","HEAD","OPTIONS" -> {require(body.isEmpty()) {"Method does not accept body"};null}
            else -> body.toRequestBody(contentType.toMediaType())
        }
        builder.method(method,requestBody)
        val start=System.nanoTime()
        engine.newCall(builder.build()).execute().use { response ->
            val source=response.body?.source()
            source?.request(RESPONSE_LIMIT+1)
            val buffer=source?.buffer
            val bytes=buffer?.readByteArray(minOf(buffer.size,RESPONSE_LIMIT+1)) ?: ByteArray(0)
            val truncated=bytes.size>RESPONSE_LIMIT
            val display=bytes.take(RESPONSE_LIMIT.toInt()).toByteArray()
            val type=response.body?.contentType()
            val charset=type?.charset(Charsets.UTF_8) ?: Charsets.UTF_8
            val head=JSONObject()
            for((name,value) in response.headers.toMultimap())
                if(!name.equals("set-cookie",true) && !name.equals("authorization",true))
                    head.put(name,value.joinToString("; ").take(2000))
            return JSONObject()
                .put("status",response.code)
                .put("durationMs",(System.nanoTime()-start)/1_000_000)
                .put("headers",head)
                .put("body",String(display,charset))
                .put("truncated",truncated)
        }
    }
}
