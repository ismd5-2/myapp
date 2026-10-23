package com.ismd5.agent

import android.os.Process
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Created by Shizuku as UID 2000 (adb shell). No Accessibility or root needed.
 * This class is a Binder UserService, NOT an Android Service component.
 */
class UiShellService : IUiShell.Stub() {
    override fun shellUid(): Int = Process.myUid()

    override fun selectAgentIme():String=error("IME_SWITCH_DISABLED")

    override fun diagnoseApp(packageName: String): String {
        checkShell()
        AppCrashDiagnostics.validatePackage(packageName)
        val installed = tryRun(listOf("/system/bin/pm", "path", packageName)).startsWith("package:")
        check(installed) { "APP_NOT_INSTALLED" }
        val processIds = tryRun(listOf("/system/bin/pidof", packageName))
        // Shell UID can read Android's crash log buffer; no persistent log collection.
        val raw = runFileBacked(listOf("/system/bin/logcat", "-d", "-b", "crash",
            "-t", "600", "-v", "threadtime"), 8)
        return org.json.JSONObject()
            .put("packageName",packageName)
            .put("running",processIds.isNotBlank())
            .put("log",AppCrashDiagnostics.extract(packageName,raw))
            .toString()
    }

    override fun launchApp(packageName: String): String {
        checkShell()
        AppCrashDiagnostics.validatePackage(packageName)
        val installed = tryRun(listOf("/system/bin/pm", "path", packageName)).startsWith("package:")
        check(installed) { "APP_NOT_INSTALLED" }
        // Only launch the installed launcher app; no arbitrary shell command or intent extras.
        val output = runFileBacked(listOf("/system/bin/monkey", "-p", packageName,
            "-c", "android.intent.category.LAUNCHER", "1"), 12)
        check(!output.contains("No activities found") && !output.contains("Events injected: 0")) {
            "APP_LAUNCH_FAILED"
        }
        return org.json.JSONObject().put("packageName",packageName).put("launched",true).toString()
    }

    private fun tryRun(argv: List<String>): String =
        runCatching { run(argv, 4) }.getOrDefault("")

    private fun runFileBacked(argv: List<String>, timeoutSeconds: Long): String {
        val file=File.createTempFile("agent-app-diagnostics-", ".log", File("/data/local/tmp"))
        try {
            val process=ProcessBuilder(argv).redirectErrorStream(true)
                .redirectOutput(file).start()
            try {
                if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
                    process.destroyForcibly()
                    throw IOException("APP_DIAGNOSTICS_TIMEOUT")
                }
                check(process.exitValue()==0) { "APP_DIAGNOSTICS_FAILED" }
                return file.readText(Charsets.UTF_8).takeLast(160_000)
            } finally { process.destroy() }
        } finally { file.delete() }
    }

    override fun dumpUi(): String {
        checkShell()
        val file = File("/data/local/tmp/uiagent-${Process.myPid()}.xml")
        try {
            val result = run(listOf("/system/bin/uiautomator", "dump", file.absolutePath), 15)
            if (result.isNotBlank() && !file.exists()) throw IOException("UIAutomator: $result")
            if (!file.isFile) throw IOException("UI dump unavailable: $result")
            if (file.length() > 700_000L) throw IOException("UI tree too large for Binder response")
            val xml = file.readText(Charsets.UTF_8)
            if (!xml.contains("<hierarchy")) throw IOException("Invalid UIAutomator XML: $result")
            return xml
        } finally {
            file.delete()
        }
    }

    override fun capture(): String {
        checkShell()
        val file = File("/data/local/tmp/uiagent-screen-${Process.myPid()}.png")
        try {
            run(listOf("/system/bin/screencap", "-p", file.absolutePath), 8)
            check(file.length() in 1..32_000_000) { "Capture unavailable" }
            val original = android.graphics.BitmapFactory.decodeFile(file.absolutePath) ?: error("Capture unavailable")
            try {
                val width = minOf(480, original.width)
                val height = (original.height.toLong() * width / original.width).toInt()
                val scaled = android.graphics.Bitmap.createScaledBitmap(original, width, height, true)
                try {
                    val bytes = java.io.ByteArrayOutputStream()
                    for (quality in listOf(55, 35, 20, 10)) {
                        bytes.reset(); scaled.compress(android.graphics.Bitmap.CompressFormat.JPEG, quality, bytes)
                        if (bytes.size() < 65000) break
                    }
                    check(bytes.size() < 65000) { "Frame too large" }
                    return org.json.JSONObject().put("jpeg", android.util.Base64.encodeToString(bytes.toByteArray(), android.util.Base64.NO_WRAP))
                        .put("width", width).put("height", height).put("screenWidth", original.width).put("screenHeight", original.height).toString()
                } finally { if (scaled !== original) scaled.recycle() }
            } finally { original.recycle() }
        } finally { file.delete() }
    }

    override fun captureForOcr(): String {
        checkShell()
        val file = File("/data/local/tmp/uiagent-ocr-${Process.myPid()}.png")
        try {
            run(listOf("/system/bin/screencap", "-p", file.absolutePath), 8)
            check(file.length() in 1..32_000_000) { "CAPTURE_UNAVAILABLE" }
            val bitmap = android.graphics.BitmapFactory.decodeFile(file.absolutePath) ?: error("CAPTURE_UNAVAILABLE")
            try { return FrameEncoder.encodeForOcr(bitmap) }
            finally { bitmap.recycle() }
        } finally { file.delete() }
    }

    override fun tap(x: Int, y: Int): String {
        checkShell()
        require(x in 0..12000 && y in 0..12000) { "Invalid tap coordinates" }
        return run(listOf("/system/bin/input", "tap", "$x", "$y"))
    }

    override fun swipe(x1: Int, y1: Int, x2: Int, y2: Int, durationMs: Int): String {
        checkShell()
        require(listOf(x1, y1, x2, y2).all { it in 0..12000 }) { "Invalid swipe coordinates" }
        require(durationMs in 100..3000) { "Invalid swipe duration" }
        return run(listOf("/system/bin/input", "swipe", "$x1", "$y1", "$x2", "$y2", "$durationMs"))
    }

    override fun keyEvent(keyCode: Int): String {
        checkShell()
        require(keyCode == 3 || keyCode == 4 || keyCode == 187) { "Only HOME/BACK/RECENT are allowed" }
        return run(listOf("/system/bin/input", "keyevent", "$keyCode"))
    }

    private fun checkShell() {
        val caller=android.os.Binder.getCallingUid()
        val owner=EmbeddedShellMain.ownerUid
        check(owner<0 || caller==owner || caller==Process.myUid()) {"Agent UID only"}
        check(Process.myUid() == 2000) { "Expected ADB shell (UID 2000). No root-mode execution." }
    }

    private fun run(argv: List<String>, timeoutSeconds: Long = 5L): String {
        val process = ProcessBuilder(argv)
            .redirectErrorStream(true)
            .start()
        return try {
            if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
                process.destroyForcibly()
                throw IOException("Command timed out")
            }
            // Output is small; XML dump is read from a separate file.
            val output = process.inputStream.bufferedReader().use { it.readText().take(2000) }
            if (process.exitValue() != 0) throw IOException("Command failed (${process.exitValue()}): $output")
            output.trim()
        } finally {
            process.destroy()
        }
    }

    override fun destroy() {checkShell();System.exit(0)}
}
