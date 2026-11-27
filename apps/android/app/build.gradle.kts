import java.util.Properties
import java.net.URI
import groovy.json.JsonOutput

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// ── PUSH: подключение службы доставки уведомлений ───────────────────────────
//
// Плагин применяется ТОЛЬКО если рядом лежит файл доступов google-services.json.
// Причина простая: без него плагин валит сборку, а сборка APK не должна зависеть
// от того, настроил ли кто-то доставку уведомлений. Нет файла — приложение
// собирается как раньше, просто уведомления в закрытом приложении не приходят
// (адрес устройства не выдаётся, и веб-часть его не привязывает).
//
// Как получить файл — см. apps/android/README.md, раздел про уведомления.
val pushConfigFile = rootProject.file("app/google-services.json")
val hasPushConfig = pushConfigFile.exists()
if (hasPushConfig) {
    apply(plugin = "com.google.gms.google-services")
} else {
    logger.lifecycle(
        "PUSH: app/google-services.json не найден — сборка без доставки уведомлений в закрытое приложение",
    )
}

// ── BUILDS: подпись релизной сборки ─────────────────────────────────────────
//
// Неподписанный релизный APK не ставится ни на один телефон — значит сборка на
// сервере без подписи бессмысленна. Раньше этот блок был закомментирован, и
// подписывать приходилось руками на своём ПК; теперь он работает сам, если
// рядом лежит app/keystore.properties (в git его нет и быть не должно).
//
// Файла нет — release запрещён. Для разработки без production-ключей
// доступна assembleDebug. Автоматической подмены release на debug нет.
//
// storeFile: абсолютный путь (предпочтительно) или относительно apps/android.
//
//   storeFile=app/trioz-release.jks
//   storePassword=…
//   keyAlias=trioz
//   keyPassword=…
val keystorePropsFile = rootProject.file("app/keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) keystorePropsFile.inputStream().use { load(it) }
}
val hasReleaseKeystore = keystorePropsFile.exists() && keystoreProps.getProperty("storeFile") != null

// ── Иконка приложения ───────────────────────────────────────────────────────
// Исходник один на весь проект — assets/project/logostol.png в корне репозитория (тот же
// файл берёт и десктоп-сборка). Раньше иконка была нарисована векторной
// разметкой прямо в ресурсах, и при смене логотипа её пришлось бы перерисовывать
// вручную. Теперь картинка копируется в сгенерированный ресурс перед сборкой:
// второй копии в git нет, расходиться нечему.
//
// Прозрачность сохраняется: под передним слоем остаётся фоновый цвет адаптивной
// иконки, сквозь прозрачные места он и виден.
val launcherIconSource = rootProject.file("../../assets/project/logostol.png")
val generatedIconRes = layout.buildDirectory.dir("generated/res/launcher")

val syncLauncherIcon = tasks.register<Copy>("syncLauncherIcon") {
    description = "Раскладывает assets/project/logostol.png в ресурсы иконки приложения"
    doFirst {
        if (!launcherIconSource.exists()) {
            throw GradleException(
                "Не найден ${launcherIconSource.path} — из него собирается иконка приложения",
            )
        }
    }
    from(launcherIconSource) { rename { "ic_launcher_image.png" } }
    // nodpi: картинка одна на все плотности, система масштабирует сама.
    into(generatedIconRes.map { it.dir("drawable-nodpi") })
}

// Every distributable must explicitly select its own server. A blank value is
// allowed during Gradle configuration/IDE sync, but no variant can be built.
fun checkedAppOrigin(value: String, setting: String): String {
    val message = "$setting must be an HTTPS origin without credentials, path, query or fragment"
    val uri = try { URI(value) } catch (_: Exception) { throw GradleException(message) }
    require(value == value.trim() && uri.scheme == "https" && !uri.host.isNullOrBlank() &&
        uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null &&
        (uri.rawPath.isNullOrEmpty() || uri.rawPath == "/") &&
        (uri.port == -1 || uri.port in 1..65535) && !uri.rawAuthority.endsWith(":")) { message }
    return value.trimEnd('/')
}
val appUrl = providers.gradleProperty("trioz.appUrl")
    .orElse(providers.environmentVariable("TRIOZ_ANDROID_APP_URL"))
    .orNull?.let { checkedAppOrigin(it, "trioz.appUrl / TRIOZ_ANDROID_APP_URL") }
val previewAppUrl = providers.gradleProperty("trioz.debugAppUrl")
    .orNull?.let { checkedAppOrigin(it, "trioz.debugAppUrl") }

android {
    namespace = "ru.trioz.connect"
    compileSdk = 36

    sourceSets["main"].res.srcDir(generatedIconRes)
    testOptions { unitTests.isIncludeAndroidResources = true }
    packaging {
        jniLibs.useLegacyPackaging = false
        resources.excludes += "META-INF/versions/9/OSGI-INF/MANIFEST.MF"
    }

    /* FIX-BOOT: служба доставки — отдельный набор исходников app/src/push.

       Почему так: библиотека доставки инициализируется сама при старте процесса,
       до первого экрана, и без файла доступов роняла приложение на запуске.
       Сборка без google-services.json — нормальный случай (файла нет в git),
       поэтому вся доставка целиком включается только вместе с ним: и код, и
       служба в манифесте, и сама библиотека. Остальное приложение о доставке
       не знает ничего: адрес устройства читается через PushTokens. */
    if (hasPushConfig) {
        sourceSets["main"].java.srcDir("src/push/java")

        /* FIX-MANIFEST: манифест доставки подключается к наборам debug и release,
           а НЕ к main.

           Почему: у одного набора исходников манифест ровно один. Прежняя строка
           sourceSets["main"].manifest.srcFile("src/push/AndroidManifest.xml")
           не подмешивала push-манифест, а ЗАМЕНЯЛА им основной. Как только рядом
           появлялся google-services.json, из APK исчезало всё: ConnectApp,
           MainActivity, фильтр MAIN/LAUNCHER и все разрешения. Сборка проходила,
           приложение ставилось пустым — без иконки и без возможности запуска.

           У debug и release манифесты свои и по умолчанию не заданы, поэтому
           здесь замены не происходит: manifest merger сливает push-манифест с
           основным, как и задумано. */
        sourceSets["debug"].manifest.srcFile(layout.buildDirectory.file("generated/push-debug/AndroidManifest.xml"))
        sourceSets["release"].manifest.srcFile("src/push/AndroidManifest.xml")
    }

    if (hasReleaseKeystore) {
        signingConfigs {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    defaultConfig {
        applicationId = "ru.trioz.connect"
        minSdk = 26
        targetSdk = 36
        versionCode = 4
        versionName = "0.5.0"

        // The web origin the WebView loads. Override per build type / flavour
        // here without touching the Kotlin source (consumed by Config.kt).
        buildConfigField("String", "APP_URL", JsonOutput.toJson(appUrl ?: ""))
        buildConfigField("String", "START_PATH", "\"/\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            // No debug-key fallback for production. Debug builds remain available.
            if (hasReleaseKeystore) signingConfig = signingConfigs.getByName("release")

        }
        debug {
            applicationIdSuffix = ".debug"
            if (previewAppUrl != null) buildConfigField("String", "APP_URL", JsonOutput.toJson(previewAppUrl))
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
        viewBinding = true
        compose = true
    }
}

// Ресурсы собираются до компиляции — иначе сгенерированной иконки ещё нет.
tasks.named("preBuild") { dependsOn(syncLauncherIcon) }

dependencies {
    // The Compose compiler is applied to all variants. Its runtime must also
    // be present in release, even though the native preview UI is debug-only.
    implementation(platform("androidx.compose:compose-bom:2025.05.01"))
    implementation("androidx.compose.runtime:runtime")
    // Native preview UI and its network dependency remain debug-only.
    debugImplementation("androidx.compose.material3:material3")
    debugImplementation("androidx.activity:activity-compose:1.10.1")
    debugImplementation("com.squareup.okhttp3:okhttp:5.3.0")

    /* PUSH: доставка уведомлений в закрытое приложение.

       FIX-BOOT: раньше зависимость стояла всегда с пометкой «безвредна без файла
       доступов». Это было неверно: библиотека поднимает себя сама при старте
       процесса, и без своей конфигурации валит приложение ещё до первого
       экрана. Теперь она подключается только вместе с app/google-services.json. */
    if (hasPushConfig) {
        implementation(platform("com.google.firebase:firebase-bom:33.5.1"))
        implementation("com.google.firebase:firebase-messaging")
    }

    implementation("androidx.webkit:webkit:1.14.0")
    testDebugImplementation("com.squareup.okhttp3:mockwebserver:5.3.0")
    testDebugImplementation("com.squareup.okhttp3:okhttp-tls:5.3.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.16.1")
    implementation("androidx.core:core-ktx:1.13.1")

    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("com.google.android.material:material:1.12.0")
}

// Preserve the debug native preview when the optional push manifest is enabled.
val generateDebugPushManifest = tasks.register("generateDebugPushManifest") {
    val src = file("src/push/AndroidManifest.xml")
    val debugManifest = file("src/debug/AndroidManifest.xml")
    val dst = layout.buildDirectory.file("generated/push-debug/AndroidManifest.xml")
    inputs.files(src, debugManifest); outputs.file(dst)
    doLast {
        val additions = debugManifest.readText().substringAfter("<application>").substringBefore("</application>")
        dst.get().asFile.apply { parentFile.mkdirs(); writeText(src.readText().replace("</application>", additions + "</application>")) }
    }
}
tasks.named("preBuild") { dependsOn(generateDebugPushManifest) }
tasks.configureEach { if (name.contains("Manifest") && name != "generateDebugPushManifest") dependsOn(generateDebugPushManifest) }

val verifyReleaseSigning = tasks.register("verifyReleaseSigning") {
    doLast { require(hasReleaseKeystore) { "Release requires app/keystore.properties; use assembleDebug for tests" } }
}
tasks.configureEach {
    if (name == "preReleaseBuild") dependsOn(verifyReleaseSigning)
    if (name in listOf("assembleRelease", "bundleRelease", "validateSigningRelease")) {
        doFirst { require(hasReleaseKeystore) { "Release requires app/keystore.properties; use assembleDebug for tests" } }
    }
}

// Fail before packaging a client with an unset server. The debug override can
// never supply a release URL; the release always requires its own setting.
val verifyDebugAppOrigin = tasks.register("verifyDebugAppOrigin") {
    doLast { require(previewAppUrl != null || appUrl != null) { "Set trioz.debugAppUrl or TRIOZ_ANDROID_APP_URL to the HTTPS server origin before building debug" } }
}
val verifyReleaseAppOrigin = tasks.register("verifyReleaseAppOrigin") {
    doLast { require(appUrl != null) { "Set trioz.appUrl or TRIOZ_ANDROID_APP_URL to the HTTPS server origin before building release" } }
}
tasks.configureEach {
    if (name == "preDebugBuild") dependsOn(verifyDebugAppOrigin)
    if (name == "preReleaseBuild") dependsOn(verifyReleaseAppOrigin)
}
