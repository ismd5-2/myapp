package com.ismd5.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import android.net.Uri
import androidx.compose.runtime.*
import com.ismd5.core.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.util.UUID

// Compose keeps transient edits and image data in RAM only, scoped to this conversation.
data class TicketDraft(val category: TicketCategory? = null, val subject: String = "", val text: String = "",
                       val internal: Boolean = false, val photos: List<ByteArray> = emptyList()) {
    override fun toString() = "TicketDraft(redacted)"
}

internal fun decodePhoto(bytes: ByteArray, edge: Int = 1600): Bitmap {
    require(bytes.isNotEmpty() && bytes.size <= 10 * 1024 * 1024)
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    require(options.outMimeType in setOf("image/jpeg", "image/png", "image/webp"))
    require(options.outWidth in 1..8000 && options.outHeight in 1..8000 &&
        options.outWidth.toLong() * options.outHeight <= 16_000_000)
    options.inJustDecodeBounds = false
    while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize.coerceAtLeast(1) > edge)
        options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: error("Invalid image")
}

private fun readPhoto(context: Context, uri: Uri): ByteArray {
    require(uri.scheme == "content" && uri.authority != null && uri.authority != context.packageName + ".updates")
    val input = context.contentResolver.openInputStream(uri) ?: error("Image unavailable")
    val bytes = input.use {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(16384)
        while (true) {
            val n = it.read(buffer)
            if (n < 0) break
            require(out.size() + n <= 10 * 1024 * 1024)
            out.write(buffer, 0, n)
        }
        out.toByteArray()
    }
    val source = decodePhoto(bytes)
    val orientation = runCatching {
        ExifInterface(bytes.inputStream()).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    }.getOrDefault(1)
    val matrix = Matrix().apply {
        when (orientation) {
            2 -> setScale(-1f, 1f)
            3 -> setRotate(180f)
            4 -> setScale(1f, -1f)
            5 -> { setRotate(90f); postScale(-1f, 1f) }
            6 -> setRotate(90f)
            7 -> { setRotate(-90f); postScale(-1f, 1f) }
            8 -> setRotate(-90f)
        }
    }
    val adjusted = Bitmap.createBitmap(source, 0, 0, source.width, source.height, matrix, true)
    return try {
        val out = ByteArrayOutputStream()
        require(adjusted.compress(Bitmap.CompressFormat.JPEG, 90, out))
        out.toByteArray()
    } finally {
        if (adjusted !== source) adjusted.recycle()
        source.recycle()
    }
}

internal class TicketActions(
    private val api: NativeApi, private val read: () -> AuthUi, private val write: (AuthUi) -> Unit,
    private val active: (String) -> Boolean, private val foreground: () -> Boolean,
    private val operation: (suspend () -> Unit) -> Unit
) {
    private data class Selection(val owner: String, val staff: Boolean, val ticket: String?, val draft: TicketDraft)
    private var selection: Selection? = null
    private var chosen: Uri? = null
    var returned by mutableStateOf(false)
        private set
    private fun allowed(ui: AuthUi, user: SessionSnapshot.Verified, staff: Boolean) =
        if (staff) ui.screen == Screen.DASHBOARD && ui.adminSection == AdminSection.SUPPORT &&
            AdminSection.SUPPORT.permitted(user.admin)
        else ui.screen == Screen.SESSION && ui.portal in setOf(Portal.SUPPORT, Portal.NEW_TICKET)

    fun edit(draft: TicketDraft) {
        val ui = read()
        if (ui.busy || !foreground() || draft.photos.size > 5 ||
            (draft.internal && ui.thread?.staff != true)) return
        write(ui.copy(draft = draft))
    }
    fun prepare(): Boolean {
        val ui = read()
        val session = ui.session as? SessionSnapshot.Verified ?: return false
        val staff = ui.thread?.staff == true
        if (!foreground() || ui.busy || !allowed(ui, session, staff) || ui.draft.photos.size >= 5 ||
            ui.thread?.canReply != true && ui.portal != Portal.NEW_TICKET) return false
        selection = Selection(session.userId, staff, ui.thread?.id, ui.draft)
        return true
    }
    fun result(uri: Uri?) { chosen = uri; returned = true }
    fun reset() { selection = null; chosen = null; returned = false }

    // The picker can stop the Activity. Revalidate the session and fetch the ticket
    // again before bringing back a draft. A different account cannot inherit it.
    fun resume(context: Context) {
        val ui = read()
        if (!returned || ui.busy || !foreground() || !ui.connected) return
        val pending = selection
        val uri = chosen
        reset()
        val session = ui.session as? SessionSnapshot.Verified ?: return
        if (pending == null || session.userId != pending.owner || !allowed(ui, session, pending.staff) ||
            (pending.ticket == null) != (ui.portal == Portal.NEW_TICKET && ui.screen == Screen.SESSION)) return
        operation {
            val ticket = pending.ticket?.let { withContext(Dispatchers.IO) { api.thread(pending.staff, it) } }
            val photo = uri?.let {
                try { withContext(Dispatchers.IO) { readPhoto(context, it) } }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { null }
            }
            val photos = pending.draft.photos
            val valid = photo != null && photos.sumOf { it.size } + photo.size <= 10 * 1024 * 1024
            if (active(session.userId) && allowed(read(), session, pending.staff)) {
                write(read().copy(thread = ticket, draft = pending.draft.copy(photos = if (valid) photos + listOf(photo!!) else photos),
                    noticeId = if (uri != null && !valid) R.string.bad_photo else null))
            }
        }
    }

    fun send() {
        val ui = read()
        val session = ui.session as? SessionSnapshot.Verified ?: return
        val ticket = ui.thread
        val draft = ui.draft
        val staff = ticket?.staff == true
        if (!foreground() || ui.busy || !allowed(ui, session, staff) || draft.text.isBlank() ||
            draft.internal && !staff || ticket != null && !ticket.canReply) return
        if (ticket == null && (ui.portal != Portal.NEW_TICKET || draft.category == null ||
                ui.account.categories?.contains(draft.category) != true || draft.subject.isBlank())) return
        val key = UUID.randomUUID().toString()
        operation {
            val ids = mutableListOf<String>()
            for (image in draft.photos) {
                if (!active(session.userId) || !allowed(read(), session, staff)) return@operation
                ids.add(withContext(Dispatchers.IO) { api.uploadTicketImage(staff, image) })
            }
            if (!active(session.userId) || !allowed(read(), session, staff)) return@operation
            withContext(Dispatchers.IO) {
                if (ticket == null) api.createTicket(requireNotNull(draft.category), draft.subject, draft.text, key, ids)
                else api.reply(ticket, draft.text, draft.internal, ids, key)
            }
            if (active(session.userId) && allowed(read(), session, staff)) write(read().copy(
                portal = if (staff) ui.portal else Portal.SUPPORT, thread = null, draft = TicketDraft(),
                account = AccountUi(), adminContent = null, noticeId = R.string.account_saved))
        }
    }
    fun respond(stars: Int?) {
        val ui = read()
        val session = ui.session as? SessionSnapshot.Verified ?: return
        val ticket = ui.thread ?: return
        if (!foreground() || ui.busy || !allowed(ui, session, false) || ticket.staff) return
        operation {
            withContext(Dispatchers.IO) { api.respond(ticket, stars) }
            if (active(session.userId)) write(read().copy(thread = null, draft = TicketDraft(),
                account = AccountUi(), noticeId = R.string.account_saved))
        }
    }
    fun view(image: TicketImage) {
        val ui = read()
        val session = ui.session as? SessionSnapshot.Verified ?: return
        val ticket = ui.thread ?: return
        if (!foreground() || ui.busy || !allowed(ui, session, ticket.staff)) return
        operation {
            val bitmap = try { withContext(Dispatchers.IO) { decodePhoto(api.ticketImage(ticket, image)) } }
            catch (e: CancellationException) { throw e }
            catch (error: HttpFailure) { throw error }
            catch (_: Exception) { null }
            if (active(session.userId) && read().thread == ticket) write(read().copy(
                preview = bitmap, noticeId = if (bitmap == null) R.string.bad_photo else null))
        }
    }
    fun closePreview() { write(read().copy(preview = null)) }
}
