package com.ismd5.app

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import com.ismd5.core.UpdateManifest
import java.io.File
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection

internal data class NativeUpdateState(
    val phase: String="idle",val release: UpdateManifest?=null,
    val received: Long=0,val error: String?=null,val deferred: Boolean=false
)

internal object NativeUpdateManager {
    const val FEED=BuildConfig.UPDATE_ORIGIN + "/api/updates/native/latest.json"
    private const val STORE="native_updates"
    private const val INTERVAL=6L*60*60*1000
    private val active=AtomicBoolean(false)
    fun prefs(c: Context)=c.applicationContext.getSharedPreferences(STORE,Context.MODE_PRIVATE)
    @Suppress("DEPRECATION")
    fun code(c: Context): Long {
        val p=c.packageManager.getPackageInfo(c.packageName,0)
        return if(Build.VERSION.SDK_INT>=28) p.longVersionCode else p.versionCode.toLong()
    }
    @Suppress("DEPRECATION")
    fun currentName(c: Context)=c.packageManager.getPackageInfo(c.packageName,0).versionName.orEmpty()
    fun apk(c: Context)=File(File(c.cacheDir,"native-update").apply {mkdirs()},"update.apk")
    private fun partial(c: Context)=File(apk(c).parentFile,"update.part")
    fun state(c: Context): NativeUpdateState {
        val p=prefs(c)
        val release=runCatching {UpdateManifest.parse(p.getString("manifest","").orEmpty(),c.packageName,FEED)}.getOrNull()
        return NativeUpdateState(p.getString("phase","idle") ?: "idle",release,
            p.getLong("received",0),p.getString("error",null),
            release!=null && p.getLong("deferredCode",-1)==release.versionCode &&
                p.getLong("deferredUntil",0)>System.currentTimeMillis())
    }
    fun cleanup(c: Context) {
        val p=prefs(c)
        val release=state(c).release
        if(release!=null && release.versionCode<=code(c)) {
            apk(c).delete();partial(c).delete();p.edit().clear().apply()
        } else if(!active.get() && p.getString("phase","") in listOf("checking","downloading")) {
            partial(c).delete()
            p.edit().putString("phase",if(release!=null) "available" else "idle")
                .putLong("received",0).apply()
        }
    }
    fun defer(c: Context) {
        val release=state(c).release ?: return
        prefs(c).edit().putLong("deferredCode",release.versionCode)
            .putLong("deferredUntil",System.currentTimeMillis()+24L*60*60*1000).apply()
    }
    fun shouldCheck(c: Context)=!active.get() &&
        System.currentTimeMillis()-prefs(c).getLong("checkedAt",0)>=INTERVAL
    private fun phase(c: Context,value: String,error: String?=null) {
        prefs(c).edit().putString("phase",value).putString("error",error).apply()
    }
    private fun request(url: String): HttpsURLConnection {
        val parsed=URL(url)
        require(parsed.protocol=="https" && parsed.userInfo==null && parsed.ref==null)
        val connection=parsed.openConnection() as HttpsURLConnection
        connection.instanceFollowRedirects=false
        connection.connectTimeout=10000;connection.readTimeout=20000
        if(connection.responseCode!=200) {
            connection.disconnect()
            throw IllegalStateException("HTTP")
        }
        return connection
    }
    fun check(c: Context,open: (String)->HttpsURLConnection=::request) {
        if(!active.compareAndSet(false,true)) return
        phase(c,"checking")
        try {
            val connection=open(FEED)
            val raw=try {
                connection.inputStream.use { input ->
                    val output=java.io.ByteArrayOutputStream()
                    val buffer=ByteArray(4096)
                    while(true) {
                        val count=input.read(buffer)
                        if(count<0) break
                        require(output.size()+count<=32768)
                        output.write(buffer,0,count)
                    }
                    output.toString("UTF-8")
                }
            } finally {connection.disconnect()}
            val release=UpdateManifest.parse(raw,c.packageName,FEED)
            val p=prefs(c)
            p.edit().putLong("checkedAt",System.currentTimeMillis()).apply()
            if(release.versionCode<=code(c)) {
                apk(c).delete();partial(c).delete()
                p.edit().remove("manifest").putString("phase","current").remove("error").apply()
            } else {
                val old=state(c).release
                val same=old?.versionCode==release.versionCode && old.sha256==release.sha256
                if(!same) {
                    apk(c).delete();partial(c).delete()
                    p.edit().remove("deferredCode").remove("deferredUntil").putLong("received",0).apply()
                }
                p.edit().putString("manifest",raw).remove("error")
                    .putString("phase",if(same && verified(c,release)) "ready" else "available").apply()
            }
        } catch(_: Exception) {
            phase(c,"error","check")
        } finally {active.set(false)}
    }
    private fun hash(file: File)=MessageDigest.getInstance("SHA-256").let { digest ->
        file.inputStream().use { input ->
            val bytes=ByteArray(32768)
            while(true) {val n=input.read(bytes);if(n<0) break;digest.update(bytes,0,n)}
        }
        digest.digest().joinToString("") {"%02x".format(it)}
    }
    @Suppress("DEPRECATION")
    private fun verifyFile(c: Context,file: File,release: UpdateManifest): Boolean {
        if(!file.isFile || file.length()!=release.sizeBytes || hash(file)!=release.sha256) return false
        val flags=if(Build.VERSION.SDK_INT>=28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val installed=c.packageManager.getPackageInfo(c.packageName,flags)
        val candidate=c.packageManager.getPackageArchiveInfo(file.absolutePath,flags) ?: return false
        if(candidate.packageName!=c.packageName) return false
        val version=if(Build.VERSION.SDK_INT>=28) candidate.longVersionCode else candidate.versionCode.toLong()
        if(version!=release.versionCode || version<=code(c)) return false
        fun signers(info: android.content.pm.PackageInfo): Set<String> {
            val signatures=if(Build.VERSION.SDK_INT>=28) info.signingInfo?.apkContentsSigners
                else info.signatures
            return signatures.orEmpty().map { signature ->
                MessageDigest.getInstance("SHA-256").digest(signature.toByteArray())
                    .joinToString("") {"%02x".format(it)}
            }.toSet()
        }
        val expected=signers(installed)
        return expected.isNotEmpty() && expected==signers(candidate)
    }
    fun verified(c: Context,release: UpdateManifest?=state(c).release): Boolean =
        release!=null && runCatching {verifyFile(c,apk(c),release)}.getOrDefault(false)
    fun download(c: Context,open: (String)->HttpsURLConnection=::request,progress: (Int)->Unit) {
        if(!active.compareAndSet(false,true)) return
        try {
            val release=state(c).release ?: error("No manifest")
            require(release.versionCode>code(c))
            prefs(c).edit().putString("phase","downloading").putLong("received",0)
                .remove("error").apply()
            val file=partial(c);file.delete()
            val connection=open(release.apkUrl)
            try {
                require(connection.contentLengthLong<0 || connection.contentLengthLong==release.sizeBytes)
                var received=0L
                var previous=-1
                connection.inputStream.use { input ->
                    file.outputStream().use { output ->
                        val block=ByteArray(32768)
                        while(true) {
                            if(Thread.currentThread().isInterrupted) throw InterruptedException()
                            val count=input.read(block)
                            if(count<0) break
                            received+=count
                            require(received<=release.sizeBytes)
                            output.write(block,0,count)
                            val percent=(received*100/release.sizeBytes).toInt()
                            if(percent!=previous) {
                                prefs(c).edit().putLong("received",received).apply()
                                progress(percent);previous=percent
                            }
                        }
                    }
                }
                require(!Thread.currentThread().isInterrupted && received==release.sizeBytes && verifyFile(c,file,release))
                require(file.renameTo(apk(c)))
            } finally {connection.disconnect();file.delete()}
            phase(c,"ready")
        } catch(_: Exception) {
            partial(c).delete();phase(c,"error","download")
        } finally {active.set(false)}
    }
}
