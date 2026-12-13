package com.ismd5.notifyvn

import android.Manifest
import android.app.*
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import java.io.File
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

data class UpdateResult(val message: String, val ready: Boolean = false)

object UpdateManager {
    const val DEFAULT_FEED = BuildConfig.UPDATE_ORIGIN + "/api/updates/notifyvn/latest.json"
    const val AUTO_CHECK = "update_auto_check"
    const val AUTO_DOWNLOAD = "update_auto_download"
    private const val JOB_ID = 150600
    private const val MAX_BYTES = 200L * 1024 * 1024
    private const val STORE = "update_preferences"
    private const val CHANNEL = "notifyvn_app_updates"
    private const val CHECK_INTERVAL = 6L * 60 * 60 * 1000
    @Volatile private var activeTransfer=false
    private fun pref(context: Context) = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)

    private fun releaseCode(context: Context): Long = runCatching {
        JSONObject(pref(context).getString("release","") ?: "").getLong("versionCode")
    }.getOrDefault(0L)
    fun availableVersion(context: Context): String = runCatching {
        JSONObject(pref(context).getString("release","") ?: "").getString("versionName").take(60)
    }.getOrDefault("")
    fun isDeferred(context: Context): Boolean {
        val prefs=pref(context)
        return releaseCode(context)>0L &&
            releaseCode(context)==prefs.getLong("deferredCode",-1L) &&
            System.currentTimeMillis()<prefs.getLong("deferredUntil",0L)
    }
    fun defer(context: Context) {
        pref(context).edit().putLong("deferredCode",releaseCode(context))
            .putLong("deferredUntil",System.currentTimeMillis()+24L*60*60*1000).apply()
    }
    /** Called when the application comes to foreground on a new opening. */
    fun onAppOpened(context: Context) {
        pref(context).edit().remove("deferredCode").remove("deferredUntil").apply()
        cleanupAfterUpgrade(context)
    }
    fun cleanupAfterUpgrade(context: Context) {
        val current=pmVersion(context)
        val code=releaseCode(context)
        val settings=pref(context)
        if(code in 1..current) {
            apkFile(context).delete()
            File(apkFile(context).parentFile,"downloading.apk").delete()
            settings.edit().remove("release").remove("verifiedCode")
                .putInt("downloadPercent",-1).putBoolean("downloading",false)
                .putString("status","Đã cài bản cập nhật thành công; APK tạm đã được dọn.").apply()
        } else if (settings.getBoolean("downloading",false) && !activeTransfer) {
            // Only stale downloads are cleaned; reopening during an active download is safe.
            File(apkFile(context).parentFile,"downloading.apk").delete()
            settings.edit().putInt("downloadPercent",-1).putBoolean("downloading",false).apply()
        }
    }
    fun downloadPercent(context: Context): Int=pref(context).getInt("downloadPercent",-1)
    fun isDownloading(context: Context): Boolean=pref(context).getBoolean("downloading",false)
    fun stage(context: Context): String {
        if (isDeferred(context) || releaseCode(context)<=pmVersion(context)) return ""
        val p=pref(context)
        if (p.getBoolean("downloading",false)) return "downloading"
        if (p.getLong("verifiedCode",-1L)==releaseCode(context) && apkFile(context).isFile) return "ready"
        return "available"
    }
    private fun recordProgress(context: Context,percent: Int,callback: ((Int)->Unit)?) {
        val clamped=percent.coerceIn(0,100)
        val p=pref(context)
        if (p.getInt("downloadPercent",-1)!=clamped) {
            p.edit().putInt("downloadPercent",clamped)
                .putString("status","Đang tải cập nhật: "+clamped+"%").apply()
            callback?.invoke(clamped)
        }
    }
    fun source(context: Context): String =
        pref(context).getString("source", DEFAULT_FEED) ?: DEFAULT_FEED

    fun validSource(source: String): Boolean = try {
        val u = URL(source.trim())
        u.protocol == "https" && u.host.isNotBlank() && u.userInfo == null &&
            u.ref == null && (u.port == -1 || u.port == 443)
    } catch (_: Exception) { false }

    fun setSource(context: Context, value: String): Boolean {
        if (!validSource(value)) return false
        pref(context).edit().putString("source",value.trim())
            .remove("release").putString("status","Đã đổi nguồn. Chọn Kiểm tra ngay.")
            .apply()
        apkFile(context).delete()
        return true
    }

    fun status(context: Context) =
        pref(context).getString("status","Chưa kiểm tra cập nhật.") ?: "Chưa kiểm tra cập nhật."

    fun apkFile(context: Context): File =
        File(File(context.cacheDir, "updates").apply { mkdirs() }, "notifyvn-update.apk")

    fun schedule(context: Context): Boolean {
        // Never prevent app launch if Android rejects a background update job.
        return try {
            val mgr=context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler
                ?: error("JobScheduler không khả dụng.")
            if (!AppSettings.enabled(context,AUTO_CHECK)) {
                mgr.cancel(JOB_ID)
                true
            } else {
                // JobScheduler connectivity constraints require this normal manifest permission.
                check(context.checkSelfPermission(Manifest.permission.ACCESS_NETWORK_STATE)
                    ==PackageManager.PERMISSION_GRANTED) {
                    "Thiếu quyền ACCESS_NETWORK_STATE."
                }
                val job=JobInfo.Builder(JOB_ID,
                    android.content.ComponentName(context,UpdateJobService::class.java))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPersisted(true).setPeriodic(CHECK_INTERVAL).build()
                check(mgr.schedule(job)==JobScheduler.RESULT_SUCCESS) {
                    "Android từ chối lịch tự động cập nhật."
                }
                true
            }
        } catch(error: Exception) {
            CrashReporter.record(context,"update-scheduler",error)
            pref(context).edit().putString("status",
                "Không thể lên lịch cập nhật nền. Bạn vẫn có thể kiểm tra thủ công.").apply()
            false
        }
    }

    fun checkOnOpen(context: Context, callback: (UpdateResult) -> Unit) {
        if (!AppSettings.enabled(context,AUTO_CHECK)) return
        if (System.currentTimeMillis()-pref(context).getLong("lastCheck",0L)<CHECK_INTERVAL) return
        Thread { callback(check(context, auto=true)) }.start()
    }

    private fun sha256(file: File): String {
        val hash=MessageDigest.getInstance("SHA-256")
        file.inputStream().use { ins ->
            val block=ByteArray(32768)
            while (true) {
                val n=ins.read(block)
                if (n<0) break
                hash.update(block,0,n)
            }
        }
        return hash.digest().joinToString("") { "%02x".format(it) }
    }

    @Suppress("DEPRECATION")
    private fun certs(context: Context, path: String?): Set<String> {
        val pm=context.packageManager
        val flags=if (Build.VERSION.SDK_INT>=28)
            PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val info=if(path==null) pm.getPackageInfo(context.packageName,flags)
            else pm.getPackageArchiveInfo(path,flags)
        if (info==null || info.packageName!=context.packageName) return emptySet()
        val list=if (Build.VERSION.SDK_INT>=28) {
            val signing=info.signingInfo ?: return emptySet()
            if(signing.hasMultipleSigners()) signing.apkContentsSigners
            else signing.signingCertificateHistory
        } else info.signatures
        return list.orEmpty().map { sig ->
            MessageDigest.getInstance("SHA-256").digest(sig.toByteArray())
                .joinToString("") { "%02x".format(it) }
        }.toSet()
    }

    @Suppress("DEPRECATION")
    private fun verify(context: Context, file: File, code: Long, hash: String): Boolean {
        if (!file.isFile || file.length()<=0 || file.length()>MAX_BYTES ||
            !sha256(file).equals(hash,true)) return false
        val pm=context.packageManager
        val flags=if(Build.VERSION.SDK_INT>=28)
            PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val meta=pm.getPackageArchiveInfo(file.absolutePath,flags) ?: return false
        val version=if(Build.VERSION.SDK_INT>=28) meta.longVersionCode else meta.versionCode.toLong()
        val installed=certs(context,null)
        val candidate=certs(context,file.absolutePath)
        return meta.packageName==context.packageName && version==code &&
            installed.isNotEmpty() && installed.intersect(candidate).isNotEmpty()
    }

    fun ready(context: Context): Boolean = try {
        val meta=JSONObject(pref(context).getString("release","") ?: "")
        meta.getLong("versionCode")>pmVersion(context) &&
            verify(context,apkFile(context),meta.getLong("versionCode"),meta.getString("sha256"))
    } catch (_: Exception) { false }

    private fun request(url: URL): HttpsURLConnection {
        require(url.protocol=="https")
        val c=url.openConnection() as HttpsURLConnection
        c.instanceFollowRedirects=false
        c.connectTimeout=10000
        c.readTimeout=20000
        val response=c.responseCode
        if (response!=200) {
            c.disconnect()
            error("Máy chủ phản hồi HTTP "+response)
        }
        return c
    }

    @Suppress("DEPRECATION")
    @Synchronized
    fun check(context: Context, auto: Boolean=false, download: Boolean=false,
              onProgress: ((Int)->Unit)?=null): UpdateResult {
        val app=context.applicationContext
        if(download && !auto) pref(app).edit()
            .remove("deferredCode").remove("deferredUntil").apply()
        if(auto && !AppSettings.enabled(app,AUTO_CHECK)) return UpdateResult("Đã tắt tự kiểm tra.")
        try {
            val feed=source(app)
            require(validSource(feed)) { "Nguồn cập nhật yêu cầu HTTPS." }
            val feedUrl=URL(feed)
            val metaConn=request(feedUrl)
            val meta=try {
                metaConn.inputStream.bufferedReader().use { reader ->
                    val payload=reader.readText()
                    require(payload.length<=32768) { "Metadata quá lớn." }
                    JSONObject(payload)
                }
            } finally { metaConn.disconnect() }
            require(meta.optInt("schemaVersion")==1) { "Sai định dạng metadata." }
            require(meta.getString("packageName")==app.packageName) { "Không trùng tên gói." }
            val code=meta.getLong("versionCode")
            val version=meta.getString("versionName").take(60)
            val hash=meta.getString("sha256").lowercase()
            val length=meta.getLong("sizeBytes")
            require(Regex("[a-f0-9]{64}").matches(hash)) { "SHA256 không hợp lệ." }
            require(length in 1..MAX_BYTES) { "APK vượt dung lượng." }
            val apkUrl=URL(meta.getString("apkUrl"))
            require(apkUrl.protocol=="https" &&
                apkUrl.host.equals(feedUrl.host,true) &&
                apkUrl.port==feedUrl.port && apkUrl.userInfo==null) {
                "APK phải cùng nguồn HTTPS với metadata."
            }
            val current=pmVersion(app)
            val prefs=pref(app)
            prefs.edit().putLong("lastCheck",System.currentTimeMillis()).apply()
            if (code<=current) {
                apkFile(app).delete()
                prefs.edit().remove("release")
                    .putString("status","Đang dùng bản mới nhất ("+"hiện tại"+").").apply()
                return UpdateResult(status(app))
            }
            val previous=prefs.getString("release","") ?: ""
            val changedArtifact=runCatching {
                val old=JSONObject(previous)
                old.getLong("versionCode")!=code ||
                    !old.getString("sha256").equals(hash,true)
            }.getOrDefault(true)
            prefs.edit().putString("release",meta.toString()).apply()
            if(changedArtifact) {
                apkFile(app).delete()
                prefs.edit().remove("verifiedCode").remove("deferredCode")
                    .remove("deferredUntil").apply()
            }
            if(ready(app)) {
                prefs.edit().putLong("verifiedCode",code).apply()
                prefs.edit().putString("status","Đã tải bản "+version+", sẵn sàng cài.").apply()
                return UpdateResult(status(app),true)
            }
            if(auto && isDeferred(app)) {
                prefs.edit().putString("status","Đã hoãn bản cập nhật "+version).apply()
                return UpdateResult(status(app))
            }
            if(!download && !AppSettings.enabled(app,AUTO_DOWNLOAD)) {
                prefs.edit().putString("status","Có bản "+version+". Nhấn tải cập nhật.").apply()
                return UpdateResult(status(app))
            }
            val output=apkFile(app)
            activeTransfer=true
            prefs.edit().putBoolean("downloading",true).putInt("downloadPercent",0)
                .putLong("downloadStartedAt",System.currentTimeMillis()).apply()
            onProgress?.invoke(0)
            val temp=File(output.parentFile,"downloading.apk")
            temp.delete()
            val conn=request(apkUrl)
            try {
                val size=conn.contentLengthLong
                require(size<=0 || size==length) { "Kích thước không khớp." }
                var count=0L
                conn.inputStream.use { input ->
                    temp.outputStream().use { out ->
                        val block=ByteArray(32768)
                        while(true) {
                            val n=input.read(block)
                            if(n<0) break
                            count+=n
                            recordProgress(app,((count*100L)/length).toInt(),onProgress)
                            require(count<=length && count<=MAX_BYTES) { "Tải vượt kích thước." }
                            out.write(block,0,n)
                        }
                    }
                }
                require(count==length && verify(app,temp,code,hash)) {
                    "APK sai chữ ký, package, phiên bản hoặc mã băm."
                }
                require(temp.renameTo(output)) { "Không lưu được APK." }
            } finally { conn.disconnect();temp.delete() }
            prefs.edit().putBoolean("downloading",false).putInt("downloadPercent",100)
                .putLong("verifiedCode",code).apply()
            activeTransfer=false
            prefs.edit().putString("status","Đã tải bản "+version+", sẵn sàng cài.").apply()
            if(auto) notifyReady(app,version)
            return UpdateResult(status(app),true)
        } catch(ex: Exception) {
            activeTransfer=false
            pref(app).edit().putBoolean("downloading",false)
                .putInt("downloadPercent",-1).apply()
            val msg="Lỗi cập nhật: "+(ex.message ?: ex.javaClass.simpleName)
            pref(app).edit().putLong("lastCheck",
                System.currentTimeMillis()-CHECK_INTERVAL+30L*60*1000)
                .putString("status",msg.take(220)).apply()
            return UpdateResult(status(app))
        }
    }

    @Suppress("DEPRECATION")
    private fun pmVersion(context: Context): Long {
        val info=context.packageManager.getPackageInfo(context.packageName,0)
        return if(Build.VERSION.SDK_INT>=28) info.longVersionCode else info.versionCode.toLong()
    }

    private fun notifyReady(context: Context,version: String) {
        if(Build.VERSION.SDK_INT>=33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=
                PackageManager.PERMISSION_GRANTED) return
        val manager=context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(NotificationChannel(CHANNEL,"Cập nhật ứng dụng",
            NotificationManager.IMPORTANCE_DEFAULT))
        val action=Intent(context,MainActivity::class.java).putExtra("open_update",true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pending=PendingIntent.getActivity(context,281,action,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification=Notification.Builder(context,CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("Đã tải cập nhật "+version)
            .setContentText("Chạm để xác nhận cài bản mới. Dữ liệu vẫn được giữ lại.")
            .setAutoCancel(true).setContentIntent(pending).build()
        manager.notify(281,notification)
    }
}
