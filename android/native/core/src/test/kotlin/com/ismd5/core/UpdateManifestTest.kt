package com.ismd5.core

import org.junit.Assert.*
import org.junit.Test

class UpdateManifestTest {
    private val feed="https://updates.example.org/api/updates/native/latest.json"
    private val valid="""{"schemaVersion":1,"packageName":"com.ismd5.app","versionCode":13,"versionName":"0.5.1","apkUrl":"https://updates.example.org/api/updates/native/ismd5-native-0.5.1-morphe-debug.apk","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sizeBytes":123456}"""
    @Test fun acceptsOnlyTheIntendedPackageAndOrigin() {
        val parsed=UpdateManifest.parse(valid,"com.ismd5.app",feed)
        assertEquals(13L,parsed.versionCode)
        assertEquals(123456L,parsed.sizeBytes)
        assertThrows(IllegalArgumentException::class.java) {UpdateManifest.parse(valid,"com.other.app",feed)}
        assertThrows(IllegalArgumentException::class.java) {
            UpdateManifest.parse(valid.replace("https://updates.example.org/api/updates/native/ismd5","https://evil.example/ismd5"),"com.ismd5.app",feed)
        }
    }
    @Test fun refusesUnsafeUrlsAndDowngradeOrInvalidMetadata() {
        val edits=listOf(
            valid.replace("\"versionCode\":13","\"versionCode\":0"),
            valid.replace("\"sizeBytes\":123456","\"sizeBytes\":209715201"),
            valid.replace("a".repeat(64),"badhash"),
            valid.replace("https://updates.example.org/api/updates/native/ismd5","http://updates.example.org/api/updates/native/ismd5"),
            valid.replace("https://updates.example.org/api/updates/native/ismd5","https://user:password@updates.example.org/api/updates/native/ismd5"),
            valid.replace(".apk\"", ".apk#fragment\""))
        for(raw in edits) assertThrows(IllegalArgumentException::class.java) {
            UpdateManifest.parse(raw,"com.ismd5.app",feed)
        }
        assertThrows(IllegalArgumentException::class.java) {
            UpdateManifest.parse(valid,"com.ismd5.app","http://updates.example.org/latest.json")
        }
    }
    @Test fun parsesOptionalMorpheReleaseNotesAndHistorySafely() {
        val metadata=valid.dropLast(1) + """,
            "notes":"Đã bổ sung giao diện cập nhật",
            "changes":{"features":["Vòng tiến trình tải"],"fixes":["Giữ xác minh APK"],
                "improvements":["Hiển thị dung lượng"]},
            "history":[{"versionName":"0.5.1-Morphe","date":"23/10/2026"}]
        }"""
        val release=UpdateManifest.parse(metadata,"com.ismd5.app",feed)
        assertEquals("Đã bổ sung giao diện cập nhật",release.notes)
        assertEquals(listOf("Vòng tiến trình tải"),release.changes["features"])
        assertEquals(1,release.history.size)
        assertEquals("0.5.1-Morphe",release.history[0].first)
        assertThrows(IllegalArgumentException::class.java) {
            UpdateManifest.parse(metadata.replace("Vòng tiến trình tải","X".repeat(241)),
                "com.ismd5.app",feed)
        }
    }
    @Test fun boundsUntrustedMetadataBeforeParsing() {
        assertThrows(IllegalArgumentException::class.java) {
            UpdateManifest.parse(" ".repeat(32769),"com.ismd5.app",feed)
        }
    }
}
