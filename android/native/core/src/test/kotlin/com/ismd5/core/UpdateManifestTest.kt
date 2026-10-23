package com.ismd5.core

import org.junit.Assert.*
import org.junit.Test

class UpdateManifestTest {
    private val feed="https://test.quangit.pro/api/updates/native/latest.json"
    private val valid="""{"schemaVersion":1,"packageName":"com.ismd5.app","versionCode":13,"versionName":"0.5.1","apkUrl":"https://test.quangit.pro/api/updates/native/ismd5-native-0.5.1-morphe-debug.apk","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sizeBytes":123456}"""
    @Test fun acceptsOnlyTheIntendedPackageAndOrigin() {
        val parsed=UpdateManifest.parse(valid,"com.ismd5.app",feed)
        assertEquals(13L,parsed.versionCode)
        assertEquals(123456L,parsed.sizeBytes)
        assertThrows(IllegalArgumentException::class.java) {UpdateManifest.parse(valid,"com.other.app",feed)}
        assertThrows(IllegalArgumentException::class.java) {
            UpdateManifest.parse(valid.replace("https://test.quangit.pro/api/updates/native/ismd5","https://evil.example/ismd5"),"com.ismd5.app",feed)
        }
    }
    @Test fun refusesUnsafeUrlsAndDowngradeOrInvalidMetadata() {
        val edits=listOf(
            valid.replace("\"versionCode\":13","\"versionCode\":0"),
            valid.replace("\"sizeBytes\":123456","\"sizeBytes\":209715201"),
            valid.replace("a".repeat(64),"badhash"),
            valid.replace("https://test.quangit.pro/api/updates/native/ismd5","http://test.quangit.pro/api/updates/native/ismd5"),
            valid.replace("https://test.quangit.pro/api/updates/native/ismd5","https://user:password@test.quangit.pro/api/updates/native/ismd5"),
            valid.replace(".apk\"", ".apk#fragment\""))
        for(raw in edits) assertThrows(IllegalArgumentException::class.java) {
            UpdateManifest.parse(raw,"com.ismd5.app",feed)
        }
        assertThrows(IllegalArgumentException::class.java) {
            UpdateManifest.parse(valid,"com.ismd5.app","http://test.quangit.pro/latest.json")
        }
    }
    @Test fun boundsUntrustedMetadataBeforeParsing() {
        assertThrows(IllegalArgumentException::class.java) {
            UpdateManifest.parse(" ".repeat(32769),"com.ismd5.app",feed)
        }
    }
}
