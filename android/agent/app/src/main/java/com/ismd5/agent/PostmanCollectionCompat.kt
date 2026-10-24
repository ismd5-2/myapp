package com.ismd5.agent

import org.json.JSONArray
import org.json.JSONObject

/** Safe import/export subset of Postman Collection v2.1, preserving method/url/body/auth. */
object PostmanCollectionCompat {
    private fun auth(item:JSONObject,result:JSONObject) {
        val source=item.optJSONObject("auth") ?: return
        when(source.optString("type")) {
            "bearer","basic","apikey" -> {
                val kind=source.getString("type")
                val params=source.optJSONArray(kind) ?: JSONArray()
                val args=mutableMapOf<String,String>()
                for(i in 0 until params.length()) {
                    val entry=params.optJSONObject(i) ?: continue
                    args[entry.optString("key")]=entry.optString("value")
                }
                when(kind) {
                    "bearer" -> result.put("auth","bearer")
                        .put("credential",args["token"].orEmpty())
                    "basic" -> result.put("auth","basic")
                        .put("credential",args["username"].orEmpty()+":"+args["password"].orEmpty())
                    else -> result.put("auth","apikey")
                        .put("apiKeyName",args["key"].orEmpty().ifBlank {"X-API-Key"})
                        .put("credential",args["value"].orEmpty())
                        .put("apiKeyLocation",if(args["in"]=="query") "query" else "header")
                }
            }
        }
    }
    fun import(source:JSONObject):JSONArray {
        val schema=source.getJSONObject("info").getString("schema")
        require(schema.contains("collection/v2.1.0")) {"Only Postman v2.1 collections"}
        val result=JSONArray()
        fun visit(items:JSONArray,prefix:String="") {
            for(i in 0 until items.length()) {
                require(result.length()<=50) {"Collection too large"}
                val item=items.getJSONObject(i)
                val name=(prefix+item.optString("name","Request")).take(80)
                val children=item.optJSONArray("item")
                if(children!=null) {visit(children,name.take(45)+"/");continue}
                val request=item.optJSONObject("request") ?: continue
                val url=request.opt("url")
                val raw=if(url is JSONObject) url.optString("raw") else url?.toString().orEmpty()
                val entry=JSONObject().put("name",name)
                    .put("url",raw)
                    .put("method",request.optString("method","GET"))
                    .put("headers",JSONObject())
                    .put("body","")
                val header=request.optJSONArray("header") ?: JSONArray()
                for(j in 0 until header.length()) {
                    val h=header.optJSONObject(j) ?: continue
                    if(!h.optBoolean("disabled",false)) entry.getJSONObject("headers")
                        .put(h.getString("key"),h.optString("value"))
                }
                val body=request.optJSONObject("body")
                when(body?.optString("mode")) {
                    "raw" -> entry.put("bodyMode",
                        if(body.optJSONObject("options")?.optJSONObject("raw")
                          ?.optString("language")=="json") "json" else "raw")
                        .put("body",body.optString("raw"))
                    "graphql" -> entry.put("bodyMode","graphql")
                        .put("body",body.optJSONObject("graphql")?.optString("query",""))
                    "urlencoded","formdata" -> {
                        val data=body.optJSONArray(body.optString("mode")) ?: JSONArray()
                        val fields=JSONObject()
                        for(j in 0 until data.length()) {
                            val x=data.optJSONObject(j) ?: continue
                            if(!x.optBoolean("disabled",false) && x.optString("type","text")=="text")
                                fields.put(x.getString("key"),x.optString("value"))
                        }
                        val isForm=body.optString("mode")=="urlencoded"
                        entry.put("bodyMode",if(isForm) "form" else "multipart")
                            .put(if(isForm) "formFields" else "multipartFields",fields)
                    }
                }
                auth(request,entry)
                LocalApiClient.validate(entry)
                result.put(entry)
            }
        }
        visit(source.getJSONArray("item"))
        return result
    }
    fun export(items:JSONArray):JSONObject {
        val list=JSONArray()
        for(i in 0 until items.length()) {
            val source=LocalApiClient.validate(items.getJSONObject(i))
            val request=JSONObject().put("method",source.optString("method","GET"))
                .put("url",source.getString("url"))
            val headers=JSONArray()
            val map=source.optJSONObject("headers") ?: JSONObject()
            for(k in map.keys()) headers.put(JSONObject().put("key",k).put("value",map.getString(k)))
            request.put("header",headers)
            val body=source.optString("body","")
            when(source.optString("bodyMode","raw")) {
                "form","multipart" -> {
                    val mode=source.optString("bodyMode")
                    val data=JSONArray()
                    val fields=source.optJSONObject(if(mode=="form") "formFields" else "multipartFields") ?: JSONObject()
                    for(k in fields.keys()) data.put(JSONObject().put("key",k).put("value",fields.getString(k)).put("type","text"))
                    request.put("body",JSONObject().put("mode",if(mode=="form") "urlencoded" else "formdata")
                        .put(if(mode=="form") "urlencoded" else "formdata",data))
                }
                "graphql" -> request.put("body",JSONObject().put("mode","graphql")
                    .put("graphql",JSONObject().put("query",body)))
                else -> if(body.isNotBlank()) {
                    val value=JSONObject().put("mode","raw").put("raw",body)
                    if(source.optString("bodyMode")=="json")
                        value.put("options",JSONObject().put("raw",JSONObject().put("language","json")))
                    request.put("body",value)
                }
            }
            val authType=source.optString("auth","none")
            if(authType!="none") {
                val type=if(authType=="oauth2") "bearer" else authType
                val props=JSONArray()
                val credential=source.optString("credential")
                when(type) {
                    "bearer" -> props.put(JSONObject().put("key","token").put("value",credential))
                    "basic" -> {
                        props.put(JSONObject().put("key","username").put("value",credential.substringBefore(':')))
                        props.put(JSONObject().put("key","password").put("value",credential.substringAfter(':',"")))
                    }
                    "apikey" -> {
                        props.put(JSONObject().put("key","key").put("value",source.optString("apiKeyName","X-API-Key")))
                        props.put(JSONObject().put("key","value").put("value",credential))
                        props.put(JSONObject().put("key","in").put("value",source.optString("apiKeyLocation","header")))
                    }
                }
                request.put("auth",JSONObject().put("type",type).put(type,props))
            }
            list.put(JSONObject().put("name",source.getString("name")).put("request",request))
        }
        return JSONObject().put("info",JSONObject().put("name","Android Agent API Collection")
            .put("schema","https://schema.getpostman.com/json/collection/v2.1.0/collection.json"))
            .put("item",list)
    }
}
