package com.jarvisfit.app.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentCallbacks2
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.jarvisfit.app.data.Settings
import com.jarvisfit.app.device.AppLauncher
import com.jarvisfit.app.device.Places
import com.jarvisfit.app.device.PhoneAgent
import com.jarvisfit.app.device.JarvisAccessibility
import com.jarvisfit.app.device.KestraNotifications
import com.jarvisfit.app.data.Store
import com.jarvisfit.app.net.Cloud
import com.jarvisfit.app.voice.JarvisService
import com.jarvisfit.app.voice.JarvisState
import com.jarvisfit.app.voice.Speaker
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Stato condiviso per aprire la finestra "Collega Jarvis Cloud" da qualunque schermata. */
object CloudUi {
    val showSetup = mutableStateOf(false)
}

/**
 * Ponte tra la web app e il telefono: espone solo ciò che il browser non può fare
 * (ascolto in background, voce, contapassi, dati della vecchia app).
 * I metodi sono chiamati da JavaScript su un thread secondario.
 */
class JarvisBridge(
    private val activity: ComponentActivity,
    private val requestListening: () -> Unit,
    private val onDisconnect: () -> Unit,
    private val onRequestLocation: () -> Unit,
    private val onRequestHealth: () -> Unit = {},
) {
    init {
        // Kestra OS Mobile: prepara subito l'elenco app con le icone, così "◆ App" si apre all'istante
        // invece di bloccare la pagina per secondi al primo tocco.
        Thread { runCatching { AppLauncher.installedAppsJson(activity.applicationContext) } }.start()
    }

    @JavascriptInterface
    fun getConfig(): String = buildJsonObject {
        put("token", Settings.serverToken)
        put("lastToken", Settings.lastServerToken)
        put("listening", Settings.listeningEnabled)
        put("speakReplies", Settings.speakReplies)
        put("sensitivity", Settings.sensitivity)
        put("strongWake", Settings.strongWake)
        put("strongWakeReady", com.jarvisfit.app.voice.KestraKws.ready(activity) || com.jarvisfit.app.voice.KestraKws.silenced())
        put("strongWakeInfo", strongWakeInfo())
        put("micGuard", Settings.micGuard)
        put("batterySaver", Settings.batterySaver)
        put("overlay", Settings.overlay)
        put("overlayAllowed", com.jarvisfit.app.device.Overlay.allowed(activity))
        put("voiceEnrolled", com.jarvisfit.app.voice.VoiceId.enrolled)
        put("hasPassword", Settings.phonePassword.isNotBlank())
        put("voiceLock", Settings.voiceLock)
        put("voiceStrictness", Settings.voiceStrictness)
        put("voicePhrase", com.jarvisfit.app.voice.VoiceId.PHRASE)
        put("status", JarvisState.status.value.name)
        put("isLauncher", AppLauncher.isDefaultLauncher(activity))
        put("version", runCatching { activity.packageManager.getPackageInfo(activity.packageName, 0).versionName }.getOrNull() ?: "")
    }.toString()

    /**
     * Salva un file (es. il backup) nella cartella Download del telefono: dentro l'app i download del browser
     * non funzionano. Ritorna dove l'ha messo, oppure "" se non ci è riuscito.
     */
    @JavascriptInterface
    fun saveDownload(name: String, text: String): String = runCatching {
        val safe = name.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "kestra.json" }
        if (Build.VERSION.SDK_INT >= 29) {
            val values = android.content.ContentValues().apply {
                put(android.provider.MediaStore.Downloads.DISPLAY_NAME, safe)
                put(android.provider.MediaStore.Downloads.MIME_TYPE, "application/json")
            }
            val uri = activity.contentResolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: error("cartella Download non disponibile")
            activity.contentResolver.openOutputStream(uri)!!.use { it.write(text.toByteArray()) }
            "Download/$safe"
        } else {
            val dir = activity.getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS) ?: activity.filesDir
            java.io.File(dir, safe).writeText(text)
            java.io.File(dir, safe).absolutePath
        }
    }.getOrElse { "" }

    /** Il diario salvato sul telefono dall'app classica (resta dov'è: viene solo letto). */
    /** Battito da orologio/braccialetto via Health Connect: "assente", "da-autorizzare" o "attivo". */
    @JavascriptInterface
    fun healthStatus(): String = kotlinx.coroutines.runBlocking { com.jarvisfit.app.device.HealthLink.status(activity.applicationContext) }

    @JavascriptInterface
    fun requestHealth() = activity.runOnUiThread { onRequestHealth() }

    @JavascriptInterface
    fun exportLegacyDiary(): String = Store.exportJson()

    @JavascriptInterface
    fun getSteps(): String {
        val today = Store.today()
        return buildJsonObject {
            put("date", today)
            put("steps", Store.diary.steps[today] ?: 0)
        }.toString()
    }

    @JavascriptInterface
    fun setListening(on: Boolean) = activity.runOnUiThread {
        if (on) requestListening() else JarvisService.stop(activity)
    }

    @JavascriptInterface
    fun setSpeakReplies(on: Boolean) { Settings.speakReplies = on }

    @JavascriptInterface
    fun setMicGuard(on: Boolean) { Settings.micGuard = on }

    @JavascriptInterface
    fun setBatterySaver(on: Boolean) { Settings.batterySaver = on }

    /** Diagnosi del riconoscimento forte, in parole semplici, per Impostazioni. */
    private fun strongWakeInfo(): String {
        val k = com.jarvisfit.app.voice.KestraKws
        val parts = mutableListOf<String>()
        parts += when {
            !Settings.strongWake -> "Spento: uso il riconoscimento di Android."
            k.silenced() -> "In pausa: Android ha dato al servizio un microfono muto, uso il riconoscimento di Android e riprovo tra pochi secondi. Riaprire l'app lo riattiva subito."
            k.running -> "Attivo adesso."
            else -> "Non attivo in questo momento (sta ascoltando una richiesta o usa il riconoscimento di Android)."
        }
        if (k.running) {
            val pct = (kotlin.math.sqrt(k.level.toDouble()) * 300).toInt().coerceIn(0, 100)
            parts += "Volume del microfono: $pct%" + (if (k.gain > 1.2f) " (alzato ×${"%.1f".format(k.gain)})" else "") + "."
            if (k.mediaNow) parts += "Il telefono sta suonando un video o musica: per chiamarla serve un \"Kestra\" più netto (soglia ${(k.T_MEDIA * 100).toInt()})."
        }
        if (k.peakScore > 0f) {
            // Punteggio del modello di "Kestra" (0-100): serve a capire se la sensibilità va alzata o abbassata.
            parts += "Somiglianza con \"Kestra\": adesso ${(k.lastScore * 100).toInt()}, la più alta finora ${(k.peakScore * 100).toInt()} (scatta da ${(k.threshold(Settings.sensitivity) * 100).toInt()})."
        }
        if (k.detections > 0) {
            val at = java.text.SimpleDateFormat("HH:mm", java.util.Locale.ITALY).format(java.util.Date(k.lastWakeAtMs))
            parts += "Ha sentito \"Kestra\" ${k.detections} ${if (k.detections == 1) "volta" else "volte"}, l'ultima alle $at" +
                (if (k.emptyWakes > 0) " (${k.emptyWakes} senza nessuna richiesta dopo)." else ".")
            val extra = mutableListOf<String>()
            if (k.mediaWakes > 0) extra += "${k.mediaWakes} con un video o musica sul telefono"
            if (k.filteredWakes > 0) extra += "${k.filteredWakes} ${if (k.filteredWakes == 1) "scartata" else "scartate"} perché dopo il nome c'era la TV o un video"
            if (extra.isNotEmpty()) parts += "Di queste: ${extra.joinToString(", ")}."
        } else if (Settings.strongWake) parts += "Non ha ancora sentito \"Kestra\" da quando il telefono è acceso."
        if (k.lastError.isNotBlank()) parts += "Ultimo problema: ${k.lastError}."
        val c = com.jarvisfit.app.device.ClaudeBridge
        if (c.info.isNotBlank()) parts += "Modalità Claude: ${c.info} (risposte lette ${c.readCount}, messaggi inviati ${c.sentCount})."
        return parts.joinToString(" ")
    }

    @JavascriptInterface
    fun setStrongWake(on: Boolean) {
        Settings.strongWake = on
        // Spento: il controllo anti-blocco del servizio riparte in pochi secondi col riconoscimento di Android.
        // Acceso: lo usa dal prossimo giro di ascolto.
        if (!on) com.jarvisfit.app.voice.KestraKws.stop()
    }

    @JavascriptInterface
    fun setSensitivity(value: Double) { Settings.sensitivity = value.toFloat().coerceIn(0f, 1f) }

    @JavascriptInterface
    fun speak(text: String) = activity.runOnUiThread { Speaker.speak(text) }

    @JavascriptInterface
    fun listenNow() = activity.runOnUiThread {
        if (Settings.listeningEnabled) JarvisService.listenNow(activity) else requestListening()
    }

    /** Scheda "Claude": accende la modalità Claude e, se c'è un nome, l'agente del telefono apre quel progetto. */
    @JavascriptInterface
    fun claudeMode(project: String) = activity.runOnUiThread {
        val c = com.jarvisfit.app.device.ClaudeBridge
        Speaker.speak(c.start(activity))
        val name = project.trim().take(80)
        if (c.active && name.isNotEmpty()) {
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
                c.navigating()
                com.jarvisfit.app.device.PhoneAgent.start(activity, "Nell'app di Claude (già aperta in primo piano): apri il progetto \"$name\". Non scrivere messaggi a Claude, solo spostati.")
            }, 2_000L)
        }
    }

    /** "Apri Spotify": cerca l'app per nome e la avvia. */
    @JavascriptInterface
    fun openApp(name: String): Boolean = AppLauncher.open(activity, name)

    @JavascriptInterface
    fun openPackage(pkg: String): Boolean = AppLauncher.openPackage(activity, pkg)

    @JavascriptInterface
    fun getInstalledApps(): String = AppLauncher.installedAppsJson(activity, forceRefresh = false)

    @JavascriptInterface
    fun refreshInstalledApps(): String = AppLauncher.installedAppsJson(activity, forceRefresh = true)

    @JavascriptInterface
    fun isLauncher(): Boolean = AppLauncher.isDefaultLauncher(activity)

    @JavascriptInterface
    fun openLauncherSettings() = activity.runOnUiThread { AppLauncher.openHomeSettings(activity) }

    @JavascriptInterface
    fun openSystemSettings() = activity.runOnUiThread { AppLauncher.openDeviceSettings(activity) }

    @JavascriptInterface
    fun getBattery(): String = AppLauncher.batteryJson(activity)

    @JavascriptInterface
    fun getNetwork(): String = AppLauncher.networkJson(activity)

    @JavascriptInterface
    fun openUrl(url: String): Boolean = AppLauncher.openUrl(activity, url)

    @JavascriptInterface
    fun locationStatus(): String = Places.status(activity)

    @JavascriptInterface
    fun requestLocation() = activity.runOnUiThread { onRequestLocation() }

    @JavascriptInterface
    fun savePlaceHere(name: String): String {
        val st = Places.saveHere(activity, name)
        if (st == "permesso") activity.runOnUiThread { onRequestLocation() }
        return st
    }

    @JavascriptInterface
    fun phoneControlStatus(): Boolean = JarvisAccessibility.enabled(activity)

    /** Accesso alle notifiche per il motore di iniziativa ("chi mi ha scritto?", messaggi urgenti). */
    @JavascriptInterface
    fun notificationAccess(): Boolean = KestraNotifications.enabled(activity)

    @JavascriptInterface
    fun openNotificationAccess() = activity.runOnUiThread { KestraNotifications.openSettings(activity) }

    @JavascriptInterface
    fun openPhoneControlSettings() = activity.runOnUiThread { PhoneAgent.openSettings(activity) }

    @JavascriptInterface
    fun runPhoneTask(goal: String): String = PhoneAgent.start(activity, goal)

    /** Kestra passa una richiesta a Claude (dalla chat scritta): la esegue il servizio vocale con l'app di Claude. */
    @JavascriptInterface
    fun claudeTask(json: String): String {
        if (com.jarvisfit.app.device.JarvisAccessibility.instance == null) return "spento"
        com.jarvisfit.app.voice.JarvisService.claudeTask(activity, json)
        return "ok"
    }

    /** Post di Monomythos arrivato all'inbox letto dalla pagina: lo prende il telefono. */
    @JavascriptInterface
    fun socialOffer(key: String, platform: String) = com.jarvisfit.app.device.SocialPoster.offer(activity, key, platform)

    /** Statistiche di Instagram di ogni giorno, richieste dal server. */
    @JavascriptInterface
    fun socialStats() = com.jarvisfit.app.device.SocialPoster.onStatsRequest(activity)

    /** Compito ripetuto arrivato all'inbox letto dalla pagina: lo esegue il telefono e dice com'è andata. */
    @JavascriptInterface
    fun routineRun(id: String, kind: String) = com.jarvisfit.app.device.RoutineRunner.run(activity, id, kind)

    /** Registra la voce del proprietario (tre frasi). L'esito arriva alla pagina con window.jarvisVoiceEnroll. */
    @JavascriptInterface
    fun enrollVoice() {
        val hasMic = ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!hasMic) { activity.runOnUiThread { androidx.core.app.ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.RECORD_AUDIO), 78) }; onVoiceEnroll("Conceda il microfono a Jarvis e riprovi.", true); return }
        com.jarvisfit.app.JarvisApp.scope.launch {
            // Ferma l'ascolto di "Jarvis" finché registriamo, così il microfono è tutto per la voce.
            val wasListening = Settings.listeningEnabled
            if (wasListening) JarvisService.stop(activity)
            kotlinx.coroutines.delay(600)
            val error = com.jarvisfit.app.voice.VoiceId.enroll(activity) { msg -> onVoiceEnroll(msg, false) }
            if (wasListening) activity.runOnUiThread { JarvisService.start(activity) }
            onVoiceEnroll(error ?: "", true)
        }
    }

    private fun onVoiceEnroll(msg: String, done: Boolean) {
        JarvisState.voiceEnroll.value = "${if (done) "done" else "step"}|$msg|${System.nanoTime()}"
    }

    @JavascriptInterface
    fun setOverlay(on: Boolean) { Settings.overlay = on }

    @JavascriptInterface
    fun openOverlaySettings() = activity.runOnUiThread { com.jarvisfit.app.device.Overlay.openSettings(activity) }

    @JavascriptInterface
    fun setPhonePassword(pwd: String): Boolean {
        val clean = pwd.trim()
        if (clean.isEmpty()) return false
        Settings.phonePassword = clean
        Settings.voiceLock = true
        com.jarvisfit.app.voice.VoiceId.trustNow()
        return true
    }

    @JavascriptInterface
    fun setVoiceLock(on: Boolean) { Settings.voiceLock = on && com.jarvisfit.app.voice.VoiceId.enrolled }

    @JavascriptInterface
    fun setVoiceStrictness(value: Double) { Settings.voiceStrictness = value.toFloat() }

    @JavascriptInterface
    fun forgetVoice() = com.jarvisfit.app.voice.VoiceId.forget()

    /** "ok:<nome>", "permesso", "sconosciuto" oppure "errore". Senza permessi li chiede subito. */
    @JavascriptInterface
    fun callContact(who: String): String {
        val r = com.jarvisfit.app.device.Dialer.call(activity, who)
        if (r == "permesso") requestCallPermission()
        return r
    }

    @JavascriptInterface
    fun callPermission(): Boolean = com.jarvisfit.app.device.Dialer.hasPermission(activity)

    @JavascriptInterface
    fun requestCallPermission() = activity.runOnUiThread {
        androidx.core.app.ActivityCompat.requestPermissions(activity, com.jarvisfit.app.device.Dialer.permissions, 77)
    }

    @JavascriptInterface
    fun syncPlaces(json: String) = Places.sync(activity, json)

    /** Token che la web app ha verificato col server: lo usa anche la voce (Cloud.kt). Vuoto = ignorato. */
    @JavascriptInterface
    fun setServerToken(token: String): Boolean {
        if (token.isBlank()) return false
        Settings.serverToken = token
        Settings.lastServerToken = token
        return true
    }

    @JavascriptInterface
    fun disconnectCloud() = activity.runOnUiThread { onDisconnect() }
}

/** La web app di Jarvis dentro l'app: si aggiorna da sola a ogni pubblicazione, senza reinstallare nulla. */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebShell(onDisconnect: () -> Unit) {
    val ctx = LocalContext.current
    val activity = ctx as ComponentActivity
    val serverUrl = remember { Settings.serverUrl }
    val serverHost = remember { Uri.parse(serverUrl).host.orEmpty() }

    // Scelta/scatto di una foto richiesti dalla pagina (<input type="file">)
    var fileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    fun deliver(uri: Uri?) {
        fileCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
        fileCallback = null
    }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? -> deliver(uri) }
    val takePhoto = rememberPhotoTaker("web") { file ->
        deliver(FileProvider.getUriForFile(ctx, ctx.packageName + ".fileprovider", file))
    }

    val listenPerms = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted[Manifest.permission.RECORD_AUDIO] == true) JarvisService.start(ctx)
    }
    val requestListening: () -> Unit = {
        val hasMic = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        // Senza il permesso "Attività fisica" il contapassi resta muto: se manca lo si chiede di nuovo insieme al resto.
        if (hasMic && com.jarvisfit.app.device.StepCounter.hasPermission(ctx)) JarvisService.start(ctx) else listenPerms.launch(listeningPermissions())
    }

    // Posizione: prima "mentre usi l'app", poi (Android 10+) "consenti sempre" per gli avvisi ad app chiusa.
    val backgroundLocation = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { Places.register(ctx) }
    val foregroundLocation = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted.values.any { it } && Build.VERSION.SDK_INT >= 29) backgroundLocation.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        Places.register(ctx)
    }
    // Health Connect (battito da qualunque orologio): permesso chiesto da Impostazioni › Iniziativa.
    val healthPerms = rememberLauncherForActivityResult(com.jarvisfit.app.device.HealthLink.permissionContract()) { }
    val requestHealth: () -> Unit = {
        if (com.jarvisfit.app.device.HealthLink.available(ctx)) healthPerms.launch(com.jarvisfit.app.device.HealthLink.PERMISSIONS)
        else runCatching {
            ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata")).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
    val requestLocation: () -> Unit = {
        when (Places.status(ctx)) {
            "none" -> foregroundLocation.launch(Places.foregroundPermissions())
            "foreground" -> if (Build.VERSION.SDK_INT >= 29) backgroundLocation.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }

    // Jarvis impara i nomi delle app installate (una volta per avvio).
    LaunchedEffect(Unit) { Cloud.sendApps(AppLauncher.installedLabels(ctx)) }

    // La pagina di Kestra non si è potuta caricare (niente rete e nessuna copia salvata): si mostra la Home di riserva
    // tutta sul telefono, così con Kestra come App Home il telefono non resta mai bloccato.
    var loadFailed by remember { mutableStateOf(false) }

    val webView = remember {
        WebView(ctx).apply {
            // Senza questo la WebView prende l'altezza del contenuto (wrap_content) e la pagina,
            // che a sua volta è alta "il 100% della finestra", resta schiacciata in alto.
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            // Il player di Kestra parte da solo quando il Capo chiede un video a voce.
            settings.mediaPlaybackRequiresUserGesture = false
            setBackgroundColor(0xFF000000.toInt())
            webViewClient = object : WebViewClient() {
                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: android.webkit.WebResourceError) {
                    if (request.isForMainFrame) loadFailed = true
                }
                override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: android.webkit.WebResourceResponse) {
                    // Con la copia salvata ci pensa la pagina (service worker); un 5xx che arriva qui vuol dire che non c'è.
                    if (request.isForMainFrame && response.statusCode >= 500) loadFailed = true
                }
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    // Il ponte nativo deve restare visibile solo al server di Jarvis: tutto il resto si apre nel browser.
                    val url = request.url
                    if (url.scheme == "https" && url.host == serverHost) return false
                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: android.webkit.PermissionRequest) {
                    val host = runCatching { android.net.Uri.parse(Settings.serverUrl).host }.getOrNull()
                    if (request.origin?.host == host) {
                        activity.runOnUiThread { request.grant(request.resources) }
                    } else {
                        request.deny()
                    }
                }
                override fun onShowFileChooser(
                    view: WebView,
                    callback: ValueCallback<Array<Uri>>,
                    params: WebChromeClient.FileChooserParams,
                ): Boolean {
                    // Una richiesta precedente rimasta senza risposta (es. fotocamera annullata) va chiusa prima.
                    fileCallback?.onReceiveValue(null)
                    fileCallback = callback
                    return runCatching {
                        // Le foto passano dalla fotocamera o dalla galleria; un backup (.json) dal selettore dei file.
                        val wantsImage = params.acceptTypes.orEmpty().all { it.isBlank() || it.startsWith("image/") }
                        when {
                            params.isCaptureEnabled -> takePhoto()
                            wantsImage -> gallery.launch("image/*")
                            else -> gallery.launch("*/*")
                        }
                        true
                    }.getOrElse {
                        deliver(null)
                        false
                    }
                }
            }
            addJavascriptInterface(JarvisBridge(activity, requestListening, onDisconnect, requestLocation, requestHealth), "JarvisNative")
            loadUrl(serverUrl)
        }
    }

    val retryLoad: () -> Unit = {
        loadFailed = false
        webView.loadUrl(serverUrl)
    }
    // Torna la rete: se la pagina non era caricata, si ricarica da sola (nessun "Riprova" da premere).
    DisposableEffect(Unit) {
        val cm = ctx.getSystemService(android.net.ConnectivityManager::class.java)
        val callback = object : android.net.ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: android.net.Network) {
                activity.runOnUiThread { if (loadFailed) retryLoad() }
            }
        }
        runCatching { cm?.registerDefaultNetworkCallback(callback) }
        onDispose { runCatching { cm?.unregisterNetworkCallback(callback) } }
    }

    // Dopo ogni scambio vocale la pagina ricarica chat e dati.
    val exchanges by JarvisState.exchanges.collectAsState()
    LaunchedEffect(exchanges) {
        if (exchanges > 0) webView.evaluateJavascript("window.jarvisRefresh && window.jarvisRefresh()", null)
    }
    // La sfera nella pagina segue lo stato del servizio vocale (ascolta, pensa, parla).
    val voiceEnroll by JarvisState.voiceEnroll.collectAsState()
    LaunchedEffect(voiceEnroll) {
        val parts = voiceEnroll.split('|')
        if (parts.size >= 3) {
            val msg = org.json.JSONObject.quote(parts[1])
            webView.evaluateJavascript("window.jarvisVoiceEnroll && window.jarvisVoiceEnroll(${parts[0] == "done"}, $msg)", null)
        }
    }
    val voiceStatus by JarvisState.status.collectAsState()
    LaunchedEffect(voiceStatus) {
        webView.evaluateJavascript("window.jarvisStatus && window.jarvisStatus('${voiceStatus.name}')", null)
    }
    // Se l'ascolto era attivo, riparte insieme all'app.
    LaunchedEffect(Unit) {
        val hasMic = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (Settings.listeningEnabled && hasMic && JarvisState.status.value == JarvisState.Status.OFF) JarvisService.start(ctx)
    }
    BackHandler(enabled = true) {
        if (loadFailed) {
            if (!AppLauncher.isDefaultLauncher(ctx)) activity.moveTaskToBack(true)
        } else if (webView.canGoBack()) {
            webView.goBack()
        } else {
            // Se Kestra OS Mobile ha aperto il cassetto App o una cartella, il tasto Indietro lo chiude.
            // Se Kestra è il Launcher predefinito, non esce mai dalla Home.
            webView.evaluateJavascript("window.kestraBack ? window.kestraBack() : false") { res ->
                val handled = res == "true"
                if (!handled && !AppLauncher.isDefaultLauncher(ctx)) {
                    activity.moveTaskToBack(true)
                }
            }
        }
    }
    DisposableEffect(Unit) {
        val lifecycleObserver = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> {
                    webView.onResume()
                    // Passi di oggi a ogni apertura, anche con l'ascolto spento (prima li contava solo il servizio vocale).
                    if (com.jarvisfit.app.device.StepCounter.hasPermission(ctx)) com.jarvisfit.app.device.StepCounter.readOnce(ctx)
                    com.jarvisfit.app.JarvisApp.scope.launch { runCatching { com.jarvisfit.app.device.StepCounter.syncHealthConnect(ctx) } }
                    webView.evaluateJavascript(
                        "window.KESTRA_VISIBLE=true;window.dispatchEvent(new CustomEvent('kestra-visible',{detail:true}));",
                        null
                    )
                }
                Lifecycle.Event.ON_PAUSE -> {
                    webView.evaluateJavascript(
                        "window.KESTRA_VISIBLE=false;window.dispatchEvent(new CustomEvent('kestra-visible',{detail:false}));",
                        null
                    )
                    webView.onPause()
                }
                else -> {}
            }
        }
        val memCallbacks = object : ComponentCallbacks2 {
            override fun onConfigurationChanged(newConfig: Configuration) {}
            @Deprecated("Deprecated in Java")
            override fun onLowMemory() { activity.runOnUiThread { runCatching { webView.clearCache(false) } } }
            override fun onTrimMemory(level: Int) {
                if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW || level == ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
                    activity.runOnUiThread { runCatching { webView.clearCache(false) } }
                }
            }
        }
        activity.lifecycle.addObserver(lifecycleObserver)
        ctx.applicationContext.registerComponentCallbacks(memCallbacks)
        onDispose {
            activity.lifecycle.removeObserver(lifecycleObserver)
            ctx.applicationContext.unregisterComponentCallbacks(memCallbacks)
            fileCallback?.onReceiveValue(null)
            webView.removeJavascriptInterface("JarvisNative")
            webView.destroy()
        }
    }

    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).systemBarsPadding().imePadding()) {
        AndroidView(factory = { webView }, modifier = Modifier.fillMaxSize())
        if (loadFailed) OfflineHome(onRetry = retryLoad)
    }
}

/** Finestra per collegare l'app al proprio server Jarvis. */
@Composable
fun CloudSetupDialog(onDismiss: () -> Unit, onConnected: () -> Unit) {
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf(Settings.serverUrl) }
    var token by remember { mutableStateOf(Settings.serverToken.ifBlank { Settings.lastServerToken }) }
    var message by remember { mutableStateOf("") }
    var checking by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = { if (!checking) onDismiss() },
        title = { Text("Collega Jarvis Cloud") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    "Con il server Jarvis l'app si aggiorna da sola, ha memoria persistente e sceglie il modello migliore " +
                        "tra quelli gratuiti. I dati di dieta e sport salvati sul telefono vengono copiati sul server, non cancellati.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = url, onValueChange = { url = it }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    label = { Text("Indirizzo (es. jarvis.nome.workers.dev)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                )
                OutlinedTextField(
                    value = token, onValueChange = { token = it }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    label = { Text("Token (JARVIS_TOKEN)") },
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                )
                if (message.isNotBlank()) Text(message, color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            TextButton(
                enabled = !checking && url.isNotBlank() && token.isNotBlank(),
                onClick = {
                    checking = true
                    message = ""
                    scope.launch {
                        val clean = Cloud.normalizeUrl(url)
                        val error = Cloud.check(clean, token.trim())
                        checking = false
                        if (error == null) {
                            Settings.serverUrl = clean
                            Settings.serverToken = token.trim()
                            onConnected()
                        } else {
                            message = "Collegamento non riuscito: $error"
                        }
                    }
                },
            ) { Text(if (checking) "Verifico…" else "Collega") }
        },
        dismissButton = { TextButton(enabled = !checking, onClick = onDismiss) { Text("Più tardi") } },
    )
}
