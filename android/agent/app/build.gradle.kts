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
        versionCode = 2
        versionName = "0.2.0"
    }

    buildFeatures { aidl = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core:1.13.1")
    implementation("dev.rikka.shizuku:api:13.1.5")
    implementation("dev.rikka.shizuku:provider:13.1.5")
    implementation("io.socket:socket.io-client:2.1.2") { exclude(group = "org.json", module = "json") }
}
