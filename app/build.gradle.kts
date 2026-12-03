plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

android {
    namespace = "com.jarvisfit.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.jarvisfit.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 63
        versionName = "2.61"
        // Solo telefoni a 64 bit (come quello di Alessio): la libreria del modello di "Kestra" pesa ~12 MB per tipo.
        ndk { abiFilters += listOf("arm64-v8a") }
    }

    // In GitHub Actions la chiave del PC arriva dal segreto DEBUG_KEYSTORE_B64 (vedi build-apk.yml):
    // così l'APK ha la stessa firma dell'app installata e si aggiorna senza perdere dati.
    // Sul PC la variabile non c'è e si usa la chiave di sviluppo predefinita, che è la stessa.
    signingConfigs {
        getByName("debug") {
            val ciKeystore = System.getenv("JARVIS_DEBUG_KEYSTORE")?.let { file(it) }
            if (ciKeystore != null && ciKeystore.exists()) {
                storeFile = ciKeystore
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    // Modelli della parola "Kestra" (assets/kestra/, vedi scripts/kestra_ww): letti direttamente dagli asset.
    androidResources { noCompress += listOf("onnx") }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-service:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    // Esegue i modelli del riconoscimento di "Kestra" (scripts/kestra_ww), stessa versione usata per provarli.
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.32.0")
    // Battito da qualunque orologio (Samsung, Fitbit, Garmin, Pixel Watch…) tramite Health Connect.
    // 1.1.0 stabile vuole compileSdk 36 e AGP 8.9.1: qui siamo a 35 / 8.7.3, quindi la versione prima.
    implementation("androidx.health.connect:connect-client:1.1.0-alpha12")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
}

