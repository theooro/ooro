plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.kapt")
}

android {
    sourceSets["main"].java.srcDir(rootProject.file("../../packages/link-android/src/main/kotlin"))
    namespace = "com.ooro.deviceagent"
    compileSdk = 35
    defaultConfig {
        buildConfigField("boolean", "LINK_ENABLED", "false")
        applicationId = "com.ooro.deviceagent"
        minSdk = 26
        targetSdk = 35
        versionCode = project.findProperty("deviceVersionCode")?.toString()?.toIntOrNull() ?: 2
        versionName = project.findProperty("deviceVersionName")?.toString() ?: "0.1.1-rc.1"
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { buildConfig = true }
    val releaseApiUrl = (project.findProperty("deviceApiBaseUrl")?.toString() ?: System.getenv("OORO_DEVICE_API_URL"))?.trim()?.trimEnd('/').orEmpty()
    val signingStore = System.getenv("OORO_ANDROID_SIGNING_STORE_FILE")?.trim().orEmpty()
    val signingAlias = System.getenv("OORO_ANDROID_SIGNING_KEY_ALIAS")?.trim().orEmpty()
    val signingStorePassword = System.getenv("OORO_ANDROID_SIGNING_STORE_PASSWORD").orEmpty()
    val signingKeyPassword = System.getenv("OORO_ANDROID_SIGNING_KEY_PASSWORD").orEmpty()
    val releaseTaskRequested = gradle.startParameter.taskNames.any { it.contains("Release", ignoreCase = true) }
    if (releaseTaskRequested) {
        require(releaseApiUrl.startsWith("https://")) { "Release requires an HTTPS device API URL" }
        require(signingStore.isNotBlank() && signingAlias.isNotBlank() && signingStorePassword.isNotBlank() && signingKeyPassword.isNotBlank()) {
            "Release requires OORO_ANDROID_SIGNING_STORE_FILE, OORO_ANDROID_SIGNING_KEY_ALIAS, OORO_ANDROID_SIGNING_STORE_PASSWORD, and OORO_ANDROID_SIGNING_KEY_PASSWORD"
        }
        require(file(signingStore).isFile) { "Configured Android signing keystore does not exist" }
    }
    signingConfigs {
        create("ooroRelease") {
            if (signingStore.isNotBlank()) storeFile = file(signingStore)
            storePassword = signingStorePassword
            keyAlias = signingAlias
            keyPassword = signingKeyPassword
        }
    }
    buildTypes {
        debug {
            val apiUrl = (project.findProperty("deviceApiBaseUrl")?.toString() ?: System.getenv("OORO_DEVICE_API_URL") ?: "http://10.0.2.2:8080").trim().trimEnd('/')
            manifestPlaceholders["allowCleartext"] = true
            buildConfigField("String", "API_BASE_URL", "\"$apiUrl\"")
        }
        release {
            if (signingStore.isNotBlank()) signingConfig = signingConfigs.getByName("ooroRelease")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            manifestPlaceholders["allowCleartext"] = false
            buildConfigField("String", "API_BASE_URL", "\"$releaseApiUrl\"")
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("androidx.room:room-runtime:2.6.1")
    implementation("androidx.room:room-ktx:2.6.1")
    kapt("androidx.room:room-compiler:2.6.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
