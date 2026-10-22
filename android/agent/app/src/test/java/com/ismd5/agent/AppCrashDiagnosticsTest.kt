package com.ismd5.agent

import org.junit.Assert.*
import org.junit.Test

class AppCrashDiagnosticsTest {
    @Test fun onlyTargetPackageAndTrace() {
        val raw = """
10-23 00:01:01  100  100 E AndroidRuntime: FATAL EXCEPTION: main
10-23 00:01:01  100  100 E AndroidRuntime: Process: com.example.other, PID: 100
10-23 00:01:01  100  100 E AndroidRuntime: java.lang.IllegalStateException: unrelated
10-23 00:01:02  200  200 E AndroidRuntime: FATAL EXCEPTION: main
10-23 00:01:02  200  200 E AndroidRuntime: Process: com.ismd5.notifyvn, PID: 200
10-23 00:01:02  200  200 E AndroidRuntime: java.lang.SecurityException: Audio focus
10-23 00:01:02  200  200 E AndroidRuntime: at com.ismd5.notifyvn.SpeechController.say(X.kt:8)
""".trimIndent()
        val result=AppCrashDiagnostics.extract("com.ismd5.notifyvn",raw)
        assertTrue(result.contains("Audio focus"))
        assertFalse(result.contains("unrelated"))
        assertFalse(result.contains("Process: com.example.other"))
    }
    @Test fun suffixProcessSupported() {
        assertTrue(AppCrashDiagnostics.extract("com.ismd5.notifyvn",
            "FATAL EXCEPTION\nProcess: com.ismd5.notifyvn:tts, PID: 1\njava.lang.Error")
            .contains("java.lang.Error"))
    }
    @Test fun separateCrashBlocksRemainIsolated() {
        val lines=listOf("FATAL EXCEPTION","Process: com.ismd5.notifyvn, PID: 21",
            "java.lang.IllegalStateException: crash target",
            "FATAL EXCEPTION","Process: com.other.app, PID: 22",
            "private user message")
        val result=AppCrashDiagnostics.extract("com.ismd5.notifyvn",lines.joinToString("\n"))
        assertTrue(result.contains("crash target"))
        assertFalse(result.contains("private user message"))
        assertFalse(result.contains("com.other.app"))
    }
    @Test fun cannotInjectCommands() {
        for (bad in listOf("com.app;id","com.app --user 0","/system/bin/sh","", "com app")) {
            assertThrows(IllegalArgumentException::class.java) {AppCrashDiagnostics.validatePackage(bad)}
        }
    }
    @Test fun unrelatedCrashesDoNotLeak() {
        val raw="FATAL EXCEPTION\nProcess: com.other.app, PID: 11\nprivate note"
        assertEquals("",AppCrashDiagnostics.extract("com.ismd5.notifyvn",raw))
    }
}
