package com.ismd5.core

import java.net.URI
import kotlinx.serialization.json.*

data class UpdateManifest(
    val versionCode: Long,val versionName: String,val apkUrl: String,
    val sha256: String,val sizeBytes: Long,
    val notes: String="",
    val changes: Map<String,List<String>> = emptyMap(),
    val history: List<Pair<String,String>> = emptyList()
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
            // Release notes are optional; strictly bound untrusted feed strings.
            val notes=json["notes"]?.jsonPrimitive?.content?.take(1600).orEmpty()
            val categories=mapOf("features" to "Mới","fixes" to "Sửa lỗi",
                "improvements" to "Tối ưu hóa")
            val changes=mutableMapOf<String,List<String>>()
            val changeObject=json["changes"] as? JsonObject
            for(key in categories.keys) {
                val raw=changeObject?.get(key) as? JsonArray ?: continue
                require(raw.size<=20) {"Too many changelog entries"}
                changes[key]=raw.map { item ->
                    val line=item.jsonPrimitive.content
                    require(line.length<=240 && line.none(Char::isISOControl))
                    line
                }
            }
            val historyRaw=json["history"] as? JsonArray
            require(historyRaw==null || historyRaw.size<=12)
            val history=historyRaw?.map { entry ->
                val row=entry.jsonObject
                val version=row.getValue("versionName").jsonPrimitive.content
                val date=row["date"]?.jsonPrimitive?.content.orEmpty()
                require(version.length in 1..80 && date.length<=48)
                version to date
            }.orEmpty()
            return UpdateManifest(code,name,url,hash,bytes,notes,changes,history)
        }
    }
}
