package com.jarvisfit.app.net

/**
 * Comandi a voce che il telefono esegue da solo quando il server non si raggiunge (niente rete, Cloudflare giù):
 * "apri WhatsApp", "chiama mamma", "che ore sono". Il resto riceve una risposta breve, senza bloccare nulla.
 */
object OfflineVoice {
    data class Local(val text: String, val device: List<Pair<String, String>> = emptyList())

    private val wake = Regex("^(?:ehi |ciao |ok )?(?:kestra|jarvis)[,!.\\s]*", RegexOption.IGNORE_CASE)
    private val open = Regex("^(?:apri|avvia|lancia|aprimi|fammi vedere)\\s+(?:l'app\\s+|l'applicazione\\s+|app\\s+|il\\s+|la\\s+|le\\s+|lo\\s+|l')?(.{2,40})$")
    private val call = Regex("^(?:chiama|telefona a|telefona|fai una chiamata a)\\s+(.{2,40})$")

    fun answer(raw: String, nowHourMinute: String): Local {
        val t = raw.trim().replace('’', '\'').replace(wake, "").trim().trimEnd('.', '!', '?').lowercase()
        open.find(t)?.let { m ->
            val name = m.groupValues[1].trim()
            return Local("Sono senza rete, ma apro $name.", listOf("open_app" to name))
        }
        call.find(t)?.let { m ->
            val who = m.groupValues[1].trim()
            return Local("Sono senza rete, ma chiamo $who.", listOf("call" to who))
        }
        if (Regex("^(che ore sono|che ora è|che ora e|dimmi l'ora)").containsMatchIn(t)) return Local("Sono le $nowHourMinute.")
        return Local("Non raggiungo il server, ma il telefono funziona: posso aprire app e chiamare i contatti. Il resto lo faccio appena torna la rete.")
    }
}
