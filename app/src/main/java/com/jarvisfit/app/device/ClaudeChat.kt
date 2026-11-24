package com.jarvisfit.app.device

/**
 * Logica pura della "modalità Claude" (nessuna dipendenza Android → testabile su JVM).
 *
 * Kestra fa da ponte vocale con l'app ufficiale di Claude, dove la voce non funziona dentro i progetti:
 * legge ad alta voce le risposte nuove e scrive nella chat ciò che Alessio detta.
 * Non conosciamo gli id interni dell'app di Claude (e possono cambiare a ogni aggiornamento), quindi tutto
 * si basa su ciò che si vede: blocchi di testo nella lista della conversazione, in ordine.
 */
object ClaudeChat {
    const val PACKAGE = "com.anthropic.claude"

    /** Un blocco di testo della conversazione, nell'ordine dello schermo. */
    data class Block(val text: String, val clickable: Boolean = false)

    fun norm(s: String): String = s.lowercase()
        .replace(Regex("[*_`#>]"), "")
        .replace(Regex("\\s+"), " ")
        .trim()

    // Etichette dell'interfaccia di Claude (pulsanti, modelli, avvisi): mai da leggere come risposta.
    private val uiLabel = Regex(
        "^(?:copy|copia|retry|riprova|edit|modifica|share|condividi|stop|interrompi|send|invia|" +
            "claude|opus.*|sonnet.*|haiku.*|fable.*|thinking.*|thought for.*|pensando.*|ragionamento.*|" +
            "claude can make mistakes.*|claude può commettere errori.*|reply to claude.*|rispondi a claude.*|" +
            "good response|bad response|risposta buona|risposta non buona|read aloud|leggi ad alta voce|" +
            "\\d{1,2}[:.]\\d{2}(?: ?[ap]m)?|today|oggi|yesterday|ieri|new chat|nuova chat|project.*|progetto.*)$",
        RegexOption.IGNORE_CASE,
    )

    /** Vero se il blocco è testo di un messaggio e non un pulsante o un'etichetta. */
    fun isMessageText(b: Block): Boolean {
        val t = b.text.trim()
        if (t.length < 2) return false
        if (uiLabel.matches(norm(t))) return false
        // Un pulsante con poche parole e senza punteggiatura è quasi sempre un comando dell'interfaccia.
        if (b.clickable) {
            val words = t.split(Regex("\\s+")).size
            if (words <= 3 && !t.contains(Regex("[.!?,;:]"))) return false
        }
        return true
    }

    /** Vero se il testo di un pulsante indica che Claude sta ancora scrivendo (tasto per interrompere). */
    fun isStopButton(label: String): Boolean =
        norm(label).let { it.length <= 30 && Regex("^(?:stop|interrompi|ferma|annulla risposta)\\b").containsMatchIn(it) }

    private val fileRegex = Regex("(?i)(?:^|[\\s\"'(])([\\p{L}\\p{N}_][\\p{L}\\p{N}_ .()\\-]{0,78}\\.(?:pdf|docx?|xlsx?|pptx?|csv|md|txt|zip|png|jpe?g|html?|py|json))(?=$|[\\s\"'),.;:])")

    /**
     * Nome di un file preparato da Claude nell'etichetta di un riquadro ("Lezione_B2.pdf", "Scarica piano.docx").
     * null se l'etichetta non nomina un file. Serve a dire "Claude ha preparato il file…" e ad aprirlo.
     */
    fun fileName(label: String): String? {
        if (label.length > 160) return null
        return fileRegex.find(label)?.groupValues?.get(1)?.trim()?.takeIf { it.length >= 5 }
    }

    /** Vero se il testo di un pulsante è il tasto per inviare il messaggio. */
    fun isSendButton(label: String): Boolean =
        norm(label).let { it.length <= 30 && Regex("^(?:send|invia|submit|manda)\\b").containsMatchIn(it) }

    private fun sameText(a: String, b: String): Boolean {
        val x = norm(a); val y = norm(b)
        if (x.isEmpty() || y.isEmpty()) return false
        if (x == y) return true
        // Il messaggio inviato può comparire con una parola corretta o un a capo diverso: basta una forte somiglianza.
        val short = if (x.length <= y.length) x else y
        val long = if (x.length <= y.length) y else x
        return short.length >= 12 && long.startsWith(short.take(maxOf(12, short.length * 4 / 5)))
    }

    /**
     * La risposta di Claude in corso, aggiornata con ciò che si vede adesso, oppure null se non ce n'è.
     *
     * - [seen]: blocchi già letti o già presenti quando è partita la modalità (mai riletti).
     * - [sent]: l'ultimo messaggio di Alessio: la risposta è ciò che viene DOPO di lui.
     * - [current]: i pezzi della risposta già raccolti. Servono quando la risposta è così lunga che il messaggio
     *   di Alessio è uscito dallo schermo (la lista di Claude non tiene più in memoria ciò che non si vede).
     *
     * Senza nessun punto fermo (chat cambiata, schermo scorso molto in alto) non si legge niente:
     * meglio tacere che rileggere una conversazione vecchia.
     */
    fun update(blocks: List<Block>, seen: Set<String>, sent: String?, current: List<String> = emptyList()): List<String>? {
        val msgs = blocks.filter { isMessageText(it) }.map { it.text.trim() }
        fun after(i: Int) = msgs.drop(i + 1).filter { norm(it) !in seen && (sent == null || !sameText(it, sent)) }
        if (!sent.isNullOrBlank()) {
            val i = msgs.indexOfLast { sameText(it, sent) }
            if (i >= 0) return after(i).ifEmpty { null }
        }
        // Il messaggio inviato non si vede più: ci si aggancia all'ultimo pezzo già raccolto (che intanto può essere cresciuto).
        for (k in current.indices.reversed()) {
            val known = norm(current[k])
            if (known.length < 2) continue
            val j = msgs.indexOfLast { norm(it).startsWith(known) }
            if (j >= 0) return current.take(k) + msgs.drop(j).filter { norm(it) !in seen }
        }
        val i = msgs.indexOfLast { norm(it) in seen }
        if (i >= 0) return after(i).ifEmpty { null }
        return null
    }

    /** I testi di messaggio visibili (per segnarli come già visti). */
    fun messages(blocks: List<Block>): List<String> = blocks.filter { isMessageText(it) }.map { it.text.trim() }

    /** Divide la risposta in pezzi per la voce (il motore vocale non legge testi troppo lunghi in un colpo). */
    fun chunks(parts: List<String>, max: Int = 1200): List<String> {
        val out = mutableListOf<String>()
        for (p in parts) {
            var rest = p.trim()
            while (rest.length > max) {
                val cut = rest.lastIndexOfAny(charArrayOf('.', '!', '?', '\n'), max).takeIf { it > max / 3 } ?: rest.lastIndexOf(' ', max).takeIf { it > 0 } ?: max
                out += rest.substring(0, cut + 1).trim()
                rest = rest.substring(cut + 1).trim()
            }
            if (rest.isNotEmpty()) out += rest
        }
        return out
    }

    private val EN_WORDS = setOf(
        "the", "and", "is", "are", "was", "were", "you", "your", "it", "this", "that", "of", "to", "in", "for", "with", "on",
        "have", "has", "do", "does", "did", "not", "can", "will", "would", "should", "what", "how", "why", "which", "when",
        "be", "been", "my", "me", "we", "they", "there", "here", "an", "a", "or", "but", "if", "so", "about", "great", "good",
        "yes", "sentence", "word", "correct", "try", "again", "let's", "here's", "it's", "i'm", "don't", "now", "next",
    )
    private val IT_WORDS = setOf(
        "il", "lo", "la", "le", "gli", "un", "una", "di", "da", "che", "e", "è", "non", "per", "con", "su", "del", "della",
        "dei", "delle", "nel", "nella", "sono", "sei", "hai", "ho", "abbiamo", "come", "perché", "quando", "dove", "questo",
        "questa", "quello", "anche", "ma", "se", "più", "molto", "bene", "frase", "parola", "giusto", "corretto", "prova",
        "ancora", "ora", "adesso", "poi", "cosa", "mi", "ti", "ci", "si", "vuoi", "puoi", "esempio", "significa", "ecco",
    )

    /**
     * Lingua prevalente di un testo: "en" o "it". Le risposte di Claude possono essere in tutte e due:
     * spiegazioni in italiano, esercizi in inglese. Serve alla voce (accento giusto) e all'ascolto (lingua giusta).
     */
    fun language(text: String): String {
        val words = text.lowercase().split(Regex("[^a-zàèéìòóù']+")).filter { it.isNotEmpty() }
        val en = words.count { it in EN_WORDS }
        val ita = words.count { w -> w in IT_WORDS } + Regex("[àèéìòù]").findAll(text.lowercase()).count()
        return if (en > ita) "en" else "it"
    }

    // ---------------------------------------------------------------- comandi a voce

    private fun cmd(s: String) = s.lowercase().replace(Regex("[^a-z0-9àèéìòóù ]"), " ").replace(Regex("\\s+"), " ").trim()

    private val startRegex = Regex(
        "^(?:(?:ehi |ok |ciao )?(?:kestra|chestra) )?(?:attiva |avvia |apri |accendi |entra in |vai in |passa in |metti )?(?:la )?" +
            "(?:modalit[aà] claude|modalit[aà] cloud|claude mode|cloud mode|ponte (?:con|per) claude|leggimi claude|leggi claude|parla con claude|collegati a claude)" +
            "(?: (?:per favore|grazie|kestra))*" +
            "(?: (?:sul |nel |con il |con |per il |per |nel |e apri (?:il )?|apri (?:il )?)?progetto (.+?))?(?: (?:per favore|grazie))*$"
    )

    /** "Kestra, modalità Claude": accende il ponte (riconosciuto sul telefono, senza passare dal server). */
    fun isStartPhrase(text: String): Boolean = startRegex.matches(cmd(text))

    /** Il progetto di Claude nominato nella frase di accensione ("modalità Claude, progetto Monomitos"), o null. */
    fun startProject(text: String): String? = startRegex.matchEntire(cmd(text))?.groupValues?.getOrNull(1)?.trim()?.ifEmpty { null }

    private val stopRegex = Regex(
        "^(?:ok |okay |grazie )?(?:basta|stop|esci|exit|quit|fine|ferma|chiudi|end|disattiva|spegni)" +
            "(?: (?:kestra|chestra|claude|cloud|modalit[aà] claude|modalit[aà] cloud|claude mode|cloud mode|the mode|mode|reading|leggere|grazie|thanks|please|now|così|cosi))*$"
    )

    /** "Basta", "stop", "esci dalla modalità Claude": chiude il ponte. Deve essere tutta la frase. */
    fun isStopPhrase(text: String): Boolean {
        val c = cmd(text).replace(Regex("\\b(?:dalla|della|la|from|the)\\b"), " ").replace(Regex("\\s+"), " ").trim()
        return stopRegex.matches(c)
    }

    // ---------------------------------------------------------------- Kestra che usa Claude da sola

    /** Cosa leggere: un progetto per nome, quello già aperto ([current]) o la lista dei progetti ([list]). */
    data class Study(val project: String?, val current: Boolean, val list: Boolean)

    private val studyVerb = Regex(
        "\\b(?:informati|informarti|informa|studia|studiati|leggi|leggiti|guarda|guardati|scopri|controlla|occhiata|" +
            "riassumi|riassumimi|aggiornati|cerca|vedi|ripassa|ripassati|dimmi cosa c e|dimmi cosa ce|dimmi cosa c è|cosa c e|cosa ce)\\b"
    )
    private val projectStop = setOf("su", "sul", "di", "del", "della", "nell", "nella", "nel", "in", "dentro", "e", "che", "per",
        "claude", "cloud", "app", "a", "da", "dal", "con", "cosa", "come", "poi", "quindi")

    private fun projectName(c: String): String? {
        val m = Regex("\\bprogetto ([a-z0-9àèéìòóù ]+)").find(c) ?: return null
        val words = m.groupValues[1].split(" ").takeWhile { it !in projectStop }
        return words.take(4).joinToString(" ").ifBlank { null }
    }

    /**
     * "Kestra, informati sul progetto Monomitos su Claude", "guarda su Claude cosa c'è nei progetti":
     * Kestra apre l'app di Claude da sola, legge e ti riassume (non è la modalità a voce). Null se non è questo.
     */
    fun studyRequest(text: String): Study? {
        val c = cmd(text)
        if (!Regex("\\b(?:claude|cloud)\\b").containsMatchIn(c) || !studyVerb.containsMatchIn(c)) return null
        if (isStartPhrase(text) || askRequest(text) != null) return null
        val name = projectName(c)
        val plural = Regex("\\bprogetti\\b").containsMatchIn(c)
        val singular = Regex("\\bprogetto\\b").containsMatchIn(c)
        return when {
            name != null -> Study(name, current = false, list = false)
            singular -> Study(null, current = true, list = false)
            plural -> Study(null, current = false, list = true)
            else -> Study(null, current = true, list = false)
        }
    }

    private val workRegex = Regex(
        "^(?:(?:ehi |ok |dai )?(?:kestra|chestra) )?(?:allora |dai |ok )?(?:facciamo|lavoriamo|continuiamo|riprendiamo|andiamo avanti con|torniamo|iniziamo|cominciamo|fammi fare|apri|riapri)" +
            "(?: (?:a|al|alla|allo|sul|sulla|con|col|il|la|lo|un|una|di|da))*" +
            " (?:(?:progetto|lezione(?: di)?) ([a-z0-9àèéìòóù ]+?)|([a-z0-9àèéìòóù ]+?) su (?:claude|cloud))(?: su (?:claude|cloud))?(?: (?:per favore|grazie|adesso|ora))*$"
    )

    /**
     * "Facciamo il progetto B2", "riprendiamo la lezione di inglese", "lavoriamo a Monomitos su Claude": si lavora
     * DAL VIVO in quel progetto di Claude (apre la chat più recente, dice dove eravate rimasti, poi modalità Claude).
     * Ritorna il nome del progetto, o null.
     */
    fun workRequest(text: String): String? {
        val m = workRegex.matchEntire(cmd(text)) ?: return null
        val name = (m.groupValues[1].ifBlank { m.groupValues[2] }).trim()
        return name.split(" ").takeWhile { it !in projectStop }.take(4).joinToString(" ").ifBlank { null }
    }

    data class Ask(val project: String?, val question: String)

    private val askRegex = Regex(
        "^(?:(?:ehi |ok )?(?:kestra|chestra) )?(?:chiedi|domanda|fai una domanda|scrivi|manda un messaggio) a (?:claude|cloud)" +
            "(?: (?:nel|sul|del|dal|nella|per il) progetto ([a-z0-9àèéìòóù]+)(?: ([a-z]?[0-9][a-z0-9]?))?)?" +
            "(?: (?:se|che|di|questo|questa|questo messaggio))? (.{3,})$"
    )

    /** "Chiedi a Claude nel progetto Monomitos se il post di oggi va bene": una domanda singola, la risposta te la legge. */
    fun askRequest(text: String): Ask? {
        val m = askRegex.matchEntire(cmd(text)) ?: return null
        val project = listOf(m.groupValues[1], m.groupValues[2]).filter { it.isNotBlank() }.joinToString(" ").ifBlank { null }
        // La domanda si prende dal testo originale (maiuscole e punteggiatura), togliendo l'inizio del comando.
        val q = m.groupValues[3].trim()
        val orig = text.trim()
        val from = (orig.length - q.length - 6).coerceAtLeast(0)
        val idx = orig.lowercase().indexOf(q.split(" ").first(), from)
        val question = if (idx >= 0) orig.substring(idx).trim() else q
        return Ask(project, question)
    }

    private val navRegex = Regex(
        "^(?:(?:kestra|chestra) )?(?:apri|aprimi|vai|torna|entra|passa|cerca|mostrami)(?: (?:a|al|alla|allo|nel|nella|nei|sul|sulla|in|il|la|lo|i|le|un|una))* " +
            "(?:progett[oi]|chat|conversazion[ei]|cronologia|lista|elenco|home)\\b.*|^(?:(?:kestra|chestra) )?(?:nuova chat|nuova conversazione)\\b.*"
    )

    /** "Apri il progetto inglese", "torna alla chat", "nuova chat": muoversi nell'app di Claude (lo fa l'agente del telefono). */
    fun isNavPhrase(text: String): Boolean = navRegex.matches(cmd(text))

    private val repeatRegex = Regex(
        "^(?:ripeti|ripetilo|ripeti per favore|rileggi|rileggilo|repeat|repeat that|repeat please|repeat it|say it again|say that again|again please|read it again|one more time)$"
    )

    /** "Ripeti" / "repeat": rilegge l'ultima risposta. */
    fun isRepeatPhrase(text: String): Boolean = repeatRegex.matches(cmd(text))
}
