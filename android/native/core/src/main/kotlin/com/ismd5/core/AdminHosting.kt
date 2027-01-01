package com.ismd5.core

import kotlinx.serialization.json.*

internal val hostingScreens = setOf(AdminSection.NGINX_HOSTS,AdminSection.NGINX_RUNS,AdminSection.ZONES)
private val zoneIdPattern = Regex("[0-9a-f]{32}")

sealed interface HostingItem {
    data class Host(val name: String, val environment: String, val configured: Boolean): HostingItem
    data class Operation(val host: String, val instance: String, val action: String, val status: String, val at: String): HostingItem
    data class Zone(val id: String, val name: String, val readable: Boolean, val dns: Boolean,
        val cache: Boolean, val defense: Boolean): HostingItem
}
data class ZoneRow(val name: String, val kind: String, val ttl: Long?, val proxied: Boolean?, val at: String)
data class ZoneQuery(val zone: HostingItem.Zone, val history: Boolean, val page: Int = 1,
                     val term: String = "", val filter: String = "") {
    companion object {
        val records = listOf("","A","AAAA","CNAME","TXT","MX","NS","SRV","CAA")
        val actions = listOf("","queued","running","saved","ready","failed","unknown")
    }
}

internal fun NativeApi.hostingPage(section: AdminSection,page: Int,filter: DeskFilter): AdminContent {
    if (section == AdminSection.NGINX_RUNS) {
        val args = buildList {
            add("page" to page.toString())
            add("limit" to "20")
            if (filter.query.isNotBlank()) add("q" to filter.query.trim())
        }
        val result = request(section.path,extraQuery=args)
        val rows = result.items().map { AdminRow("","",hosting=HostingItem.Operation(it.display("host",80),
            it.display("instance",80),it.display("action",30),it.display("status",40),it.display("createdAt",40))) }
        if (rows.size > 20) throw ProtocolFailure()
        val total = result.number("total",rows.size.toLong())
        return AdminContent(listOf(AdminRow("total",total.toString())),rows,hasNext=rows.size == 20 && page*20 < total)
    }
    val rows = request(section.path).items().map {
        val value = when (section) {
            AdminSection.NGINX_HOSTS -> HostingItem.Host(it.display("label",120),it.display("environment",80),it.flag("configured"))
            AdminSection.ZONES -> HostingItem.Zone(it.text("id").takeIf(zoneIdPattern::matches) ?: throw ProtocolFailure(),
                it.display("name",253),it.flag("hasReader"),it.flag("dnsEnabled") && it.flag("hasDnsToken"),
                it.flag("cacheEnabled") && it.flag("hasCacheToken"),it.flag("defenseLinked"))
            else -> throw IllegalArgumentException()
        }
        AdminRow("","",hosting=value)
    }.filter {
        val term = filter.query.trim()
        when (val item = it.hosting) {
            is HostingItem.Host -> item.name.contains(term,true) || item.environment.contains(term,true)
            is HostingItem.Zone -> item.name.contains(term,true)
            else -> false
        }
    }
    return AdminContent(listOf(AdminRow("total",rows.size.toString())),rows.drop((page-1)*20).take(20),hasNext=page*20 < rows.size)
}

internal fun NativeApi.zonePage(section: AdminSection,content: AdminContent,query: ZoneQuery): DrillResult {
    val zone = query.zone
    require(section == AdminSection.ZONES && zoneIdPattern.matches(zone.id) && content.rows.count { it.hosting == zone } == 1)
    require(query.page in 1..10000 && query.term.length <= 100 && query.term.none(Char::isISOControl))
    require(query.history || zone.readable)
    require(query.filter in (if (query.history) ZoneQuery.actions else ZoneQuery.records))
    val args = buildList {
        add("page" to query.page.toString())
        add("perPage" to "10")
        if (query.term.isNotBlank()) add((if (query.history) "hostname" else "query") to query.term.trim())
        if (query.filter.isNotEmpty()) add((if (query.history) "state" else "type") to query.filter)
    }
    val path = section.path + "/" + zone.id + if (query.history) "/history" else "/records"
    val data = request(path,extraQuery=args)
    if (data.number("page") != query.page.toLong() || data.number("perPage") != 10L) throw ProtocolFailure()
    val rows = data.items().map {
        if (query.history) {
            if (it.text("zone") != zone.id) throw ProtocolFailure()
            ZoneRow(it.display("action",60),it.display("state",40),null,null,it.display("createdAt",40))
        } else {
            ZoneRow(it.display("name",253),it.display("type",20),it.amount("ttl"),
                (it["proxied"] as? JsonPrimitive)?.booleanOrNull,"")
        }
    }
    if (rows.size > 10) throw ProtocolFailure()
    val total = if (data["total"] == JsonNull) null else data.number("total",rows.size.toLong())
    return DrillResult.ZonePage(query,rows,rows.size == 10 && (total == null || query.page*10 < total))
}
