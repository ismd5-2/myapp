package com.ismd5.notifyvn

import android.content.Context
import java.util.Calendar

object AppSettings {
    private const val STORE = "notifyvn_preferences"
    const val ENABLED = "enabled"
    const val HEADPHONES_ONLY = "headphones_only"
    const val FEMALE = "female"
    const val SPEED = "speed"
    const val PITCH = "pitch"
    const val VOLUME = "volume"
    const val READ_SENDER = "read_sender"
    const val READ_CONTENT = "read_content"
    const val QUIET_HOURS = "quiet_hours"
    const val QUIET_FROM = "quiet_from"
    const val QUIET_UNTIL = "quiet_until"
    const val ZALO = "zalo"
    const val FACEBOOK = "facebook"
    const val MESSENGER = "messenger"
    const val READ_MODE = "read_mode"
    const val HISTORY_ENABLED = "history_enabled"
    const val AUDIO_DUCK = "audio_duck"
    private const val EXCLUDED_PACKAGES = "excluded_packages"
    private const val OBSERVED_PACKAGES = "observed_notification_packages"
    private const val SKIPPED_APPS = "skipped_excluded_apps"
    private const val SKIPPED_NOISE = "skipped_noisy_notifications"
    /** Remember notifying packages with no launcher activity, for the exclusion picker. */
    fun observedPackages(context:Context): Set<String> =
        store(context).getStringSet(OBSERVED_PACKAGES,emptySet())?.toSet() ?: emptySet()
    fun rememberNotifyingPackage(context:Context,pkg:String) {
        if (pkg.isBlank() || pkg==context.packageName) return
        val before=observedPackages(context)
        if (pkg in before || before.size>=200) return
        store(context).edit().putStringSet(OBSERVED_PACKAGES,before+pkg).apply()
    }
    fun recordFiltered(context:Context,noise:Boolean) {
        val key=if(noise) SKIPPED_NOISE else SKIPPED_APPS
        val prefs=store(context)
        prefs.edit().putInt(key,(prefs.getInt(key,0)+1).coerceAtMost(Int.MAX_VALUE)).apply()
    }
    fun filteredApps(context:Context)=store(context).getInt(SKIPPED_APPS,0)
    fun filteredNoise(context:Context)=store(context).getInt(SKIPPED_NOISE,0)

    private const val SKIP_KEYWORDS = "skip_keywords"
    private const val TEXT_REPLACE_RULES="spoken_text_replace_rules"
    private const val SPOKEN_WORD_REPLACEMENTS="spoken_word_replacements"
    fun wordReplacementRules(context:Context):List<SpokenWordReplacements.Rule> {
        val raw=store(context).getString(SPOKEN_WORD_REPLACEMENTS,"[]") ?: "[]"
        return try {
            val data=org.json.JSONArray(raw)
            buildList {
                for(i in 0 until minOf(data.length(),SpokenWordReplacements.MAX_RULES)) {
                    val item=data.optJSONObject(i)?:continue
                    val id=item.optString("id")
                    val find=item.optString("find")
                    val replacement=item.optString("replacement")
                    val regex=item.optBoolean("regex")
                    if(id.isNotBlank() &&
                        SpokenWordReplacements.validate(find,replacement,regex)==null)
                        add(SpokenWordReplacements.Rule(id,find,replacement,regex))
                }
            }
        } catch (_:Exception) {emptyList()}
    }
    fun setWordReplacementRules(context:Context,rules:List<SpokenWordReplacements.Rule>) {
        val json=org.json.JSONArray()
        for(rule in rules.take(SpokenWordReplacements.MAX_RULES)) {
            if(SpokenWordReplacements.validate(rule.find,rule.replacement,rule.regex)!=null)
                continue
            json.put(org.json.JSONObject().put("id",rule.id).put("find",rule.find)
                .put("replacement",rule.replacement).put("regex",rule.regex))
        }
        store(context).edit().putString(SPOKEN_WORD_REPLACEMENTS,json.toString()).apply()
    }

    fun speechReplaceRules(context:Context):List<SpeechTextRules.Rule> {
        val raw=store(context).getString(TEXT_REPLACE_RULES,"[]") ?: "[]"
        return try {
            val array=org.json.JSONArray(raw)
            buildList {
                for(i in 0 until minOf(array.length(),SpeechTextRules.MAX_RULES)) {
                    val obj=array.optJSONObject(i)?:continue
                    val id=obj.optString("id")
                    val expression=obj.optString("expression")
                    val regex=obj.optBoolean("regex",false)
                    if(id.isNotBlank() && SpeechTextRules.validate(expression,regex)==null)
                        add(SpeechTextRules.Rule(id,expression,regex))
                }
            }
        } catch (_:Exception) { emptyList() }
    }
    fun setSpeechReplaceRules(context:Context,rules:List<SpeechTextRules.Rule>) {
        val array=org.json.JSONArray()
        for(rule in rules.take(SpeechTextRules.MAX_RULES)) {
            if(SpeechTextRules.validate(rule.expression,rule.regex)!=null) continue
            array.put(org.json.JSONObject().put("id",rule.id)
                .put("expression",rule.expression).put("regex",rule.regex))
        }
        store(context).edit().putString(TEXT_REPLACE_RULES,array.toString()).apply()
    }

    const val NOISE_FILTER_ENABLED = "noise_filter_enabled"
    const val SELECTED_VOICE = "selected_voice"
    private const val TEMPLATE_PREFIX = "template:"
    private const val TEMPLATE_APPS = "template_apps"
    private const val PACKAGES = "allowed_packages"
    private val defaults = setOf("com.zing.zalo", "com.facebook.katana", "com.facebook.orca")

    private fun store(context: Context) = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)

    fun enabled(context: Context, key: String, fallback: Boolean = true): Boolean =
        store(context).getBoolean(key, fallback)

    fun setEnabled(context: Context, key: String, enabled: Boolean) {
        store(context).edit().putBoolean(key, enabled).apply()
    }

    fun number(context: Context, key: String, fallback: Float): Float =
        store(context).getFloat(key, fallback)

    fun setNumber(context: Context, key: String, value: Float) {
        store(context).edit().putFloat(key, value).apply()
    }

    fun speed(context: Context): Float = number(context, SPEED, 1.0f).coerceIn(0.5f, 2f)
    fun setSpeed(context: Context, speed: Float) = setNumber(context, SPEED, speed)

    fun hour(context: Context, key: String, fallback: Int) =
        store(context).getInt(key, fallback).coerceIn(0, 23)

    fun setHour(context: Context, key: String, hour: Int) {
        store(context).edit().putInt(key, hour.coerceIn(0, 23)).apply()
    }

    // Default to chosen apps so existing installations keep their previous scope.
    fun readAll(context: Context): Boolean =
        store(context).getBoolean(READ_MODE, false)

    fun setReadAll(context: Context, readAll: Boolean) =
        setEnabled(context, READ_MODE, readAll)

    fun voice(context: Context): String =
        store(context).getString(SELECTED_VOICE, "") ?: ""

    fun setVoice(context: Context, voiceName: String) {
        store(context).edit().putString(SELECTED_VOICE, voiceName).apply()
    }

    fun template(context: Context, app: String): String? =
        store(context).getString(TEMPLATE_PREFIX + app, NotificationTemplates.defaultFor(app))

    fun templateApps(context: Context): Set<String> =
        store(context).getStringSet(TEMPLATE_APPS,emptySet())?.toSet() ?: emptySet()

    fun setTemplate(context: Context, app: String, template: String) {
        val existing=templateApps(context).toMutableSet()
        existing.add(app)
        store(context).edit().putString(TEMPLATE_PREFIX + app,template.take(1000))
            .putStringSet(TEMPLATE_APPS,existing).apply()
    }

    fun resetTemplate(context: Context, app: String) {
        val existing=templateApps(context).toMutableSet()
        existing.remove(app)
        store(context).edit().remove(TEMPLATE_PREFIX + app)
            .putStringSet(TEMPLATE_APPS,existing).apply()
    }

    fun excludedApps(context: Context): Set<String> =
        store(context).getStringSet(EXCLUDED_PACKAGES, emptySet())?.toSet() ?: emptySet()

    fun setExcludedApps(context: Context, packages: Set<String>) {
        store(context).edit().putStringSet(EXCLUDED_PACKAGES, packages.toSet()).apply()
    }

    fun setExcludedApp(context: Context, packageName: String, excluded: Boolean) {
        val next = excludedApps(context).toMutableSet()
        if (excluded) next.add(packageName) else next.remove(packageName)
        setExcludedApps(context,next)
    }

    fun skipKeywords(context: Context): List<String> {
        val default = listOf(
            "đang hiện trên các ứng dụng khác",
            "đang hiển thị trên các ứng dụng khác",
            "hiển thị trên ứng dụng khác",
            "displaying over other apps",
            "displayed over other apps"
        ).joinToString("\n")
        return NotificationFilters.keywords(
            store(context).getString(SKIP_KEYWORDS, default) ?: default)
    }

    fun setSkipKeywords(context: Context, raw: String) {
        store(context).edit().putString(SKIP_KEYWORDS,
            NotificationFilters.keywords(raw).joinToString("\n")).apply()
    }

    fun allowedApps(context: Context): Set<String> =
        store(context).getStringSet(PACKAGES, defaults)?.toSet() ?: defaults

    fun setApp(context: Context, packageName: String, allowed: Boolean) {
        val copy = allowedApps(context).toMutableSet()
        if (allowed) copy.add(packageName) else copy.remove(packageName)
        store(context).edit().putStringSet(PACKAGES, copy).apply()
    }

    fun appKey(packageName: String): String? = when (packageName) {
        "com.zing.zalo" -> ZALO
        "com.facebook.katana" -> FACEBOOK
        "com.facebook.orca" -> MESSENGER
        else -> null
    }

    fun withinQuietHours(context: Context): Boolean {
        if (!enabled(context, QUIET_HOURS, false)) return false
        val now = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        val start = hour(context, QUIET_FROM, 22)
        val stop = hour(context, QUIET_UNTIL, 7)
        return if (start < stop) now >= start && now < stop
          else if (start > stop) now >= start || now < stop
          else true
    }

    /** Exclusion applies in both "all" and "selected" modes and always has priority. */
    fun shouldRead(context: Context, packageName: String) =
        enabled(context, ENABLED) && !withinQuietHours(context) &&
            NotificationScope.allows(readAll(context), allowedApps(context),
                packageName, context.packageName, excludedApps(context))
}
