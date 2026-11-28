package com.jarvisfit.app.device

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.BatteryManager
import android.provider.Settings as AndroidSettings
import android.util.Base64
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.ByteArrayOutputStream
import java.text.Normalizer

/** Apre le app installate cercandole per nome ("apri Spotify"). */
object AppLauncher {

    /** Minuscole, senza accenti né simboli: "Wháts-App " diventa "whatsapp". */
    fun normalize(s: String): String =
        Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD).filter { it.isLetterOrDigit() }

    /**
     * Sceglie, tra le etichette delle app, quella che corrisponde meglio al nome richiesto.
     * Ritorna l'indice in [labels] oppure -1. Preferisce: uguale, poi inizia con, poi contiene.
     */
    fun bestMatch(query: String, labels: List<String>): Int {
        val q = normalize(query)
        if (q.length < 2) return -1
        var best = -1
        var bestScore = 0
        labels.forEachIndexed { i, raw ->
            val l = normalize(raw)
            if (l.isEmpty()) return@forEachIndexed
            val score = when {
                l == q -> 1000
                l.startsWith(q) -> 700 - (l.length - q.length)
                q.startsWith(l) && l.length >= 4 -> 600 - (q.length - l.length)
                l.contains(q) -> 400 - (l.length - q.length)
                else -> 0
            }
            if (score > bestScore) { bestScore = score; best = i }
        }
        if (best >= 0 || q.length < 4) return best
        // Nome storpiato ("joytify", "uozzap"): l'etichetta più simile, se lo è abbastanza.
        var bestSim = 0.0
        labels.forEachIndexed { i, raw ->
            val l = normalize(raw)
            if (l.isEmpty()) return@forEachIndexed
            val sim = 1.0 - distance(q, l).toDouble() / maxOf(q.length, l.length)
            if (sim > bestSim) { bestSim = sim; best = i }
        }
        return if (bestSim >= 0.55) best else -1
    }

    /** Distanza di modifica (quante lettere cambiare, togliere o aggiungere). */
    fun distance(a: String, b: String): Int {
        var prev = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            val cur = IntArray(b.length + 1)
            cur[0] = i
            for (j in 1..b.length) {
                cur[j] = minOf(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
            }
            prev = cur
        }
        return prev[b.length]
    }

    /** Nomi delle app con icona, per farli conoscere a Jarvis. */
    fun installedLabels(ctx: Context): List<String> = runCatching {
        val pm = ctx.packageManager
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        pm.queryIntentActivities(launcher, 0).filter { it.activityInfo.packageName != ctx.packageName }
            .map { it.loadLabel(pm).toString().trim() }.filter { it.isNotEmpty() }.distinct().sorted()
    }.getOrDefault(emptyList())

    /** Ritorna true se l'app è stata trovata e avviata. */
    fun open(ctx: Context, name: String): Boolean {
        return try {
            val pm = ctx.packageManager
            val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val apps = pm.queryIntentActivities(launcher, 0).filter { it.activityInfo.packageName != ctx.packageName }
            val idx = bestMatch(name, apps.map { it.loadLabel(pm).toString() })
            val intent = if (idx >= 0) pm.getLaunchIntentForPackage(apps[idx].activityInfo.packageName) else null
            if (intent == null) {
                false
            } else {
                ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            }
        } catch (e: Exception) {
            false
        }
    }

    fun openUrl(ctx: Context, url: String): Boolean {
        if (!url.startsWith("https://", ignoreCase = true)) return false
        return try {
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (e: Exception) {
            false
        }
    }

    // ── Kestra OS Mobile (Launcher): app installate, icone, categorie automatiche, batteria ──

    @Volatile
    private var cachedAppsJson: String? = null
    @Volatile
    private var cachedAtMs: Long = 0L

    private val CATEGORIES: List<Pair<String, List<String>>> = listOf(
        "Social e chat" to listOf("whatsapp", "telegram", "discord", "instagram", "facebook", "messenger", "signal", "teams", "zoom", "slack", "tiktok", "twitter", "threads", "snapchat", "mail", "gmail", "outlook", "messaggi", "telefono", "phone", "contatti", "contacts", "dialer"),
        "Internet" to listOf("chrome", "firefox", "edge", "opera", "brave", "vivaldi", "browser", "duckduckgo", "samsung internet"),
        "Musica e film" to listOf("spotify", "joytify", "music", "musica", "youtube", "netflix", "prime video", "disney", "crunchyroll", "twitch", "vlc", "plex", "audible", "podcast", "shazam", "soundcloud"),
        "Giochi" to listOf("steam", "game", "gioco", "giochi", "minecraft", "roblox", "xbox", "playstation", "brawl", "clash", "chess", "scacchi", "solitario", "solitaire", "pokemon", "genshin"),
        "Studio e ufficio" to listOf("word", "excel", "powerpoint", "office", "docs", "documenti", "fogli", "sheets", "drive", "pdf", "acrobat", "notion", "obsidian", "anki", "duolingo", "note", "notes", "keep", "calendario", "calendar", "calcolatrice", "calculator", "traduttore", "translate", "deepl", "claude", "chatgpt", "gemini"),
        "Grafica e video" to listOf("fotocamera", "camera", "foto", "photos", "galleria", "gallery", "canva", "capcut", "lightroom", "photoshop", "snapseed", "figma", "inshot"),
        "Vita quotidiana" to listOf("mappe", "maps", "meteo", "weather", "orologio", "clock", "sveglia", "notizie", "news", "salute", "health", "fit", "banca", "bank", "paypal", "revolut", "postepay", "amazon", "ebay", "vinted", "uber", "booking", "trenitalia", "oebb", "öbb", "wallet", "portafoglio", "torcia"),
        "Sistema" to listOf("impostazioni", "settings", "archivio", "file", "files", "play store", "store", "sicurezza", "security", "backup", "vpn", "nordvpn", "proton", "orologio", "registratore", "recorder", "sim", "strumenti"),
    )

    /** Categoria automatica a zero token (coerente con Kestra OS sul PC). */
    fun categorize(name: String, pkg: String = ""): String {
        val hay = " ${name.lowercase()} ${pkg.lowercase().replace('.', ' ')} "
        for ((cat, words) in CATEGORIES) {
            for (w in words) {
                if (w.length <= 3) {
                    if (hay.contains(" $w ")) return cat
                } else if (hay.contains(w)) {
                    return cat
                }
            }
        }
        return "Altro"
    }

    private fun drawableToBase64(d: Drawable, size: Int = 64): String = runCatching {
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        d.setBounds(0, 0, size, size)
        d.draw(canvas)
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 85, out)
        if (d !is BitmapDrawable || d.bitmap != bmp) bmp.recycle()
        "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }.getOrDefault("")

    /** Elenco JSON di tutte le app installate con icona reale PNG base64 e categoria automatica (con cache 5 min). */
    @Synchronized
    fun installedAppsJson(ctx: Context, forceRefresh: Boolean = false): String {
        val now = System.currentTimeMillis()
        val hit = cachedAppsJson
        if (!forceRefresh && hit != null && now - cachedAtMs < 300_000L) return hit
        val json = runCatching {
            val pm = ctx.packageManager
            val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val seen = HashSet<String>()
            val list = pm.queryIntentActivities(launcher, 0)
                .filter { it.activityInfo.packageName != ctx.packageName && seen.add(it.activityInfo.packageName) }
                .map { ri ->
                    val name = ri.loadLabel(pm).toString().trim().ifBlank { ri.activityInfo.packageName }
                    val pkg = ri.activityInfo.packageName
                    val icon = runCatching { drawableToBase64(ri.loadIcon(pm)) }.getOrDefault("")
                    Triple(name, pkg, icon)
                }
                .sortedBy { it.first.lowercase() }
            buildJsonArray {
                for ((name, pkg, icon) in list) {
                    add(buildJsonObject {
                        put("name", name)
                        put("pkg", pkg)
                        put("cat", categorize(name, pkg))
                        if (icon.isNotEmpty()) put("icon", icon)
                    })
                }
            }.toString()
        }.getOrDefault("[]")
        cachedAppsJson = json
        cachedAtMs = now
        return json
    }

    /** Apre un'app direttamente dal package name (istantaneo dal cassetto App di Kestra OS Mobile). */
    fun openPackage(ctx: Context, pkg: String): Boolean = runCatching {
        val intent = ctx.packageManager.getLaunchIntentForPackage(pkg) ?: return false
        ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }.getOrDefault(false)

    /** True se Kestra è attualmente impostata come schermata Home (Launcher) predefinita di Android. */
    fun isDefaultLauncher(ctx: Context): Boolean = runCatching {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val res = ctx.packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
        res?.activityInfo?.packageName == ctx.packageName
    }.getOrDefault(false)

    /** Apre la schermata di Android per scegliere Kestra come App Home predefinita (o tornare al vecchio launcher). */
    fun openHomeSettings(ctx: Context) {
        val intents = listOf(
            Intent(AndroidSettings.ACTION_HOME_SETTINGS),
            Intent(AndroidSettings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS),
            Intent(AndroidSettings.ACTION_SETTINGS),
        )
        for (i in intents) {
            if (runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true }.getOrDefault(false)) return
        }
    }

    /** Apre le impostazioni di sistema del telefono. */
    fun openDeviceSettings(ctx: Context) {
        runCatching { ctx.startActivity(Intent(AndroidSettings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    /** Rete per la barra di stato di Kestra OS Mobile: online e se è Wi-Fi. */
    fun networkJson(ctx: Context): String = runCatching {
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
        val caps = cm.getNetworkCapabilities(cm.activeNetwork)
        val online = caps?.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        val wifi = caps?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) == true
        buildJsonObject {
            put("online", online)
            put("wifi", wifi)
        }.toString()
    }.getOrDefault("{}")

    /** Livello batteria e stato carica per la barra di Kestra OS Mobile. */
    fun batteryJson(ctx: Context): String = runCatching {
        val i = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = i?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = i?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val status = i?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val pct = if (level >= 0 && scale > 0) (level * 100) / scale else -1
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        buildJsonObject {
            put("level", pct)
            put("charging", charging)
        }.toString()
    }.getOrDefault("{}")
}
