package com.ismd5.core

import java.io.IOException
import kotlinx.serialization.json.*

internal val releaseSections = setOf(AdminSection.RELEASES,AdminSection.SMOKE,AdminSection.BALANCER,
    AdminSection.SMTP,AdminSection.MOBILE)
private val selectableProviders = setOf("google_oauth","facebook_oauth","recaptcha_v2","recaptcha_v3",
    "turnstile","telegram_otp","smtp","storage_s3","backup_offsite")
private val commitPattern = Regex("[0-9a-f]{40}")
private val certificate = Regex("(?:[0-9a-fA-F]{2}:){31}[0-9a-fA-F]{2}")
private val tokenPattern = Regex("[a-zA-Z0-9_.-]{1,90}")
private fun JsonObject.tag(key: String) = display(key,91).takeIf(tokenPattern::matches).orEmpty()
private fun JsonObject.sha(key: String) = tag(key).takeIf(commitPattern::matches).orEmpty()
private fun JsonObject.yes(key: String) = this[key] == JsonPrimitive(true)

data class ReleaseStatus(val section: AdminSection, val state: String, val version: String = "",
                         val commit: String = "", val at: String = "")

sealed interface ReleaseEntry {
    data class Build(val sha: String, val previous: String, val status: String, val at: String,
                     val run: Boolean, val current: Boolean) : ReleaseEntry
    data class Provider(val key: String, val state: String, val required: Boolean, val external: Boolean,
                        val at: String, val duration: Long?, val sha: String) : ReleaseEntry {
        fun canRun(access: AdminAccess) = required && !external && key in selectableProviders &&
            AdminSection.SMOKE.permitted(access) && access.can(if (key == "smtp") "email.write" else "system.write")
    }
    data class Node(val slot: String, val state: String, val linked: Boolean, val at: String, val sha: String,
                    val routed: Boolean? = null, val excluded: Boolean = false) : ReleaseEntry
    data class Mail(val source: String, val status: String, val at: String, val latency: Long?) : ReleaseEntry
    data class Mobile(val twaCertificates: Int, val links: Set<String>?, val credentials: Set<String>?) : ReleaseEntry {
        override fun toString() = "Mobile(twaCertificates=$twaCertificates)"
    }
}

private fun JsonArray.bindings(relation: String) = buildSet {
    for (item in this@bindings.filterIsInstance<JsonObject>()) {
        val target = item["target"] as? JsonObject ?: continue
        if (target["namespace"] != JsonPrimitive("android_app") ||
            target["package_name"] != JsonPrimitive("com.ismd5.app")) continue
        val relations = item["relation"] as? JsonArray ?: continue
        if (JsonPrimitive("delegate_permission/common." + relation) !in relations) continue
        for (value in (target["sha256_cert_fingerprints"] as? JsonArray).orEmpty()) {
            val fingerprint = (value as? JsonPrimitive)?.contentOrNull ?: continue
            if (certificate.matches(fingerprint)) add(fingerprint.replace(":","").lowercase())
        }
    }
}

private fun JsonObject.buildRows(commit: String) = listOf("history","runs").flatMap { field ->
    val run = field == "runs"
    items(field).map {
        val sha = it.sha("sha")
        val title = it.tag(if (run) "source" else "action")
        val state = it.tag("result").ifEmpty { it.tag("status") }
        AdminRow(title,sha,release = ReleaseEntry.Build(sha,it.sha("previousSha"),state,it.display("completedAt",40),
            run,sha.isNotEmpty() && sha == commit))
    }
}

private fun JsonObject.providerRows(commit: String) = items("providers").map {
    val evidence = it["evidence"] as? JsonObject
    val sha = evidence?.sha("releaseSha").orEmpty()
    val key = it.tag("id")
    val state = it.tag("status")
    val current = it.flag("fresh") && commit.isNotEmpty() && sha == commit
    AdminRow(it.display("label",96).ifBlank { key },key,release = ReleaseEntry.Provider(
        key,if (!current && state in setOf("pass","fail")) "stale" else state,it.flag("enabled"),
        it.yes("external"),evidence?.display("completedAt",40).orEmpty(),evidence?.amount("durationMs"),sha))
}

private fun JsonObject.nodeRows(): List<AdminRow> {
    val controller = obj("controller")
    val slots = controller.items("nodes")
    val observed = items("observed")
    val byId = observed.groupBy { it.tag("instanceId") }
    val nodes = obj("configuration").items("nodes")
    val bound = nodes.map { it.tag("instanceId") }.filter { it.isNotEmpty() }.toSet()
    fun entry(name: String, slot: String, linked: Boolean, sample: JsonObject?): AdminRow {
        val release = sample?.get("release") as? JsonObject
        val sha = release?.sha("releaseSha").orEmpty().ifEmpty { release?.sha("sha").orEmpty() }
        val route = slots.singleOrNull { slot.isNotBlank() && it.tag("id") == slot }
        val routed = if (controller.yes("controllerFresh")) (route?.get("routed") as? JsonPrimitive)?.booleanOrNull else null
        val commit = sha.ifEmpty { route?.sha("sha").orEmpty() }
        return AdminRow(name,commit,release = ReleaseEntry.Node(slot,sample?.tag("state").orEmpty(),linked,
            sample?.display("measuredAt",40).orEmpty(),commit,routed,route?.yes("excluded") == true))
    }
    return nodes.map {
        val id = it.tag("instanceId")
        val sample = if (id.isBlank()) null else byId[id]?.singleOrNull()
        entry(it.display("name",100),it.tag("slot"),sample != null,sample)
    } + slots.filter { slot -> nodes.none { it.tag("slot") == slot.tag("id") } }.map {
        entry(it.tag("id"),it.tag("id"),false,null)
    } + observed.filter { it.tag("instanceId") !in bound }.map {
        entry(it.display("label",100).ifEmpty { it.tag("instanceId") },"",false,it)
    }
}

private fun AdminRow.selected(filter: DeskFilter): Boolean {
    if (!title.contains(filter.query,true) && !detail.contains(filter.query,true)) return false
    return when (filter.state) {
        "" -> true
        "current" -> (release as? ReleaseEntry.Build)?.current == true
        "history","runs" -> release is ReleaseEntry.Build && release.run == (filter.state == "runs")
        "attention" -> when (release) {
            is ReleaseEntry.Provider -> release.required && release.state != "pass"
            is ReleaseEntry.Node -> !release.linked || release.state != "active" || release.routed == false || release.excluded
            else -> false
        }
        "required" -> release is ReleaseEntry.Provider && release.required
        "fail","stale" -> release is ReleaseEntry.Provider && release.state == filter.state
        "activeNode" -> release is ReleaseEntry.Node && release.state == "active"
        "unlinked" -> release is ReleaseEntry.Node && !release.linked
        else -> false
    }
}

internal fun NativeApi.releasePage(section: AdminSection, page: Int, cursor: String?, filter: DeskFilter): AdminContent {
    if (section == AdminSection.SMTP) {
        val result = request(section.path,extraQuery = listOfNotNull("limit" to "20",cursor?.let { "cursor" to it }))
        val items = result.items()
        val next = result["nextCursor"]?.takeUnless { it == JsonNull }?.let { result.id("nextCursor") }
        if (items.size > 20 || next != null && (cursor == next || items.lastOrNull()?.id("_id") != next)) throw ProtocolFailure()
        val rows = items.map { AdminRow("SMTP","",release = ReleaseEntry.Mail(it.tag("source"),it.tag("status"),
            it.display("checkedAt",40),it.amount("latencyMs"))) }
        return AdminContent(emptyList(),rows,next != null,nextCursor = next,releaseStatus = ReleaseStatus(section,""))
    }
    val data = request(section.path)
    val runtime = when (section) {
        AdminSection.RELEASES -> data.obj("runtime")
        AdminSection.SMOKE -> data.obj("release")
        AdminSection.MOBILE -> data.obj("currentRelease")
        else -> null
    }
    val sha = runtime?.sha("releaseSha").orEmpty()
    val state = when (section) {
        AdminSection.RELEASES -> data.tag("status")
        AdminSection.SMOKE -> {
            val enabled = data.items("providers").filter { it.flag("enabled") }
            val ready = data.flag("ready") && sha.isNotEmpty() && enabled.isNotEmpty() && enabled.all {
                it.tag("status") == "pass" && it.yes("fresh") && (it["evidence"] as? JsonObject)?.sha("releaseSha") == sha
            }
            if (ready) "ready" else "pending"
        }
        AdminSection.BALANCER -> with(data.obj("controller")) {
            when {
                !flag("available") -> "unavailable"
                !yes("configured") -> "not_configured"
                !yes("controllerFresh") -> "stale"
                else -> "available"
            }
        }
        else -> ""
    }
    val status = ReleaseStatus(section,state,runtime?.tag("coreVersion").orEmpty(),sha,data.display("checkedAt",40))
    val rows = when (section) {
        AdminSection.RELEASES -> data.buildRows(sha)
        AdminSection.SMOKE -> data.providerRows(sha)
        AdminSection.BALANCER -> data.nodeRows()
        AdminSection.MOBILE -> {
            val certs = data["fingerprints"] as? JsonArray ?: throw ProtocolFailure()
            val declarations = try { publicBindings() } catch (_: IOException) { null }
            val info = ReleaseEntry.Mobile(certs.size,declarations?.bindings("handle_all_urls"),declarations?.bindings("get_login_creds"))
            return AdminContent(emptyList(),listOf(AdminRow(data.tag("packageName"),"",release = info)),releaseStatus = status)
        }
        else -> throw IllegalArgumentException()
    }.filter { it.selected(filter) }
    return AdminContent(listOf(AdminRow("total",rows.size.toString())),rows.drop((page-1)*20).take(20),
        hasNext = page * 20 < rows.size,releaseStatus = status)
}

internal fun NativeApi.runReleaseCheck(section: AdminSection, access: AdminAccess, content: AdminContent,
                                        command: AdminDrill): DrillResult {
    val status = content.releaseStatus
    require(status != null && status.section == section)
    if (command is AdminDrill.CheckProvider) {
        val provider = command.provider
        require(section == AdminSection.SMOKE && provider.canRun(access) && status.commit.isNotBlank() &&
            content.rows.count { it.release == provider } == 1)
        val result = request(section.path + "/" + provider.key + "/run",buildJsonObject {})
        if (result.tag("provider") != provider.key || result.sha("releaseSha") != status.commit ||
            result.tag("status") != "pass") throw DeskChanged()
    } else {
        require(command == AdminDrill.CheckSmtp && section == AdminSection.SMTP && access.can("email.write"))
        request("/api/admin/system/health/smtp",buildJsonObject {}).obj("smtp").text("status")
    }
    return DrillResult.Updated
}
