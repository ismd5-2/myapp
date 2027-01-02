package com.ismd5.agent

import org.json.JSONObject
import java.util.concurrent.CancellationException

/**
 * Local UIAutomator-compatible steps, running directly on the phone through
 * the same authorized IUiShell backend as Admin (ADB/Shizuku/Accessibility).
 * User starts/stops runs; this engine never connects to Admin Dashboard.
 */
object LocalAutomation {
    private val actions = setOf("tap","swipe","wait","tapText","waitText","text","back","home","recent","ocrContains","launchApp","apiRequest")
    private fun number(obj:JSONObject,key:String,range:IntRange):Int {
        val value=obj.get(key)
        require(value is Int && value in range) {"Invalid $key"}
        return value
    }
    private fun value(obj:JSONObject,key:String,max:Int):String {
        val text=obj.getString(key)
        require(text.isNotEmpty() && text.length<=max && '\u0000' !in text) {"Invalid $key"}
        return text
    }
    fun validate(script:JSONObject):JSONObject {
        require(script.toString().toByteArray().size<=60000) {"Script too large"}
        require(script.getString("name").length in 1..80) {"Name required"}
        if(script.has("onError")) require(script.get("onError") in setOf("stop","ask"))
        val repeat=script.opt("repeat") ?: 1
        require(repeat=="forever" || (repeat is Int && repeat in 1..100000)) {"Invalid repeat"}
        val steps=script.getJSONArray("steps")
        require(steps.length() in 1..200) {"Steps required"}
        for(i in 0 until steps.length()) {
            val step=steps.getJSONObject(i)
            val type=step.getString("type")
            if(step.has("ifResourceId")) require(step.get("ifResourceId") is String && value(step,"ifResourceId",300).isNotBlank())
            require(type in actions) {"Unknown step: $type"}
            when(type) {
                "tap" -> {number(step,"x",0..12000); number(step,"y",0..12000)}
                "swipe" -> {
                    for(key in listOf("x1","y1","x2","y2")) number(step,key,0..12000)
                    number(step,"durationMs",100..3000)
                }
                "wait" -> number(step,"ms",50..600000)
                "tapText","waitText" -> {
                    value(step,"value",300)
                    require(step.optString("match","contains") in listOf("contains","equals")) {"Invalid match"}
                    if(type=="waitText") number(step,"timeoutMs",250..600000)
                }
                "text" -> value(step,"value",4000)
                "ocrContains" -> value(step,"value",300)
                "launchApp" -> require(AgentConfig.validPackage(value(step,"packageName",180)))
                "apiRequest" -> {
                    value(step,"requestName",80)
                    if(step.has("expectedStatus")) number(step,"expectedStatus",100..599)
                }
            }
        }
        return script
    }
    fun run(script:JSONObject,control:IUiShell,stopped:()->Boolean,onStep:(String)->Unit,
            confirmSkip:(Int)->Boolean={false}, skipped:(Int)->Unit={},
            sendApi:(String)->Int = { error("API client unavailable") }):Int {
        validate(script)
        val steps=script.getJSONArray("steps")
        val repeats=script.opt("repeat")
        val continuous=repeats=="forever"
        val count=if(repeats is Int) repeats else 1
        fun ensureRunning() {if(stopped() || Thread.currentThread().isInterrupted) throw CancellationException("Stopped")}
        fun pause(ms:Int) {
            var left=ms
            while(left>0) {
                ensureRunning()
                val next=minOf(left,250)
                Thread.sleep(next.toLong())
                left-=next
            }
        }
        fun inspect()=UiParser.parse(control.dumpUi())
        fun findText(text:String,mode:String): Pair<Int,Int>? {
            val matches=inspect().elements.filter {
                !it.password && it.enabled &&
                    listOf(it.text,it.description).any {label->
                        if(mode=="equals") label==text else label.contains(text,ignoreCase=true)
                    }
            }
            if(matches.size!=1) return null
            val item=matches.single()
            return UiParser.parse(control.dumpUi()).elements.firstOrNull {
                it.resourceId==item.resourceId && it.className==item.className &&
                    it.x1==item.x1 && it.y1==item.y1 && it.x2==item.x2 && it.y2==item.y2
            }?.let { ((it.x1+it.x2)/2) to ((it.y1+it.y2)/2) }
        }
        var executed=0
        var iteration=0
        while(continuous || iteration<count) {
            ensureRunning()
            for(i in 0 until steps.length()) {
                ensureRunning()
                val step=steps.getJSONObject(i)
                val type=step.getString("type")
                onStep("${iteration+1} · ${i+1}/${steps.length()} · $type")
                try {
                    if(step.has("ifResourceId")) {
                        val id=step.getString("ifResourceId")
                        if(inspect().elements.none { it.resourceId==id && !it.password && it.enabled &&
                                it.x2>it.x1 && it.y2>it.y1 }) {
                            skipped(i+1)
                            continue
                        }
                        ensureRunning()
                    }
                when(type) {
                    "tap" -> control.tap(step.getInt("x"),step.getInt("y"))
                    "swipe" -> control.swipe(step.getInt("x1"),step.getInt("y1"),step.getInt("x2"),step.getInt("y2"),step.getInt("durationMs"))
                    "wait" -> pause(step.getInt("ms"))
                    "tapText" -> {
                        val pos=findText(step.getString("value"),step.optString("match","contains"))
                            ?: error("Text not uniquely found")
                        control.tap(pos.first,pos.second)
                    }
                    "waitText" -> {
                        val limit=android.os.SystemClock.elapsedRealtime()+step.getInt("timeoutMs")
                        while(true) {
                            ensureRunning()
                            if(findText(step.getString("value"),step.optString("match","contains"))!=null) break
                            check(android.os.SystemClock.elapsedRealtime()<limit) {"Text wait timed out"}
                            pause(300)
                        }
                    }
                    "text" -> {
                        val input=AgentAccessibilityService.active ?: error("Enable Accessibility input")
                        check(input.insertText(step.getString("value"))) {"Text input rejected"}
                    }
                    "back" -> control.keyEvent(4)
                    "home" -> control.keyEvent(3)
                    "recent" -> control.keyEvent(187)
                    "ocrContains" -> {
                        val text=AgentOcr.read(control.captureForOcr()).getString("text")
                        check(text.contains(step.getString("value"),ignoreCase=true)) {"OCR text not found"}
                    }
                    "launchApp" -> control.launchApp(step.getString("packageName"))
                    "apiRequest" -> {
                        val status=sendApi(step.getString("requestName"))
                        if(step.has("expectedStatus"))
                            check(status==step.getInt("expectedStatus")) {"Unexpected HTTP status: $status"}
                    }
                }
                executed++
                } catch(e:Exception) {
                    if(e is InterruptedException || e is CancellationException) throw e
                    ensureRunning()
                    if(script.optString("onError")!="ask" || !confirmSkip(i+1)) throw e
                    skipped(i+1)
                }
            }
            iteration++
            // Cooperative yielding even for a deliberately unlimited loop.
            if(continuous) pause(100)
        }
        return executed
    }
}
