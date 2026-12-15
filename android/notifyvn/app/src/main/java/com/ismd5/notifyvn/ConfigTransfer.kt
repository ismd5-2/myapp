package com.ismd5.notifyvn

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Export only user configuration, never notification history or runtime caches. */
object ConfigTransfer {
    const val MAX_BYTES=262144
    private const val APP="com.ismd5.notifyvn"
    private val flags=setOf(
        AppSettings.ENABLED,AppSettings.HEADPHONES_ONLY,AppSettings.FEMALE,
        AppSettings.READ_SENDER,AppSettings.READ_CONTENT,AppSettings.QUIET_HOURS,
        AppSettings.READ_MODE,AppSettings.HISTORY_ENABLED,AppSettings.AUDIO_DUCK,
        AppSettings.NOISE_FILTER_ENABLED,AppSettings.ZALO,AppSettings.FACEBOOK,
        AppSettings.MESSENGER)
    private val floats=setOf(AppSettings.SPEED,AppSettings.PITCH,AppSettings.VOLUME)
    private val hours=setOf(AppSettings.QUIET_FROM,AppSettings.QUIET_UNTIL)
    private val strings=setOf(AppSettings.SELECTED_VOICE,"skip_keywords",
        "spoken_text_replace_rules","spoken_word_replacements")
    private val sets=setOf("excluded_packages","allowed_packages","template_apps")
    private val template=Regex("""template:[A-Za-z0-9_.-]{2,220}""")
    private fun allowed(key:String)=key in flags||key in floats||key in hours||
        key in strings||key in sets||template.matches(key)
    data class Data(val app:Map<String,Any>,val ui:Map<String,String>,
        val update:Map<String,Any>) {
        fun summary():String="Thiết lập: "+app.size+" · Giao diện: "+ui.size+
            " · Cập nhật: "+update.size
    }

    fun export(context:Context):String {
        val p=context.getSharedPreferences("notifyvn_preferences",Context.MODE_PRIVATE)
        val data=JSONObject()
        for((key,value) in p.all) {
            if(!allowed(key))continue
            when(value) {
                is String,is Boolean,is Number -> data.put(key,value)
                is Set<*> -> data.put(key,JSONArray(value.filterIsInstance<String>().sorted()))
            }
        }
        val ui=JSONObject().put("mode",UiAppearance.mode(context))
            .put("accent",UiAppearance.accentHex(context))
        val update=JSONObject().put(UpdateManager.AUTO_CHECK,
            AppSettings.enabled(context,UpdateManager.AUTO_CHECK))
            .put(UpdateManager.AUTO_DOWNLOAD,
                AppSettings.enabled(context,UpdateManager.AUTO_DOWNLOAD))
            .put("source",UpdateManager.source(context))
        return JSONObject().put("schema",1).put("appId",APP)
            .put("exportedAt",System.currentTimeMillis())
            .put("app",data).put("appearance",ui).put("updates",update).toString(2)
    }

    fun parse(raw:String):Data {
        require(raw.toByteArray(Charsets.UTF_8).size<=MAX_BYTES){"Tệp cấu hình quá lớn"}
        val json=try {JSONObject(raw)}catch (_:Exception) {
            throw IllegalArgumentException("Tệp JSON không hợp lệ")
        }
        require(json.optInt("schema",-1)==1){"Phiên bản sao lưu không hỗ trợ"}
        require(json.optString("appId")==APP){"Đây không phải cấu hình NotifyVN"}
        val entries=json.optJSONObject("app")?:throw IllegalArgumentException(
            "Thiếu phần cấu hình ứng dụng")
        val app=linkedMapOf<String,Any>()
        val keys=entries.keys()
        while(keys.hasNext()) {
            val key=keys.next()
            require(allowed(key)){"Khóa cấu hình không hợp lệ: "+key}
            val value=entries.get(key)
            app[key]=when {
                key in flags && value is Boolean -> value
                key in floats && value is Number && value.toFloat().isFinite() &&
                    value.toFloat() in 0f..5f -> value.toFloat()
                key in hours && value is Number && value.toInt() in 0..23 ->
                    value.toInt()
                (key in strings||template.matches(key)) && value is String -> {
                    require(value.length<=30000){"Chuỗi cấu hình quá dài"}
                    if(template.matches(key)) require(value.length<=1000){
                        "Mẫu đọc quá dài"}
                    if(key=="spoken_text_replace_rules" || key=="spoken_word_replacements")
                        validateRules(key,value)
                    value
                }
                key in sets && value is JSONArray -> {
                    require(value.length()<=300){"Danh sách quá dài"}
                    buildSet {
                        for(i in 0 until value.length()) {
                            val pkg=value.getString(i)
                            require(pkg.matches(Regex("""[A-Za-z0-9_.-]{1,220}"""))){
                                "Tên package không hợp lệ"
                            }
                            add(pkg)
                        }
                    }
                }
                else -> throw IllegalArgumentException("Sai kiểu dữ liệu: "+key)
            }
        }
        val appearance=linkedMapOf<String,String>()
        json.optJSONObject("appearance")?.let {
            val mode=it.optString("mode",UiAppearance.SYSTEM)
            val accent=it.optString("accent",UiAppearance.presets.first())
            require(mode in listOf(UiAppearance.SYSTEM,UiAppearance.LIGHT,UiAppearance.DARK)){
                "Chế độ giao diện không hợp lệ"}
            require(UiAppearance.isValidHex(accent)){"Mã màu không hợp lệ"}
            appearance["mode"]=mode;appearance["accent"]=accent
        }
        val updates=linkedMapOf<String,Any>()
        json.optJSONObject("updates")?.let {
            for(key in listOf(UpdateManager.AUTO_CHECK,UpdateManager.AUTO_DOWNLOAD)) {
                if(it.has(key)) {
                    val value=it.get(key)
                    require(value is Boolean){"Sai kiểu tùy chọn cập nhật"}
                    updates[key]=value
                }
            }
            if(it.has("source")) {
                val url=it.getString("source")
                require(UpdateManager.validSource(url)){"Nguồn cập nhật không hợp lệ"}
                updates["source"]=url
            }
        }
        return Data(app,appearance,updates)
    }

    private fun validateRules(key:String,raw:String) {
        val list=try {JSONArray(raw)}catch (_:Exception) {
            throw IllegalArgumentException("Danh sách quy tắc không hợp lệ")
        }
        require(list.length()<=50){"Quá nhiều quy tắc"}
        for(i in 0 until list.length()) {
            val item=list.optJSONObject(i)?:throw IllegalArgumentException(
                "Quy tắc không hợp lệ")
            val id=item.optString("id")
            require(id.isNotBlank()&&id.length<=100){"Mã quy tắc không hợp lệ"}
            val regex=item.optBoolean("regex",false)
            val error=if(key=="spoken_text_replace_rules")
                SpeechTextRules.validate(item.optString("expression"),regex)
                else SpokenWordReplacements.validate(item.optString("find"),
                    item.optString("replacement"),regex)
            require(error==null){"Quy tắc không hợp lệ: "+error}
        }
    }

    fun apply(context:Context,data:Data) {
        val prefs=context.getSharedPreferences("notifyvn_preferences",Context.MODE_PRIVATE)
        val edit=prefs.edit()
        for(key in prefs.all.keys) if(allowed(key))edit.remove(key)
        for((key,value) in data.app)when(value) {
            is Boolean -> edit.putBoolean(key,value)
            is Int -> edit.putInt(key,value)
            is Float -> edit.putFloat(key,value)
            is String -> edit.putString(key,value)
            is Set<*> -> edit.putStringSet(key,value.filterIsInstance<String>().toSet())
        }
        check(edit.commit()){"Không lưu được thiết lập"}
        for((key,value) in data.ui)when(key) {
            "mode" -> UiAppearance.setMode(context,value)
            "accent" -> UiAppearance.setAccent(context,value)
        }
        for((key,value) in data.update) {
            when(value) {
                is Boolean -> AppSettings.setEnabled(context,key,value)
                is String -> {
                    check(UpdateManager.setSource(context,value)) {
                        "Không lưu được nguồn cập nhật"
                    }
                }
            }
        }
    }
}
