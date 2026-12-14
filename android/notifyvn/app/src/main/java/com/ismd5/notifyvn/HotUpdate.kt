package com.ismd5.notifyvn

import android.content.Context
import android.os.Build
import android.util.Base64
import org.json.JSONObject
import java.net.URL
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import javax.net.ssl.HttpsURLConnection

/** Signed declarative configuration only. This class never loads code, scripts, dex or APKs. */
object HotUpdate {
    private const val STORE="hot_update_v1"
    private const val ROOT=BuildConfig.UPDATE_ORIGIN + "/api/hot-updates/"
    private const val PUBLIC_KEY="MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEmN9yyat/iEPx5TiE4O7MpVlF0+27PECilyXmjBd0G7k3YuI/OCBxh4pwkyuvYbTgOBDTdMSzfm6Toa3f7frETQ=="
    private const val PERIOD=6L*60*60*1000
    private fun prefs(context: Context)=context.getSharedPreferences(STORE,Context.MODE_PRIVATE)
    private fun allowedKeys(json:JSONObject,expected:Set<String>) {
        require(json.keys().asSequence().toSet()==expected) { "HOT_SCHEMA_FIELDS" }
    }

    private fun currentVersion(context:Context):Long {
        @Suppress("DEPRECATION")
        val info=context.packageManager.getPackageInfo(context.packageName,0)
        @Suppress("DEPRECATION")
        return if(Build.VERSION.SDK_INT>=28) info.longVersionCode else info.versionCode.toLong()
    }

    // Values are validated against an immutable allowlist. User preferences always win.
    data class Release(val revision:Long,val notice:String,val parameter:Int,val raw:String)

    fun verify(context:Context,envelope:String):Release {
        require(envelope.toByteArray(Charsets.UTF_8).size in 80..8192) { "HOT_SIZE" }
        val signed=JSONObject(envelope)
        allowedKeys(signed,setOf("schemaVersion","payload","signature"))
        require(signed.getInt("schemaVersion")==1) { "HOT_SCHEMA" }
        val payload64=signed.getString("payload")
        val signature64=signed.getString("signature")
        require(payload64.length in 40..6144 && signature64.length in 64..256) { "HOT_SIZE" }
        val payload=Base64.decode(payload64,Base64.NO_WRAP or Base64.NO_PADDING)
        require(payload.size in 50..4096) { "HOT_SIZE" }
        val signature=Base64.decode(signature64,Base64.NO_WRAP)
        val pub=KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.decode(PUBLIC_KEY,Base64.NO_WRAP)))
        val verifier=Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(pub)
        verifier.update(payload)
        require(verifier.verify(signature)) { "HOT_SIGNATURE_INVALID" }

        val data=JSONObject(String(payload,Charsets.UTF_8))
        allowedKeys(data,setOf("schemaVersion","packageName","revision","minVersionCode","maxVersionCode","values"))
        require(data.getInt("schemaVersion")==1 && data.getString("packageName")==context.packageName) {
            "HOT_PACKAGE_MISMATCH"
        }
        val min=data.getLong("minVersionCode")
        val max=data.getLong("maxVersionCode")
        require(min>=1 && max>=min && currentVersion(context) in min..max) { "HOT_INCOMPATIBLE" }
        val revision=data.getLong("revision")
        require(revision in 1..1000000000L) { "HOT_REVISION" }
        val values=data.getJSONObject("values")
        val isNotify=context.packageName=="com.ismd5.notifyvn"
        val param=if(isNotify) "dedupeSeconds" else "reconnectMaxDelayMs"
        allowedKeys(values,setOf(param,"notice"))
        val notice=values.getString("notice")
        require(notice.length<=120 && notice.none { it=='\u0000' || it.code<9 }) { "HOT_NOTICE" }
        val number=values.get(param)
        require(number is Int) { "HOT_PARAMETER_TYPE" }
        val value=values.getInt(param)
        require(if(isNotify) value in 15..60 else value in 5000..30000) { "HOT_PARAMETER_RANGE" }
        return Release(revision,notice,value,envelope)
    }

    private fun load(context:Context,key:String):Release? {
        val raw=prefs(context).getString(key,null) ?: return null
        return runCatching { verify(context,raw) }.getOrNull()
    }
    fun current(context:Context):Release?=load(context,"active")
    fun notice(context:Context):String=current(context)?.notice.orEmpty()
    fun revision(context:Context):Long=current(context)?.revision ?: 0L
    fun parameter(context:Context,default:Int):Int=current(context)?.parameter ?: default
    fun status(context:Context):String =
        prefs(context).getString("status","Chưa kiểm tra Hot Update.") ?: "Chưa kiểm tra Hot Update."

    fun apply(context:Context,envelope:String):Boolean {
        val release=verify(context,envelope)
        val preferences=prefs(context)
        val highest=preferences.getLong("highest",0)
        if(release.revision<=highest) return false
        val previous=preferences.getString("active",null)
        val edit=preferences.edit()
        if(previous!=null) edit.putString("previous",previous)
        else edit.remove("previous")
        check(edit.putString("active",envelope)
            .putLong("highest",release.revision)
            .putString("status","Đã áp dụng Hot Update #"+release.revision)
            .commit()) { "HOT_COMMIT" }
        return true
    }

    fun canRollback(context:Context):Boolean=load(context,"previous")!=null
    fun rollback(context:Context):Boolean {
        val p=prefs(context)
        val previous=p.getString("previous",null) ?: return false
        // Do not restore a corrupt or now-incompatible configuration.
        val release=verify(context,previous)
        check(p.edit().putString("active",previous)
            .remove("previous")
            .putString("status","Đã khôi phục cấu hình #"+release.revision)
            .commit()) { "HOT_ROLLBACK_COMMIT" }
        // highest is deliberately not lowered: old remote releases cannot replay.
        return true
    }

    @Synchronized
    fun check(context:Context):String {
        val app=context.applicationContext
        val now=System.currentTimeMillis()
        try {
            val slug=when(app.packageName) {
                "com.ismd5.notifyvn" -> "notifyvn"
                "com.ismd5.agent" -> "android-agent"
                else -> error("HOT_UNKNOWN_APP")
            }
            val url=URL(ROOT+slug+"/latest.json")
            val c=(url.openConnection() as HttpsURLConnection).apply {
                instanceFollowRedirects=false
                connectTimeout=10000
                readTimeout=15000
                setRequestProperty("Accept","application/json")
            }
            val raw=try {
                require(c.responseCode==200) { "HOT_HTTP_"+c.responseCode }
                require(c.contentLength<=8192) { "HOT_SIZE" }
                c.inputStream.use {input ->
                    val output=java.io.ByteArrayOutputStream()
                    val chunk=ByteArray(1024)
                    while(true) {
                        val length=input.read(chunk)
                        if(length<0)break
                        require(output.size()+length<=8192) { "HOT_SIZE" }
                        output.write(chunk,0,length)
                    }
                    output.toString(Charsets.UTF_8.name())
                }
            } finally { c.disconnect() }
            val release=verify(app,raw)
            val changed=apply(app,raw)
            val message=if(changed) "Đã cập nhật cấu hình #"+release.revision
                else "Hot Update đã mới nhất (#"+revision(app)+")"
            prefs(app).edit().putLong("lastCheck",now).putString("status",message).apply()
            return message
        } catch(error:Exception) {
            val message="Hot Update: "+(error.message ?: "không kiểm tra được")
            prefs(app).edit().putLong("lastCheck",now)
                .putString("status",message.take(180)).apply()
            return message
        }
    }
    private const val JOB_ID=190800
    fun schedule(context:Context) {
        runCatching {
            val manager=context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as android.app.job.JobScheduler
            val job=android.app.job.JobInfo.Builder(JOB_ID,
                android.content.ComponentName(context,HotUpdateJobService::class.java))
                .setRequiredNetworkType(android.app.job.JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true).setPeriodic(PERIOD).build()
            check(manager.schedule(job)==android.app.job.JobScheduler.RESULT_SUCCESS)
        }.onFailure {android.util.Log.w("HotUpdate","Could not schedule signed hot config",it)}
    }
    fun checkOnOpen(context:Context,onDone:(String)->Unit={}) {
        val app=context.applicationContext
        val elapsed=System.currentTimeMillis()-prefs(app).getLong("lastCheck",0L)
        if(elapsed in 0 until PERIOD) return
        Thread({ onDone(check(app)) },"hot-config-check").apply {isDaemon=true}.start()
    }
}
