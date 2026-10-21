import java.security.MessageDigest

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.ismd5.agent"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ismd5.agent"
        minSdk = 30 // Android 11+: Shizuku can start by wireless debugging, no USB cable
        targetSdk = 35
        versionCode = 12
        versionName = "0.6.5"
    }

    buildFeatures { aidl = true }
    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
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

dependencies {
    implementation(files("libs/hev-socks5-tunnel-2.19.1.aar"))
    testImplementation("org.conscrypt:conscrypt-openjdk-uber:2.5.2")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    testImplementation("org.robolectric:robolectric:4.14.1")
    implementation("com.github.MuntashirAkon:libadb-android:3.1.1")
    implementation("org.conscrypt:conscrypt-android:2.5.3")
    implementation("org.bouncycastle:bcpkix-jdk15to18:1.81")
    implementation("dev.rikka.hidden:compat:4.3.3")
    compileOnly("dev.rikka.hidden:stub:4.3.3")
    implementation("androidx.core:core:1.13.1")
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
