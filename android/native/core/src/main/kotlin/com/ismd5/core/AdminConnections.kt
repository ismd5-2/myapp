package com.ismd5.core

import kotlinx.serialization.json.*

enum class ChannelAction { VERIFY, START, STOP, PAUSE, RESUME, ENABLE, DISABLE }

private val botKey = Regex("[A-Za-z0-9_-]{24}")
private val clientKey = Regex("mcpc_[a-zA-Z0-9_-]{43}")
private val pauseKey = Regex("[0-9a-f]{64}")
private val fbSlot = Regex("personal(?:-[A-Za-z0-9_-]{24})?")
private val revisionKey = Regex("[A-Za-z0-9_-]{1,64}")
private val botSections = setOf(AdminSection.ZALO,AdminSection.TELEGRAM)

sealed interface AdminConnection {
    val name: String
    val section: AdminSection
    fun actions(access: AdminAccess): List<ChannelAction> = emptyList()

    data class Bot(override val name: String, override val section: AdminSection, val id: String,
                   val active: Boolean, val managed: Boolean, val mcp: Boolean, val used: Long,
                   val limit: Long?, val groups: Long, val tested: String) : AdminConnection {
        override fun actions(access: AdminAccess): List<ChannelAction> {
            val channel = section.name.lowercase()
            if (!active || !managed || !botKey.matches(id) || section !in botSections || !section.permitted(access) ||
                !access.can("$channel.write") || !access.can("$channel.bots.manage")) return emptyList()
            return listOf(ChannelAction.VERIFY)
        }
    }

    data class Client(override val name: String, val id: String, val tool: String, val managed: Boolean,
                      val enabled: Boolean, val paused: Boolean, val pauseId: String, val changed: Boolean,
                      val used: Long?, val limit: Long?, val calls: Long, val last: String, val until: String) : AdminConnection {
        override val section = AdminSection.MCP
        override fun actions(access: AdminAccess): List<ChannelAction> {
            if (!managed || !section.permitted(access) || !access.can("mcp.write") || !clientKey.matches(id)) return emptyList()
            if (!paused) return listOf(ChannelAction.PAUSE)
            if (!enabled || changed || !pauseKey.matches(pauseId)) return emptyList()
            return listOf(ChannelAction.RESUME)
        }
        override fun toString() = "Client(paused=$paused)"
    }

    data class Facebook(override val name: String, val channel: String, val slot: String, val revision: String,
                        val configured: Boolean, val managed: Boolean, val running: Boolean, val state: String,
                        val issue: Boolean, val notify: Boolean, val checked: String) : AdminConnection {
        override val section = AdminSection.FACEBOOK
        override fun actions(access: AdminAccess): List<ChannelAction> {
            if (!section.permitted(access) || !configured || !managed || channel != "personal" ||
                !fbSlot.matches(slot) || !botKey.matches(revision)) return emptyList()
            if (state in setOf("starting","checking")) return if (running) listOf(ChannelAction.STOP) else emptyList()
            return listOf(ChannelAction.VERIFY, if (running) ChannelAction.STOP else ChannelAction.START)
        }
    }

    data class Device(override val name: String, val blocked: Boolean, val connected: Boolean, val last: String) : AdminConnection {
        override val section = AdminSection.FCM
    }
    data class Event(override val name: String, val action: String, val ok: Boolean, val at: String) : AdminConnection {
        override val section = AdminSection.FCM
    }
}

data class PushConfig(val configured: Boolean, val enabled: Boolean, val valid: Boolean, val checked: String,
                      val devices: Long, val revision: String, val writable: Boolean) {
    fun actions(access: AdminAccess): List<ChannelAction> = buildList {
        if (!AdminSection.FCM.permitted(access) || !access.can("secrets.write") || !configured ||
            !writable || revision == "new" || !revisionKey.matches(revision)) return@buildList
        add(ChannelAction.VERIFY)
        if (enabled) add(ChannelAction.DISABLE) else if (valid) add(ChannelAction.ENABLE)
    }
}

private fun JsonObject.pushConfig() = PushConfig(flag("configured"),flag("enabled"),flag("checkedOk"),
    display("checkedAt",40),number("devices"),text("revision"),flag("canWrite"))

private fun JsonObject.connectionCode(field: String) = display(field,81).takeIf {
    it.matches(Regex("[a-zA-Z0-9_.-]{1,80}"))
}.orEmpty()

private fun JsonObject.channelRows(section: AdminSection): List<AdminConnection> = when (section) {
    AdminSection.ZALO, AdminSection.TELEGRAM -> items("bots").map {
        val id = it.text("id").takeIf(botKey::matches) ?: throw ProtocolFailure()
        AdminConnection.Bot(it.display("name",100),section,id,it.flag("active") && it.flag("verified"),
            flag("canManage"),it.flag("mcp"),it.number("used"),it.amount("limit"),it.number("groups"),it.display("tested",40))
    }
    AdminSection.MCP -> items("clients").map {
        val id = it.text("id").takeIf(clientKey::matches) ?: throw ProtocolFailure()
        AdminConnection.Client(it.display("name",100),id,it.connectionCode("tool"),flag("canManage"),
            flag("enabled"),it.flag("paused"),it.connectionCode("pauseId"),it.flag("originChanged"),
            it.amount("dailyUsed"),it.amount("perDay"),it.number("calls"),it.display("lastUsedAt",40),it.display("authorizedUntil",40))
    }
    AdminSection.FACEBOOK -> {
        val setup = obj("setup")
        setup.items("channels").map {
            val channel = it.text("channel").takeIf { value -> value in setOf("page","personal") } ?: throw ProtocolFailure()
            val managed = !setup.flag("external") && it["managed"] == JsonPrimitive(true)
            AdminConnection.Facebook(it.display("label",100),channel,it.connectionCode("slot"),
                setup.connectionCode("revision"),it.flag("configured"),managed,it["running"] == JsonPrimitive(true),
                it.connectionCode("state"),it["invalid"] == JsonPrimitive(true) ||
                    it.connectionCode("connectionIssue").isNotEmpty() || it.connectionCode("sessionIssue").isNotEmpty(),
                it["notify"] == JsonPrimitive(true),it.display("checkedAt",40).ifEmpty { it.display("sessionCheckedAt",40) })
        }
    }
    else -> throw IllegalArgumentException()
}

private fun AdminConnection.matchesFilter(filter: DeskFilter): Boolean {
    if (!name.contains(filter.query,true) && !(this is AdminConnection.Client && tool.contains(filter.query,true))) return false
    return when (filter.state) {
        "" -> true
        "active", "inactive" -> this is AdminConnection.Bot && active == (filter.state == "active")
        "quota" -> when (this) {
            is AdminConnection.Bot -> limit != null && limit > 0 && used >= limit
            is AdminConnection.Client -> limit != null && limit > 0 && used != null && used >= limit
            else -> false
        }
        "page", "personal" -> this is AdminConnection.Facebook && channel == filter.state
        "attention" -> this is AdminConnection.Facebook && (issue || !configured || state == "failed")
        "paused" -> this is AdminConnection.Client && paused
        "originChanged" -> this is AdminConnection.Client && changed
        else -> false
    }
}

internal fun NativeApi.connections(section: AdminSection, page: Int, filter: DeskFilter): AdminContent {
    val path = section.path
    if (section == AdminSection.FCM) {
        val config = request(path).pushConfig()
        val logs = filter.state == "logs"
        val query = buildList {
            add("page" to page.toString())
            add("limit" to "20")
            if (filter.query.isNotBlank()) add("q" to filter.query)
        }
        val data = request(path + if (logs) "/logs" else "/devices",extraQuery = query)
        val total = data.number("total")
        val entries = data.items()
        if (entries.size > 20) throw ProtocolFailure()
        val rows = entries.map {
            val item = if (logs) AdminConnection.Event(it.display("device",120),it.connectionCode("action"),
                it.flag("ok"),it.display("at",40))
            else AdminConnection.Device(it.display("label",120),it.flag("blocked"),it.flag("connected"),it.display("lastUsedAt",40))
            AdminRow(item.name,"",connection = item)
        }
        return AdminContent(listOf(AdminRow("total",total.toString())),rows,page*20 < total,fcm = config)
    }
    val data = if (section == AdminSection.FACEBOOK) request(path) else request(path,query = "view" to "summary")
    val items = data.channelRows(section).filter { it.matchesFilter(filter) }
    val rows = items.drop((page-1)*20).take(20).map { AdminRow(it.name,"",connection = it) }
    return AdminContent(listOf(AdminRow("total",items.size.toString())),rows,page*20 < items.size)
}

internal fun NativeApi.updateChannel(section: AdminSection, access: AdminAccess, page: AdminContent,
                                     command: AdminDrill.Connection): DrillResult {
    val item = command.item
    require(section == item.section && command.action in item.actions(access) && page.rows.count { it.connection == item } == 1)
    when (item) {
        is AdminConnection.Bot -> {
            val result = request(section.path + "/test",buildJsonObject { put("bot",item.id) })
            if (!result.flag("verified")) throw DeskChanged()
        }
        is AdminConnection.Client -> {
            val resume = command.action == ChannelAction.RESUME
            val path = section.path + "/clients/" + item.id + if (resume) "/resume" else "/pause"
            val result = request(path,buildJsonObject { if (resume) put("pauseId",item.pauseId) })
            if (result.text("id") != item.id || result.flag("paused") == resume) throw ProtocolFailure()
        }
        is AdminConnection.Facebook -> {
            val action = when (command.action) {
                ChannelAction.VERIFY -> "check"
                ChannelAction.START -> "start"
                ChannelAction.STOP -> "stop"
                else -> throw IllegalArgumentException()
            }
            val result = request(section.path,buildJsonObject {
                put("channel","personal")
                put("slot",item.slot)
                put("revision",item.revision)
                put("action",action)
            })
            if (result.text("channel") != "personal" || result.text("slot") != item.slot || !result.flag("configured"))
                throw ProtocolFailure()
        }
        else -> throw IllegalArgumentException()
    }
    return DrillResult.Updated
}

internal fun NativeApi.updatePush(section: AdminSection, access: AdminAccess, page: AdminContent,
                                  command: AdminDrill.Push): DrillResult {
    val config = command.config
    require(section == AdminSection.FCM && page.fcm == config && command.action in config.actions(access))
    val verify = command.action == ChannelAction.VERIFY
    val enabled = command.action == ChannelAction.ENABLE
    val result = request(section.path + if (verify) "/check" else "/state",buildJsonObject {
        put("revision",config.revision)
        if (!verify) put("enabled",enabled)
    },method = if (verify) "POST" else "PUT").pushConfig()
    if (result.revision == config.revision || (if (verify) !result.valid else result.enabled != enabled)) throw ProtocolFailure()
    return DrillResult.Updated
}
