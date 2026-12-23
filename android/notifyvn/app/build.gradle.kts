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
    buildFeatures { buildConfig = true }
    namespace = "com.ismd5.notifyvn"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.ismd5.notifyvn"
        minSdk = 26
        targetSdk = 35
        versionCode = 23
        versionName = "0.1.22"
        buildConfigField("String", "UPDATE_ORIGIN", "\"https://$updateHost\"")
    }
    buildTypes {
        release { isMinifyEnabled = false }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    testOptions {
        unitTests.isReturnDefaultValues = true
        unitTests.isIncludeAndroidResources = true
    }
}
dependencies {
    implementation("com.google.firebase:firebase-messaging:24.1.2")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.14.1")
}
