package com.ismd5.core

import java.net.URI
import kotlinx.serialization.json.*

data class UpdateManifest(
    val versionCode: Long,val versionName: String,val apkUrl: String,
    val sha256: String,val sizeBytes: Long
) {
    companion object {
        const val MAX_BYTES=200L*1024*1024
        fun parse(raw: String,packageName: String,feed: String): UpdateManifest {
            require(raw.toByteArray().size<=32768)
            val source=URI(feed)
            require(source.scheme=="https" && source.host!=null && source.rawUserInfo==null &&
                source.rawFragment==null && source.port in listOf(-1,443))
            val json=Json.parseToJsonElement(raw).jsonObject
            require(json.getValue("schemaVersion").jsonPrimitive.int==1)
            require(json.getValue("packageName").jsonPrimitive.content==packageName)
            val code=json.getValue("versionCode").jsonPrimitive.long
            val name=json.getValue("versionName").jsonPrimitive.content
            val url=json.getValue("apkUrl").jsonPrimitive.content
            val hash=json.getValue("sha256").jsonPrimitive.content.lowercase()
            val bytes=json.getValue("sizeBytes").jsonPrimitive.long
            val apk=URI(url)
            require(code>0 && name.length in 1..80 && name.none(Char::isISOControl))
            require(bytes in 1..MAX_BYTES && Regex("^[a-f0-9]{64}$").matches(hash))
            require(apk.scheme=="https" && apk.host.equals(source.host,true) &&
                apk.port==source.port && apk.rawUserInfo==null && apk.rawFragment==null &&
                apk.path.endsWith(".apk"))
            return UpdateManifest(code,name,url,hash,bytes)
        }
    }
}
