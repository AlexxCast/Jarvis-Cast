package com.jarvisfit.app.device

import android.content.Context
import com.jarvisfit.app.JarvisApp
import com.jarvisfit.app.net.Cloud
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock

/**
 * Compiti ripetuti ("ogni giorno alle 21 ..."): il server manda [ROUTINE:id|tipo] quando tocca,
 * il telefono lo esegue e risponde sempre com'è andata. Il server riprova se fallisce (al massimo 3 volte)
 * e, se il telefono è bloccato o occupato, aspetta senza contarlo come tentativo.
 */
object RoutineRunner {
    /** Lo stesso avviso letto due volte (servizio e pagina): si esegue una volta sola. */
    private val seen = mutableMapOf<String, Long>()

    fun run(ctx: Context, id: String, kind: String) {
        val app = ctx.applicationContext
        val now = System.currentTimeMillis()
        synchronized(seen) {
            if (now - (seen[id] ?: 0L) < 5 * 60_000L) return
            seen[id] = now
        }
        JarvisApp.scope.launch {
            if (kind == "statistiche_instagram") {
                val r = PhoneAgent.taskLock.withLock { SocialPoster.takeStats(app) }
                Cloud.routineDone(id, r.ok, r.why, r.deferred)
                return@launch
            }
            val rt = Cloud.routine(id) ?: return@launch
            PhoneAgent.notReady(app)?.let { Cloud.routineDone(id, false, it, deferred = true); return@launch }
            if (PhoneAgent.running || PhoneAgent.taskLock.isLocked) {
                Cloud.routineDone(id, false, "il telefono era occupato in un altro compito", deferred = true)
                return@launch
            }
            val out = PhoneAgent.taskLock.withLock {
                PhoneAgent.runTask(app, "${rt.goal} (compito ripetuto che il Capo ha programmato: eseguilo fino in fondo)", confirmed = true)
            }
            if (!out.ok) JarvisAccessibility.instance?.home()
            Cloud.routineDone(id, out.ok, out.say.ifBlank { if (out.ok) "fatto" else "mi sono fermata a metà" })
        }
    }
}
