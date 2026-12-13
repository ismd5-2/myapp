package com.ismd5.app

import android.content.Context
import android.content.pm.*
import android.net.Uri
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.*
import org.robolectric.annotation.Config
import java.net.URL
import java.io.ByteArrayInputStream
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34])
class NativeUpdatesTest {
    private val c: Context get()=RuntimeEnvironment.getApplication()
    private val bytes="fake-apk-content-for-transport-contract".toByteArray()
    private val digest get()=MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {"%02x".format(it)}
    private fun manifest(hash: String=digest)=
        """{"schemaVersion":1,"packageName":"com.ismd5.app","versionCode":13,"versionName":"0.5.1","apkUrl":"${BuildConfig.UPDATE_ORIGIN}/api/updates/native/ismd5-native-0.5.1-morphe-debug.apk","sha256":"$hash","sizeBytes":${bytes.size}}"""
    private class Connection(private val bytes: ByteArray): HttpsURLConnection(URL(NativeUpdateManager.FEED)) {
        var closed=false
        override fun connect() {}
        override fun disconnect() {closed=true}
        override fun usingProxy()=false
        override fun getInputStream()=ByteArrayInputStream(bytes)
        override fun getContentLengthLong()=bytes.size.toLong()
        override fun getCipherSuite()="TLS_FAKE_FIXTURE"
        override fun getLocalCertificates(): Array<java.security.cert.Certificate>?=null
        override fun getServerCertificates(): Array<java.security.cert.Certificate> =emptyArray()
    }
    @Before fun reset() {
        NativeUpdateManager.prefs(c).edit().clear().commit()
        NativeUpdateManager.apk(c).parentFile!!.deleteRecursively()
        val info=c.packageManager.getPackageInfo(c.packageName,PackageManager.GET_SIGNING_CERTIFICATES)
        info.setLongVersionCode(12)
        info.signingInfo=SigningInfo()
        Shadows.shadowOf(requireNotNull(info.signingInfo)).setSignatures(arrayOf(Signature("installed".toByteArray())))
        Shadows.shadowOf(c.packageManager).installPackage(info)
    }
    private fun archive(signature: String="installed",packageId: String=c.packageName) {
        val info=PackageInfo().apply {
            packageName=packageId;setLongVersionCode(13);signingInfo=SigningInfo()
        }
        Shadows.shadowOf(requireNotNull(info.signingInfo)).setSignatures(arrayOf(Signature(signature.toByteArray())))
        Shadows.shadowOf(c.packageManager).setPackageArchiveInfo(
            java.io.File(NativeUpdateManager.apk(c).parentFile,"update.part").absolutePath,info)
        Shadows.shadowOf(c.packageManager).setPackageArchiveInfo(NativeUpdateManager.apk(c).absolutePath,info)
    }
    @Test fun verifiedDownloadReportsBytesAndRejectsAnotherSigner() {
        val meta=Connection(manifest().toByteArray())
        NativeUpdateManager.check(c) {meta}
        assertEquals("available",NativeUpdateManager.state(c).phase)
        assertTrue(meta.closed)
        archive("wrong-signer")
        val transfer=Connection(bytes)
        NativeUpdateManager.download(c,{transfer}) {}
        assertEquals("error",NativeUpdateManager.state(c).phase)
        assertFalse(NativeUpdateManager.apk(c).exists())
        assertTrue(transfer.closed)
        archive()
        var percent=0
        NativeUpdateManager.download(c,{Connection(bytes)}) {percent=it}
        assertEquals("ready",NativeUpdateManager.state(c).phase)
        assertEquals(100,percent)
        assertEquals(bytes.size.toLong(),NativeUpdateManager.state(c).received)
        assertTrue(NativeUpdateManager.verified(c))
        NativeUpdateManager.apk(c).appendText("tampered")
        assertFalse(NativeUpdateManager.verified(c))
    }
    @Test fun closesOversizedMetadataAndDoesNotTrustAnInvalidHash() {
        val oversized=Connection(" ".repeat(32769).toByteArray())
        NativeUpdateManager.check(c) {oversized}
        assertEquals("error",NativeUpdateManager.state(c).phase)
        assertTrue(oversized.closed)
        NativeUpdateManager.check(c) {Connection(manifest("0".repeat(64)).toByteArray())}
        archive()
        NativeUpdateManager.download(c,{Connection(bytes)}) {}
        assertEquals("error",NativeUpdateManager.state(c).phase)
        assertFalse(NativeUpdateManager.verified(c))
    }
    @Test fun deferAndInterruptedTransferRecoveryPreserveTheRelease() {
        NativeUpdateManager.check(c) {Connection(manifest().toByteArray())}
        NativeUpdateManager.defer(c)
        assertTrue(NativeUpdateManager.state(c).deferred)
        val partial=java.io.File(NativeUpdateManager.apk(c).parentFile,"update.part")
        partial.writeText("unfinished")
        NativeUpdateManager.prefs(c).edit().putString("phase","downloading").commit()
        NativeUpdateManager.cleanup(c)
        assertEquals("available",NativeUpdateManager.state(c).phase)
        assertFalse(partial.exists())
        assertEquals(13L,NativeUpdateManager.state(c).release!!.versionCode)
    }
    @Test fun closingDownloadKeepsTransferAndRequiresExplicitInstallOnReopen() {
        NativeUpdateManager.check(c) {Connection(manifest().toByteArray())}
        val controller=NativeUpdateController(c)
        NativeUpdateManager.prefs(c).edit().putString("phase","downloading")
            .putLong("received",bytes.size/2L).commit()
        controller.refresh()
        controller.installAfterDownload=true
        controller.open()
        controller.close()
        assertFalse(controller.visible)
        assertFalse(controller.installAfterDownload)
        assertEquals("downloading",NativeUpdateManager.state(c).phase)
        assertEquals(bytes.size/2L,NativeUpdateManager.state(c).received)
        archive()
        NativeUpdateManager.download(c,{Connection(bytes)}) {}
        controller.refresh()
        controller.open()
        assertTrue(controller.visible)
        assertEquals("ready",controller.state.phase)
        assertFalse(controller.installAfterDownload)
        assertTrue(NativeUpdateManager.verified(c))
    }
    @Test fun providerRejectsWritesAndArbitraryPaths() {
        val provider=Robolectric.buildContentProvider(NativeUpdateFileProvider::class.java).create().get()
        assertThrows(java.io.FileNotFoundException::class.java) {
            provider.openFile(Uri.parse("content://com.ismd5.app.updates/update.apk"),"w")
        }
        assertThrows(java.io.FileNotFoundException::class.java) {
            provider.openFile(Uri.parse("content://com.ismd5.app.updates/other-file"),"r")
        }
    }
    @Test fun appearancePreferencesPersistAndInvalidInputDoesNotChangeThem() {
        val prefs=NativeAppearance(c)
        assertTrue(prefs.save("dark","#12Aa99"))
        assertEquals("dark",NativeAppearance(c).mode)
        assertEquals("#12AA99",NativeAppearance(c).accent)
        assertFalse(prefs.save("invalid","#123456"))
        assertFalse(prefs.save("light","garbage"))
        assertEquals("dark",NativeAppearance(c).mode)
    }
}
