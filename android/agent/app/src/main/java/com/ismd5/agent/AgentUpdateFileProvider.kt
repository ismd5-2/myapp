package com.ismd5.agent

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.FileNotFoundException

/** Grants Android's package installer read-only access to a validated cached APK. */
class AgentUpdateFileProvider : ContentProvider() {
    private fun file(uri: Uri) = if(uri.path=="/update.apk")
        AgentUpdateManager.apkFile(requireNotNull(context)) else throw FileNotFoundException()
    override fun onCreate(): Boolean = true
    override fun getType(uri: Uri): String? =
        if(uri.path=="/update.apk") "application/vnd.android.package-archive" else null
    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if(mode!="r") throw FileNotFoundException()
        val apk=file(uri)
        if(!apk.isFile || !AgentUpdateManager.ready(requireNotNull(context))) throw FileNotFoundException()
        return ParcelFileDescriptor.open(apk,ParcelFileDescriptor.MODE_READ_ONLY)
    }
    override fun query(uri: Uri,projection: Array<out String>?,selection: String?,
        selectionArgs: Array<out String>?,sortOrder: String?): Cursor {
        val apk=file(uri)
        val columns=(projection?.toList() ?: listOf(OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE))
            .filter { it==OpenableColumns.DISPLAY_NAME || it==OpenableColumns.SIZE }
        return MatrixCursor(columns.toTypedArray()).apply {
            addRow(columns.map { if(it==OpenableColumns.SIZE) apk.length() else "android-agent-update.apk" })
        }
    }
    override fun insert(uri: Uri,values: ContentValues?): Uri? = null
    override fun delete(uri: Uri,selection: String?,selectionArgs: Array<out String>?): Int=0
    override fun update(uri: Uri,values: ContentValues?,selection: String?,
        selectionArgs: Array<out String>?): Int=0
}
