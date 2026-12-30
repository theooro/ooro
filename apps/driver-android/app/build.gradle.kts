plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.kapt")
}

val configuredStagingApiUrl = providers.gradleProperty("driverStagingApiUrl").orNull ?: System.getenv("OORO_DRIVER_STAGING_API_URL")
val normalizedStagingApiUrl = configuredStagingApiUrl?.trim().orEmpty()
val stagingApiConfigured = normalizedStagingApiUrl.startsWith("https://") && normalizedStagingApiUrl.length > "https://".length
val configuredProductionApiUrl = providers.gradleProperty("driverProductionApiUrl").orNull ?: System.getenv("OORO_DRIVER_PRODUCTION_API_URL")
val normalizedProductionApiUrl = configuredProductionApiUrl?.trim().orEmpty()
val productionApiConfigured = normalizedProductionApiUrl.startsWith("https://") && normalizedProductionApiUrl.length > "https://".length

tasks.register("validateStagingConfiguration") {
    doLast {
        if (!stagingApiConfigured) {
            throw GradleException("Staging build blocked: provide -PdriverStagingApiUrl=https://... or OORO_DRIVER_STAGING_API_URL")
        }
    }
}
tasks.register("validateProductionConfiguration") {
    doLast {
        if (!productionApiConfigured) {
            throw GradleException("Release build blocked: provide -PdriverProductionApiUrl=https://... or OORO_DRIVER_PRODUCTION_API_URL")
        }
    }
}

kapt { correctErrorTypes = true }

android {
    sourceSets["main"].java.srcDir(rootProject.file("../../packages/link-android/src/main/kotlin"))
    namespace = "com.ooro.driver"
    compileSdk = 35
    defaultConfig { buildConfigField("boolean", "PULSE_ENABLED", "false"); buildConfigField("boolean", "LINK_ENABLED", "false"); buildConfigField("boolean", "LOCATION_ENGINE_ENABLED", "false"); buildConfigField("boolean", "ENABLE_DOCUMENT_OCR", "false"); applicationId = "com.ooro.driver"; minSdk = 26; targetSdk = 35; versionCode = 2; versionName = "0.1.1-rc.1"; testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"; testBuildType = "isolated" }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
    composeOptions { kotlinCompilerExtensionVersion = "1.5.15" }
    buildTypes {
        debug { manifestPlaceholders["allowCleartext"] = true; buildConfigField("String", "API_BASE_URL", "\"http://10.0.2.2:8080\""); buildConfigField("boolean", "USE_MOCK_BACKEND", "true"); buildConfigField("boolean", "ALLOW_DEBUG_SIMULATION", "true"); buildConfigField("boolean", "INTERNAL_NOTIFICATION_FIXTURE", "true") }
        create("isolated") {
            initWith(getByName("debug")); applicationIdSuffix = ".isolated"; versionNameSuffix = "-isolated"; matchingFallbacks += listOf("debug")
            buildConfigField("boolean", "PULSE_ENABLED", (providers.gradleProperty("ooroPulsePilot").orNull == "true").toString())
            buildConfigField("boolean", "LINK_ENABLED", (providers.gradleProperty("ooroLinkPilot").orNull == "true").toString())
            buildConfigField("boolean", "LOCATION_ENGINE_ENABLED", (providers.gradleProperty("ooroLocationEnginePilot").orNull == "true").toString())
            buildConfigField("boolean", "ENABLE_DOCUMENT_OCR", providers.gradleProperty("ooroDocumentOcrPilot").map { (it == "true").toString() }.getOrElse("false"))
            // Acceptance against a local API: -PooroLiveApiUrl=http://10.0.2.2:8080
            providers.gradleProperty("ooroLiveApiUrl").orNull?.let { url -> buildConfigField("String", "API_BASE_URL", "\"$url\""); buildConfigField("boolean", "USE_MOCK_BACKEND", "false") }
        }
        create("staging") {
            initWith(getByName("release"))
            applicationIdSuffix = ".staging"
            versionNameSuffix = "-staging"
            // Internal staging is isolated by application id and uses the local
            // non-production debug identity; release remains independently signed.
            signingConfig = signingConfigs.getByName("debug")
            manifestPlaceholders["allowCleartext"] = false
            matchingFallbacks += listOf("release")
            buildConfigField("String", "API_BASE_URL", "\"${if (stagingApiConfigured) normalizedStagingApiUrl else "https://staging-endpoint-required.invalid"}\"")
            buildConfigField("boolean", "USE_MOCK_BACKEND", "false")
            buildConfigField("boolean", "ALLOW_DEBUG_SIMULATION", "false")
            buildConfigField("boolean", "INTERNAL_NOTIFICATION_FIXTURE", "false")
            buildConfigField("boolean", "STAGING_CONFIGURED", stagingApiConfigured.toString())
        }
        release { isMinifyEnabled = false; manifestPlaceholders["allowCleartext"] = false; buildConfigField("String", "API_BASE_URL", "\"${if (productionApiConfigured) normalizedProductionApiUrl else "https://production-endpoint-required.invalid"}\""); buildConfigField("boolean", "USE_MOCK_BACKEND", "false"); buildConfigField("boolean", "ALLOW_DEBUG_SIMULATION", "false"); buildConfigField("boolean", "INTERNAL_NOTIFICATION_FIXTURE", "false") }
    }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

tasks.matching { it.name.equals("assembleStaging", ignoreCase = true) || it.name.equals("installStaging", ignoreCase = true) }.configureEach {
    dependsOn("validateStagingConfiguration")
}
tasks.matching { it.name.equals("assembleRelease", ignoreCase = true) || it.name.equals("installRelease", ignoreCase = true) }.configureEach {
    dependsOn("validateProductionConfiguration")
}
tasks.matching { it.name.contains("StagingUnitTest", ignoreCase = true) }.configureEach {
    enabled = false
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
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
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("com.google.android.gms:play-services-location:21.3.0")
    implementation("com.google.android.gms:play-services-base:18.5.0")
    implementation("com.google.mlkit:text-recognition:16.0.1")
    implementation("androidx.credentials:credentials:1.5.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.5.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation(platform("androidx.compose:compose-bom:2024.12.01"))
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("androidx.test:core:1.6.1")
    testImplementation("org.robolectric:robolectric:4.14.1")
    // Real org.json for JVM tests; android.jar only ships throwing stubs.
    testImplementation("org.json:json:20240303")
    kaptTest("junit:junit:4.13.2")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test:rules:1.6.1")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation(platform("androidx.compose:compose-bom:2024.12.01"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
