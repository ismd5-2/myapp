import java.security.MessageDigest
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import java.util.zip.ZipEntry

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val updateHost = providers.gradleProperty("ISMD5_UPDATE_HOST")
    .orElse(providers.environmentVariable("ISMD5_UPDATE_HOST").filter { it.isNotBlank() })
    .orElse(providers.gradleProperty("defaultUpdateHost")).get().lowercase()
require(updateHost.length <= 253 && Regex("""(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}""").matches(updateHost)) {
    "ISMD5_UPDATE_HOST must be a DNS host without a scheme, port or path"
}

android {
    buildFeatures { buildConfig = true; aidl = true }
    namespace = "com.ismd5.agent"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ismd5.agent"
        minSdk = 30 // Android 11+: Shizuku can start by wireless debugging, no USB cable
        targetSdk = 35
        versionCode = 28
        versionName = "0.6.21"
        buildConfigField("String", "UPDATE_ORIGIN", "\"https://$updateHost\"")
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            // Release each class's Robolectric native-library temp files before the next class.
            it.forkEvery = 1L
            // OpenJDK Conscrypt 2.5.2 uses InetAddress internals for accepted TLS sockets on JDK17.
            // This is test-JVM-only; the APK keeps Android Conscrypt and no hidden-API exemption.
            it.jvmArgs("--add-opens=java.base/java.net=ALL-UNNAMED")
            it.testLogging.exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
        }
    }
    packaging { resources.excludes += "META-INF/versions/9/OSGI-INF/MANIFEST.MF" }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

// Keep upstream native/pairing classes; compile the narrowly patched AdbConnection from source.
// Pinned AAR checksum and exactly-two class removal prevent silently shipping duplicate/stale classes.
val adbUpstream by configurations.creating { isTransitive = false }
val patchedAdb = layout.buildDirectory.file("patched-adb/libadb-android-3.1.1.aar")
val patchAdbConnection by tasks.registering {
    inputs.files(adbUpstream)
    outputs.file(patchedAdb)
    doLast {
        val original = adbUpstream.singleFile.readBytes()
        val digest = MessageDigest.getInstance("SHA-256").digest(original).joinToString("") { "%02x".format(it) }
        check(digest == "e6fcb495a20a507ca4a125afc9c554e838a84b3a15fbcc29f7deafd0f88bbb58") { "libadb upstream checksum mismatch" }
        var removed = 0
        fun archive(bytes: ByteArray, classes: Boolean): ByteArray {
            val result = ByteArrayOutputStream()
            ZipOutputStream(result).use { output ->
                ZipInputStream(ByteArrayInputStream(bytes)).use { input ->
                    while (true) {
                        val entry = input.nextEntry ?: break
                        val content = input.readBytes()
                        if (classes && (entry.name == "io/github/muntashirakon/adb/AdbConnection.class" || entry.name == "io/github/muntashirakon/adb/AdbConnection" + '$' + "Builder.class")) { removed++; continue }
                        output.putNextEntry(ZipEntry(entry.name).apply { time = 0 })
                        output.write(if (!classes && entry.name == "classes.jar") archive(content, true) else content)
                        output.closeEntry()
                    }
                }
            }
            return result.toByteArray()
        }
        val output = archive(original, false)
        check(removed == 2) { "Expected upstream AdbConnection and nested Builder classes" }
        patchedAdb.get().asFile.apply { parentFile.mkdirs(); writeBytes(output) }
    }
}

dependencies {
    implementation(files("libs/hev-socks5-tunnel-2.19.1.aar"))
    testImplementation("org.conscrypt:conscrypt-openjdk-uber:2.5.2")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("com.squareup.okhttp3:okhttp-tls:4.12.0")
    testImplementation("org.robolectric:robolectric:4.14.1")
    adbUpstream("com.github.MuntashirAkon:libadb-android:3.1.1@aar")
    implementation(files(patchAdbConnection))
    implementation("androidx.annotation:annotation:1.9.1")
    implementation("com.github.MuntashirAkon.spake2-java:spake2-android:2.2.1")
    implementation("org.conscrypt:conscrypt-android:2.5.3")
    implementation("org.bouncycastle:bcpkix-jdk15to18:1.81")
    implementation("dev.rikka.hidden:compat:4.3.3")
    compileOnly("dev.rikka.hidden:stub:4.3.3")
    implementation("androidx.core:core:1.13.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Bundled Latin recognizer supports Vietnamese; works without network/model downloads.
    implementation("com.google.mlkit:text-recognition:16.0.1")
    implementation("dev.rikka.shizuku:api:13.1.5")
    implementation("dev.rikka.shizuku:provider:13.1.5")
    implementation("io.socket:socket.io-client:2.1.2") { exclude(group = "org.json", module = "json") }
}


val verifyInspectorTunnel by tasks.registering {
    val archive = layout.projectDirectory.file("libs/hev-socks5-tunnel-2.19.1.aar")
    inputs.file(archive)
    doLast {
        val digest = MessageDigest.getInstance("SHA-256").digest(archive.asFile.readBytes()).joinToString("") { "%02x".format(it) }
        check(digest == "107958f7a07051386248ba8dba778b63d8dcefdfb2c3665b0ee9a8c93de5f6ca") { "Inspector native dependency checksum mismatch" }
    }
}
tasks.named("preBuild") { dependsOn(verifyInspectorTunnel) }

// Robolectric runs on a Linux JVM; ship Android Conscrypt only in the APK.
configurations.matching { it.name.endsWith("UnitTestRuntimeClasspath") }.configureEach {
    exclude(group = "org.conscrypt", module = "conscrypt-android")
    // Robolectric brings a second BC artifact family; use the same BC 1.81 family as the APK.
    exclude(group = "org.bouncycastle", module = "bcprov-jdk18on")
    exclude(group = "org.bouncycastle", module = "bcpkix-jdk18on")
    exclude(group = "org.bouncycastle", module = "bcutil-jdk18on")
}
