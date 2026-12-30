plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.kapt")
}

kapt { correctErrorTypes = true }

android {
    sourceSets["main"].java.srcDir(rootProject.file("../../packages/link-android/src/main/kotlin"))
    namespace = "com.ooro.screenplayer"; compileSdk = 35
    sourceSets["test"].resources.srcDir("../../../packages/shared-types/fixtures")
    defaultConfig { buildConfigField("boolean", "PULSE_ENABLED", "false"); buildConfigField("boolean", "LINK_ENABLED", "false"); applicationId = "com.ooro.screenplayer"; minSdk = 26; targetSdk = 35; versionCode = 21; versionName = "0.3.5-rc.10"; testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner" }

    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
    composeOptions { kotlinCompilerExtensionVersion = "1.5.15" }
    // Debug builds only: a bench technician secret. Production access comes from the server per device.
    val technicianTestSecret = project.findProperty("technicianTestSecret")?.toString().orEmpty()
    val releaseApiUrl = (project.findProperty("deviceApiBaseUrl")?.toString() ?: System.getenv("OORO_DEVICE_API_URL"))?.trim()?.trimEnd('/').orEmpty()
    val mapStyleUrl = (project.findProperty("mapStyleUrl")?.toString() ?: System.getenv("OORO_MAP_STYLE_URL"))?.trim().orEmpty()
    val signingStore = System.getenv("OORO_ANDROID_SIGNING_STORE_FILE")?.trim().orEmpty()
    val signingAlias = System.getenv("OORO_ANDROID_SIGNING_KEY_ALIAS")?.trim().orEmpty()
    val signingStorePassword = System.getenv("OORO_ANDROID_SIGNING_STORE_PASSWORD").orEmpty()
    val signingKeyPassword = System.getenv("OORO_ANDROID_SIGNING_KEY_PASSWORD").orEmpty()
    val releaseTaskRequested = gradle.startParameter.taskNames.any { it.contains("Release", ignoreCase = true) }
    if (releaseTaskRequested) {

        require(releaseApiUrl.startsWith("https://")) { "Release requires deviceApiBaseUrl/OORO_DEVICE_API_URL pointing to the HTTPS device API" }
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
    val stagingTaskRequested = gradle.startParameter.taskNames.any { it.contains("Staging", ignoreCase = true) }
    if (stagingTaskRequested) {
        require(releaseApiUrl == "https://api-staging.theooro.com") {
            "Staging requires the documented HTTPS staging API; production and emulator endpoints are forbidden"
        }
    }
    buildTypes {
        debug {
            val useMockBackend = (project.findProperty("useMockBackend")?.toString()
                ?: System.getenv("OORO_USE_MOCK_BACKEND"))?.toBoolean() ?: false
            val configuredApiUrl = (project.findProperty("deviceApiBaseUrl")?.toString() ?: System.getenv("OORO_DEVICE_API_URL"))?.trim()?.trimEnd().orEmpty()
            require(useMockBackend || configuredApiUrl.isNotBlank()) { "Real debug builds require -PdeviceApiBaseUrl or OORO_DEVICE_API_URL; useMockBackend must be explicitly enabled for mock mode" }
            val apiBaseUrl = if (useMockBackend) "mock://local" else configuredApiUrl
            require(apiBaseUrl.startsWith("http://") || apiBaseUrl.startsWith("https://") || (useMockBackend && apiBaseUrl.startsWith("mock://"))) { "deviceApiBaseUrl must be an http(s) URL" }
            manifestPlaceholders["allowCleartext"] = true
            buildConfigField("String", "API_BASE_URL", "\"$apiBaseUrl\"")
            buildConfigField("boolean", "USE_MOCK_BACKEND", useMockBackend.toString())
            buildConfigField("boolean", "PULSE_ENABLED", (providers.gradleProperty("ooroScreenPulsePilot").orNull == "true").toString())
            buildConfigField("boolean", "LINK_ENABLED", (providers.gradleProperty("ooroLinkPilot").orNull == "true").toString())
            buildConfigField("boolean", "ALLOW_DEMO_PAIRING", "true")
            buildConfigField("String", "TECHNICIAN_TEST_SECRET", "\"$technicianTestSecret\""); buildConfigField("boolean", "TECHNICIAN_UNGATED", (project.findProperty("technicianUngated") == "true").toString())
            buildConfigField("String", "DEFAULT_TIMEZONE", "\"Asia/Kolkata\"")
            buildConfigField("int", "HEARTBEAT_INTERVAL_MINUTES", "15")
            buildConfigField("String", "MAP_STYLE_URL", "\"${mapStyleUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
            val syncIntervalSeconds = (project.findProperty("syncIntervalSeconds")?.toString()
                ?: System.getenv("OORO_SYNC_INTERVAL_SECONDS")
                ?: "90").toIntOrNull()?.coerceIn(5, 300) ?: 90
            buildConfigField("int", "SYNC_INTERVAL_SECONDS", syncIntervalSeconds.toString())
        }
        release { if (signingStore.isNotBlank()) signingConfig = signingConfigs.getByName("ooroRelease"); isMinifyEnabled = true; isShrinkResources = true; proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt")); manifestPlaceholders["allowCleartext"] = false; buildConfigField("String", "API_BASE_URL", "\"$releaseApiUrl\""); buildConfigField("boolean", "USE_MOCK_BACKEND", "false"); buildConfigField("boolean", "ALLOW_DEMO_PAIRING", "false"); buildConfigField("String", "TECHNICIAN_TEST_SECRET", "\"\""); buildConfigField("boolean", "TECHNICIAN_UNGATED", "false"); buildConfigField("String", "DEFAULT_TIMEZONE", "\"Asia/Kolkata\""); buildConfigField("int", "HEARTBEAT_INTERVAL_MINUTES", "15"); buildConfigField("int", "SYNC_INTERVAL_SECONDS", "90"); buildConfigField("String", "MAP_STYLE_URL", "\"${mapStyleUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"") }

        create("staging") {
            initWith(getByName("release"))
            matchingFallbacks += listOf("release")
            isMinifyEnabled = false
            isShrinkResources = false
            // Staging is a test artifact and never uses the production key, whatever the environment holds.
            signingConfig = signingConfigs.getByName("debug")
            manifestPlaceholders["allowCleartext"] = false
        }
    }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.exifinterface:exifinterface:1.3.7")
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    debugImplementation("androidx.compose.ui:ui-tooling")
    implementation("androidx.room:room-runtime:2.6.1")
    implementation("androidx.room:room-ktx:2.6.1")
    kapt("androidx.room:room-compiler:2.6.1")
    kaptTest("junit:junit:4.13.2")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-ui:1.5.1")
    implementation("org.maplibre.gl:android-sdk:11.5.1")
    implementation("com.google.zxing:core:3.5.3")
    testImplementation("junit:junit:4.13.2")
    testImplementation(platform("androidx.compose:compose-bom:2024.12.01"))
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("org.json:json:20240303")
    testImplementation("androidx.test:core:1.6.1")
    testImplementation("androidx.room:room-testing:2.6.1")
    testImplementation("androidx.work:work-testing:2.10.0")
    testImplementation("org.robolectric:robolectric:4.14.1")
    androidTestImplementation(platform("androidx.compose:compose-bom:2024.12.01"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:core:1.6.1")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
}
