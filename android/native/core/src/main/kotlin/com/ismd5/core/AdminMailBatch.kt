package com.ismd5.core

import kotlinx.serialization.json.*

val recipientStates = listOf("pending","running","sent","failed","unknown","expired","cancelled")
data class MailBatchSummary(val selected: Long,val skipped: Long,val total: Long,val prepared: Boolean,
                            val counts: Map<String,Long>)
data class MailRecipient(val id: String,val status: String,val attempts: Long,val updated: String) {
    fun permits(access: AdminAccess,retry: Boolean) = access.can("email.write") &&
        updated.isNotBlank() && if (retry) status=="failed" else status=="pending"
}

private fun batchPath(section: AdminSection,content: AdminContent,id: String): String {
    require(section==AdminSection.OUTBOX && objectId.matches(id) && content.rows.count {
        val item = it.activity
        item != null && item.id==id && item.section==section && item.batch
    }==1)
    return "/api/admin/email-batches/"+id
}

internal fun NativeApi.batchSummary(section: AdminSection,content: AdminContent,id: String): DrillResult {
    val result = request(batchPath(section,content,id)+"/summary")
    if (result.id("_id") != id) throw ProtocolFailure()
    val batch = result.obj("batch")
    val prepared = batch.flag("prepared")
    val counts = batch.obj("counts")
    val totals = recipientStates.associateWith { if (it in counts) counts.number(it) else 0L }
    val total = batch.number("total")
    val skipped = batch.number("skipped")
    val selected = batch.number("selected")
    if (counts.keys.any { it !in recipientStates } || prepared && totals.values.sum() != total)
        throw ProtocolFailure()
    return DrillResult.MailSummary(id,MailBatchSummary(selected,skipped,total,prepared,totals))
}

internal fun NativeApi.batchRecipients(section: AdminSection,content: AdminContent,
                                      query: AdminDrill.Recipients): DrillResult.Recipients {
    val path = batchPath(section,content,query.batch)
    require(query.page in 1..10000 && (query.state.isEmpty() || query.state in recipientStates) &&
        query.term.length <= 100 && query.term.none(Char::isISOControl))
    val data = request(path+"/recipients",extraQuery=buildList {
        add("page" to query.page.toString())
        add("limit" to "10")
        if (query.state.isNotEmpty()) add("status" to query.state)
        if (query.term.isNotBlank()) add("q" to query.term.trim())
    })
    val rows = data.items().map {
        val status = it.text("status")
        if (it.id("batchParent") != query.batch || status !in recipientStates ||
            query.state.isNotEmpty() && status != query.state) throw ProtocolFailure()
        MailRecipient(it.id("_id"),status,it.number("attempts"),it.display("updatedAt",40))
    }
    if (rows.size>10 || rows.distinctBy { it.id }.size != rows.size) throw ProtocolFailure()
    return DrillResult.Recipients(query,rows,data.number("total"))
}

internal fun NativeApi.changeRecipient(section: AdminSection,access: AdminAccess,content: AdminContent,
                                      command: AdminDrill.ChangeRecipient): DrillResult {
    val page = requireNotNull(content.drill as? DrillResult.Recipients)
    val row = command.row
    require(row.permits(access,command.retry) && page.rows.count { it==row }==1 && objectId.matches(row.id))
    val current = batchRecipients(section,content,page.query)
    if (current.rows.singleOrNull { it.id==row.id } != row) throw DeskChanged()
    val action = if (command.retry) "retry" else "cancel"
    val result = request(section.path+"/"+row.id+"/"+action,buildJsonObject {})
    if (result.id("_id") != row.id || result.id("batchParent") != page.query.batch ||
        result.text("status") != (if (command.retry) "pending" else "cancelled")) throw ProtocolFailure()
    return DrillResult.Updated
}
