package com.ismd5.agent

import org.json.JSONArray
import org.json.JSONObject

/** Deterministic Postman-style tests/extractors without executing remote JavaScript. */
object LocalApiAssertions {
    fun value(body:String,path:String):String {
        require(path.matches(Regex("\\$\\.[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*|\\[[0-9]{1,4}])*"))) {
            "Invalid JSON path"
        }
        val json=JSONObject(body)
        var current:Any=json
        val tokens=Regex("[A-Za-z_][A-Za-z0-9_]*|\\[[0-9]{1,4}]").findAll(path.drop(2))
        for(token in tokens) {
            current=if(token.value.startsWith("[")) {
                (current as JSONArray).get(token.value.drop(1).dropLast(1).toInt())
            } else (current as JSONObject).get(token.value)
        }
        return current.toString().take(8192)
    }
    fun evaluate(request:JSONObject,response:JSONObject,variables:JSONObject):JSONObject {
        val assertions=JSONArray()
        var passed=true
        fun check(name:String,match:Boolean) {
            assertions.put(JSONObject().put("name",name).put("passed",match))
            if(!match) passed=false
        }
        if(request.has("expectedStatus") && !request.isNull("expectedStatus"))
            check("status",response.getInt("status")==request.getInt("expectedStatus"))
        if(request.optString("expectedContains").isNotEmpty())
            check("contains",response.getString("body").contains(request.getString("expectedContains")))
        if(request.optString("assertPath").isNotEmpty()) {
            val actual=runCatching {value(response.getString("body"),request.getString("assertPath"))}.getOrNull()
            check("jsonPath",actual!=null && actual==request.optString("assertEquals"))
        }
        if(request.optString("extractPath").isNotEmpty()) {
            val target=request.optString("extractVar")
            require(target.matches(Regex("[A-Za-z_][A-Za-z0-9_]{0,49}"))) {"Invalid variable name"}
            val extracted=value(response.getString("body"),request.getString("extractPath"))
            require(extracted.length<=8192)
            variables.put(target,extracted)
            assertions.put(JSONObject().put("name","extract").put("passed",true))
        }
        return JSONObject().put("passed",passed).put("checks",assertions)
    }
}
