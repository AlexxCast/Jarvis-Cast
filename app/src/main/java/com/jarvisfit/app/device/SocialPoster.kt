package com.jarvisfit.app.device

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import com.jarvisfit.app.JarvisApp
import com.jarvisfit.app.R
import com.jarvisfit.app.net.Cloud
import com.jarvisfit.app.voice.Speaker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Monomythos: quando Centro social ha un post che non riesce a pubblicare da solo (TikTok nella posta,
 * Instagram senza chiavi Meta), Kestra lo pubblica dal telefono come farebbe il Capo:
 * salva il video in galleria, copia il testo giusto negli appunti, lo condivide all'app, incolla
 * il testo e pubblica. Dopo Instagram fa gli screenshot delle statistiche e li carica in Centro social.
 *
 * Pubblicare non si può annullare: di base Kestra chiede con una notifica ("Pubblica" / "Salta").
 * Senza chiedere solo se il Capo lo ha scelto in Impostazioni › Monomythos.
 */
object SocialPoster {
    const val ACTION_PUBLISH = "com.jarvisfit.app.SOCIAL_PUBLISH"
    const val ACTION_SKIP = "com.jarvisfit.app.SOCIAL_SKIP"
    private const val NOTIF_BASE = 5300
    private val PACKAGES = mapOf(
        "tiktok" to listOf("com.zhiliaoapp.musically", "com.ss.android.ugc.trill"),
        "instagram" to listOf("com.instagram.android"),
    )
    private val NAMES = mapOf("tiktok" to "TikTok", "instagram" to "Instagram")
    /** Un compito alla volta sullo schermo: TikTok, Instagram, statistiche e compiti ripetuti non si accavallano. */
    private val lock get() = PhoneAgent.taskLock
    /** Stesso post arrivato due volte (servizio e pagina leggono lo stesso avviso): si offre una volta sola ogni 10 minuti. */
    private val seen = mutableMapOf<String, Long>()

    private fun notifId(key: String, platform: String) = NOTIF_BASE + ((key + platform).hashCode() and 0x1ff)

    /** Il server ha trovato un post nuovo ([SOCIAL_POST:key|platform] nell'inbox). */
    fun offer(ctx: Context, key: String, platform: String) {
        val app = ctx.applicationContext
        val now = System.currentTimeMillis()
        synchronized(seen) {
            if (now - (seen["$key|$platform"] ?: 0L) < 10 * 60_000L) return
            seen["$key|$platform"] = now
        }
        JarvisApp.scope.launch {
            val post = Cloud.socialItem(key, platform) ?: return@launch
            // Automatico solo se il Capo l'ha scelto; col telefono bloccato publish lo segna "rimandato" e il server riprova.
            if (post.auto) publish(app, post, confirmed = true)
            else ask(app, post, PhoneAgent.notReady(app))
        }
    }

    /** Dalla notifica: "Pubblica" (conferma del Capo) o "Salta". */
    fun onAction(ctx: Context, action: String, key: String, platform: String) {
        val app = ctx.applicationContext
        NotificationManagerCompat.from(app).cancel(notifId(key, platform))
        JarvisApp.scope.launch {
            if (action == ACTION_SKIP) { Cloud.socialDone(key, platform, false, "saltato dal Capo"); return@launch }
            val post = Cloud.socialItem(key, platform) ?: run { info(app, notifId(key, platform), "Questo post non c'è più: forse è già stato pubblicato."); return@launch }
            publish(app, post, confirmed = true)
        }
    }

    private fun ask(ctx: Context, post: Cloud.SocialPost, why: String?) {
        val id = notifId(post.key, post.platform)
        fun pi(action: String, code: Int) = PendingIntent.getBroadcast(ctx, id * 2 + code,
            Intent(ctx, SocialReceiver::class.java).setAction(action).putExtra("key", post.key).putExtra("platform", post.platform),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val name = NAMES[post.platform] ?: post.platform
        val text = "«${post.title}»\n\n${post.caption.take(300)}" + (why?.let { "\n\nPer pubblicare: $it." } ?: "")
        val publish = NotificationCompat.Action.Builder(0, "Pubblica", pi(ACTION_PUBLISH, 0))
            .setAuthenticationRequired(true) // si sblocca il telefono prima: serve lo schermo libero
            .build()
        val n = NotificationCompat.Builder(ctx, JarvisApp.CH_POPUP)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Post Monomythos pronto per $name")
            .setContentText(post.title)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .addAction(publish)
            .addAction(0, "Salta", pi(ACTION_SKIP, 1))
            .build()
        runCatching { NotificationManagerCompat.from(ctx).notify(id, n) }
    }

    private fun info(ctx: Context, id: Int, text: String) {
        val n = NotificationCompat.Builder(ctx, JarvisApp.CH_POPUP)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Monomythos")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .build()
        runCatching { NotificationManagerCompat.from(ctx).notify(id, n) }
    }

    private suspend fun publish(ctx: Context, post: Cloud.SocialPost, confirmed: Boolean) = lock.withLock {
        val id = notifId(post.key, post.platform)
        val name = NAMES[post.platform] ?: post.platform
        PhoneAgent.notReady(ctx)?.let {
            // Non è un tentativo fallito: il server riprova tra 20 minuti senza contarlo.
            Cloud.socialDone(post.key, post.platform, false, it, deferred = true)
            ask(ctx, post, it)
            return@withLock
        }
        val pkg = PACKAGES[post.platform].orEmpty().firstOrNull { installed(ctx, it) }
            ?: run { fail(ctx, post, id, "$name non è installata sul telefono"); return@withLock }
        Speaker.init(ctx)
        Speaker.speak("Pubblico il post di Monomythos su $name.")
        val uri = withContext(Dispatchers.IO) { runCatching { download(ctx, post) }.getOrNull() }
            ?: run { fail(ctx, post, id, "non riesco a scaricare il video"); return@withLock }
        // Il testo giusto per questo social negli appunti: poi si incolla, come a mano.
        runCatching { ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Monomythos", post.caption)) }
        // CLEAR_TASK: ogni tentativo riparte da un editor pulito, mai da una schermata lasciata a metà.
        val share = Intent(Intent.ACTION_SEND).setType("video/mp4").setPackage(pkg)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        if (runCatching { ctx.startActivity(share) }.isFailure) { fail(ctx, post, id, "$name non accetta il video condiviso"); return@withLock }
        delay(4_000) // l'editor dell'app si apre e carica il video
        // Ricetta fissa del server per le schermate di pubblicazione; il modello solo se lo schermo è diverso dal solito.
        val out = PhoneAgent.runTask(ctx, goalFor(post), confirmed = confirmed, clip = post.caption, speakEnd = false, recipe = post.platform)
        if (!out.ok) {
            JarvisAccessibility.instance?.home()
            fail(ctx, post, id, out.say.ifBlank { "mi sono fermata a metà" })
            return@withLock
        }
        Cloud.socialDone(post.key, post.platform, true, out.say)
        info(ctx, id, "Pubblicato su $name: «${post.title}». Controllo che sia online appena arrivano le statistiche.")
        Speaker.speak("Fatto, il post è su $name.")
        if (post.platform == "instagram" && post.stats) {
            delay(20_000) // lascia finire il caricamento del reel
            val r = takeStats(ctx)
            info(ctx, id + 1, if (r.ok) r.why else "Statistiche Instagram non prese: ${r.why}. Riprovo stasera.")
            if (!r.ok) Cloud.socialStatsFailed(r.why, r.deferred)
        }
        Unit
    }

    private suspend fun fail(ctx: Context, post: Cloud.SocialPost, id: Int, why: String) {
        Cloud.socialDone(post.key, post.platform, false, why)
        // Il post resta da fare: con "Pubblica senza chiedere" riprovo da sola, la notifica permette di riprovare subito.
        ask(ctx, post, if (post.auto) "non riuscito ($why), riprovo da sola tra 20 minuti" else "ultimo tentativo non riuscito ($why)")
        Speaker.speak("Non sono riuscita a pubblicare su ${NAMES[post.platform] ?: post.platform}: $why." + if (post.auto) " Riprovo tra poco." else "")
    }

    /** Obiettivo per l'agente: il video è già nell'app, il testo è negli appunti. */
    fun goalFor(post: Cloud.SocialPost): String {
        val common = "Il testo della descrizione è già negli appunti: nel campo della descrizione/didascalia usa la mossa paste, non scriverlo a mano e non cambiarlo. " +
            "Non aggiungere suoni, filtri, effetti, tag o luoghi e non toccare le impostazioni. Se compare una finestra di benvenuto o un suggerimento, chiudila. " +
            "Pubblica solo questo video: è il compito che il Capo ha confermato."
        return when (post.platform) {
            "tiktok" -> "Pubblica su TikTok il video di Monomythos «${post.title}». Il video è già stato condiviso a TikTok e si sta aprendo il suo editor. " +
                "Vai avanti con Avanti/Next senza modificare il video fino alla schermata con il campo della descrizione. $common Poi tocca Pubblica (Post) e chiudi con done quando il video è in caricamento o pubblicato."
            else -> "Pubblica su Instagram come Reel il video di Monomythos «${post.title}». Il video è già stato condiviso a Instagram. " +
                "Se Instagram chiede dove condividerlo scegli Reel (se non c'è, Post/Feed; mai Storia né Messaggi). Vai avanti con Avanti/Next senza modificare il video fino alla schermata della didascalia. $common Poi tocca Condividi (Share) e chiudi con done quando il reel è in caricamento o pubblicato."
        }
    }

    private const val STATS_GOAL = "Instagram è aperta: vai alle statistiche del profilo. Tocca il tuo profilo (icona in basso a destra), poi Dashboard professionale o Statistiche/Insight, " +
        "e apri la panoramica degli ultimi 7 o 30 giorni (account raggiunti, interazioni, follower). Fermati con done appena i numeri sono sullo schermo. " +
        "Solo lettura: non pubblicare, non promuovere, non modificare nulla e non toccare Metti in evidenza/Boost."
    /** Parole che ci sono solo nella pagina delle statistiche: prima di fotografare si controlla di essere nel posto giusto. */
    private val STATS_WORDS = Regex("(?i)(account raggiunti|accounts reached|interazioni|engagement|copertura|reach|visualizzazioni|views|panoramica|overview|insight|statistiche|follower)")

    /** Esito degli screenshot: ok, frase per il Capo, deferred = non si è potuto provare (telefono bloccato o occupato). */
    data class StatsResult(val ok: Boolean, val why: String, val deferred: Boolean = false)

    /** Statistiche richieste dal server (ogni giorno all'ora scelta): screenshot e caricamento, con l'esito vero. */
    fun onStatsRequest(ctx: Context) {
        val app = ctx.applicationContext
        JarvisApp.scope.launch {
            val r = lock.withLock { takeStats(app) }
            if (!r.ok) Cloud.socialStatsFailed(r.why, r.deferred)
            info(app, NOTIF_BASE + 0x200, if (r.ok) r.why else "Statistiche Instagram non prese: ${r.why}." + if (r.deferred) " Riprovo tra poco." else "")
        }
    }

    /**
     * Apre Instagram da capo, arriva alle statistiche, controlla che siano sullo schermo, fa 3 screenshot (PNG, come
     * quelli che carica Centro social) e li carica in instagram_screen/. Da chiamare con [lock] preso.
     */
    suspend fun takeStats(ctx: Context): StatsResult {
        PhoneAgent.notReady(ctx)?.let { return StatsResult(false, it, deferred = true) }
        if (Build.VERSION.SDK_INT < 30) return StatsResult(false, "per gli screenshot serve Android 11 o più")
        val pkg = PACKAGES["instagram"].orEmpty().firstOrNull { installed(ctx, it) } ?: return StatsResult(false, "Instagram non è installata")
        val open = ctx.packageManager.getLaunchIntentForPackage(pkg)?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        if (open == null || runCatching { ctx.startActivity(open) }.isFailure) return StatsResult(false, "Instagram non si apre")
        delay(3_500)
        val out = PhoneAgent.runTask(ctx, STATS_GOAL, speakEnd = false)
        val svc = JarvisAccessibility.instance ?: return StatsResult(false, "accessibilità spenta", deferred = true)
        if (!out.ok) { svc.home(); return StatsResult(false, out.say.ifBlank { "non trovo le statistiche" }) }
        delay(1_500)
        if (!STATS_WORDS.containsMatchIn(svc.snapshot().items.joinToString(" ") { it.text })) { svc.home(); return StatsResult(false, "sullo schermo non vedo le statistiche") }
        val shots = mutableListOf<String>()
        svc.capture()?.let { shots += png(it) }
        repeat(2) {
            svc.scroll(null, down = true)
            delay(1_800)
            svc.capture()?.let { shots += png(it) }
        }
        svc.home()
        if (shots.isEmpty()) return StatsResult(false, "non riesco a fare lo screenshot (riattiva Kestra in Accessibilità)")
        val err = Cloud.socialStats(shots)
        return if (err == null) StatsResult(true, "Statistiche Instagram caricate in Centro social (${shots.size} screenshot).") else StatsResult(false, "caricamento non riuscito: $err")
    }

    private fun png(src: Bitmap): String {
        val w = src.width.coerceAtMost(1080)
        val bmp = if (src.width > w) Bitmap.createScaledBitmap(src, w, (src.height * w.toFloat() / src.width).toInt(), true) else src
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    private fun installed(ctx: Context, pkg: String) = runCatching { ctx.packageManager.getPackageInfo(pkg, 0); true }.getOrDefault(false)

    /** Scarica il video nella galleria (Film › Monomythos) e ritorna l'indirizzo da condividere. */
    private fun download(ctx: Context, post: Cloud.SocialPost): Uri {
        val name = "monomythos_" + post.key.substringBefore('@').replace(Regex("[^\\w-]"), "_") + ".mp4"
        val conn = (URL(post.video).openConnection() as HttpURLConnection).apply { connectTimeout = 20_000; readTimeout = 60_000; instanceFollowRedirects = true }
        try {
            if (conn.responseCode !in 200..299) error("download ${conn.responseCode}")
            if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Video.Media.DISPLAY_NAME, name)
                    put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                    put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Monomythos")
                    put(MediaStore.Video.Media.IS_PENDING, 1)
                }
                val resolver = ctx.contentResolver
                val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: error("galleria non disponibile")
                resolver.openOutputStream(uri)!!.use { out -> conn.inputStream.use { it.copyTo(out) } }
                resolver.update(uri, ContentValues().apply { put(MediaStore.Video.Media.IS_PENDING, 0) }, null, null)
                return uri
            }
            val dir = ctx.getExternalFilesDir(Environment.DIRECTORY_MOVIES) ?: error("memoria non disponibile")
            val file = File(dir, name)
            file.outputStream().use { out -> conn.inputStream.use { it.copyTo(out) } }
            return FileProvider.getUriForFile(ctx, ctx.packageName + ".fileprovider", file)
        } finally {
            conn.disconnect()
        }
    }
}

class SocialReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val key = intent.getStringExtra("key") ?: return
        val platform = intent.getStringExtra("platform") ?: return
        SocialPoster.onAction(ctx, intent.action ?: return, key, platform)
    }
}
