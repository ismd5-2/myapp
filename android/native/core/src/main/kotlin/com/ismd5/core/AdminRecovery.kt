package com.ismd5.core

import kotlinx.serialization.json.*

internal val recoverySections = setOf(AdminSection.BACKUP_SPACE, AdminSection.POINTS, AdminSection.RECOVERY,
    AdminSection.CONTINUITY, AdminSection.DR_STATUS)

sealed interface RecoveryRecord {
    data class Space(val count: Long, val pinned: Long, val duplicate: Long, val bytes: Long, val unknown: Long,
        val free: Long, val used: Long, val days: Long?, val threshold: Long) : RecoveryRecord
    data class Point(val id: String, val full: Boolean?, val bytes: Long?, val saved: Long?, val depth: Long?) : RecoveryRecord
    data class Job(val id: String, val backup: String?, val state: String, val at: String, val scope: String) : RecoveryRecord
    data class Overview(val at: String, val latest: String?, val verified: String?, val offsite: String?,
        val copied: String?, val held: Boolean, val active: String?) : RecoveryRecord
    data class Readiness(val at: String, val hours: Long, val minutes: Long, val local: Boolean, val remote: Boolean,
        val blockers: List<String>, val state: String, val elapsed: Double?, val met: Boolean?) : RecoveryRecord
}

private val pointId = Regex("[0-9T.Z-]{10,64}")
private fun JsonObject.pointId(name: String) = text(name).takeIf(pointId::matches) ?: throw ProtocolFailure()
private fun JsonObject.optionalId(name: String) = if (get(name) == JsonNull) null else pointId(name)
private fun JsonObject.receipt(name: String) = if (get(name) == JsonNull) null else obj(name).pointId("id")
private fun JsonObject.bytes(name: String) = amount(name) ?: throw ProtocolFailure()
private fun JsonObject.safeState() = text("status").takeIf { it.matches(Regex("[a-z_]{1,40}")) } ?: throw ProtocolFailure()

private fun JsonObject.space(): RecoveryRecord.Space {
    val disk = obj("disk")
    val local = obj("local")
    val count = local.number("count")
    return RecoveryRecord.Space(count, local.number("pinned",0,count), local.number("duplicate",0,count),
        local.bytes("bytes"), local.number("unknown",0,count), disk.bytes("free"), disk.bytes("used"),
        if (get("daysLeft") == JsonNull) null else number("daysLeft"), disk.number("threshold",0,100))
}

private fun JsonObject.point(): RecoveryRecord.Point {
    val id = pointId("id")
    if (containsKey("damaged") && flag("damaged")) return RecoveryRecord.Point(id,null,null,null,null)
    val size = bytes("bytes")
    return RecoveryRecord.Point(id, flag("full"), size, number("saved",0,size), number("depth"))
}

private fun JsonObject.overview(): RecoveryRecord.Overview =
    RecoveryRecord.Overview(text("checkedAt"), optionalId("latest"), receipt("verified"), receipt("offsite"),
        receipt("lastCopy"), flag("dispatchHeld"), if (get("recovery") == JsonNull) null else obj("recovery").safeState())

private fun JsonObject.readiness(): RecoveryRecord.Readiness {
    val targets = obj("targets")
    val operations = obj("operations")
    val reasons = (operations["blockers"] as? JsonArray ?: throw ProtocolFailure()).map {
        (it as? JsonPrimitive)?.contentOrNull?.takeIf { key -> key.matches(Regex("[a-z_]{1,64}")) }
            ?: throw ProtocolFailure()
    }
    if (operations.text("state") != (if (reasons.isEmpty()) "ready" else "blocked")) throw ProtocolFailure()
    val rto = operations.obj("serviceRto")
    val state = rto.text("state")
    if (state !in setOf("measured", "lab", "unknown")) throw ProtocolFailure()
    val elapsed = if (state == "unknown") null else
        (rto["minutes"] as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() && it >= 0 } ?: throw ProtocolFailure()
    return RecoveryRecord.Readiness(text("checkedAt"), targets.number("rpoHours",1), targets.number("rtoMinutes",1),
        obj("local").flag("verifiedRpoMet"), obj("offsite").flag("rpoMet"), reasons, state, elapsed,
        if (elapsed == null) null else rto.flag("met"))
}

internal fun NativeApi.recoveryPage(section: AdminSection, page: Int, filter: DeskFilter): AdminContent {
    require(section.pageable || page == 1)
    val args = if (section == AdminSection.RECOVERY) buildList {
        add("page" to page.toString())
        add("limit" to "20")
        if (filter.query.isNotBlank()) add("q" to filter.query.trim())
    } else emptyList()
    val data = request(section.path, extraQuery = args)
    fun row(item: RecoveryRecord) = AdminRow("", "", recovery = item)
    fun single(item: RecoveryRecord) = AdminContent(emptyList(), listOf(row(item)))
    return when (section) {
        AdminSection.BACKUP_SPACE -> single(data.space())
        AdminSection.CONTINUITY -> single(data.overview())
        AdminSection.DR_STATUS -> single(data.readiness())
        AdminSection.POINTS -> {
            val points = data.items().map { it.point() }.filter {
                it.id.contains(filter.query.trim(),true) && when (filter.state) {
                    "damaged" -> it.full == null
                    "full" -> it.full == true
                    "delta" -> it.full == false
                    else -> true
                }
            }
            val rows = points.drop((page - 1) * 20).take(20).map { row(it) }
            AdminContent(listOf(AdminRow("total", points.size.toString())), rows, hasNext = page * 20 < points.size)
        }
        AdminSection.RECOVERY -> {
            val jobs = data.items()
            val total = data.number("total", jobs.size.toLong())
            if (jobs.size > 20) throw ProtocolFailure()
            val rows = jobs.map {
                val id = it.text("id").takeIf { value -> value.matches(Regex("[a-f0-9]{32}")) } ?: throw ProtocolFailure()
                val scope = it.display("scope",32).takeIf { value -> value.matches(Regex("[a-z_-]+")) }.orEmpty()
                row(RecoveryRecord.Job(id, if ("backupId" in it) it.optionalId("backupId") else null,
                    it.safeState(), it.display("createdAt",40), scope))
            }
            AdminContent(listOf(AdminRow("total",total.toString())),rows,hasNext = rows.size == 20 && page * 20 < total)
        }
        else -> throw IllegalArgumentException()
    }
}
