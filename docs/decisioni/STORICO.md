# Jarvis: decisioni, flussi di lavoro e ragionamenti

Questo documento raccoglie tutto quello che è stato deciso costruendo Jarvis (novembre 2026), il perché delle scelte e come si lavora sul progetto. Serve a chi riprende il lavoro (una persona o un assistente come Antigravity o Claude) per non rifare domande già risolte e non rompere scelte fatte apposta.

Aggiornalo quando prendi una decisione nuova.

---

## 1. Cos'è Jarvis e cosa vuole Alessio

Jarvis è un assistente personale "a 360 gradi": dieta e sport, agenda, promemoria, memoria della vita quotidiana, controllo del telefono e, più avanti, di tutti i dispositivi (PC Windows, un dispositivo da stanza, un robot).

Richieste di fondo, mai da tradire:

- **I dati non si perdono.** Il diario di dieta e sport (pasti dal 10/10/2026, pesi, attività, chat) viene dalla vecchia app JarvisFit e va conservato sempre. Un backup è in `/mnt/project-files/jarvis/backup/` (cartella del progetto Claude, non nel repo).
- **Un solo APK, poi aggiornamenti dal web.** L'APK esiste solo per quello che un sito non può fare: permessi, microfono a schermo spento, notifiche, controllo del telefono. Tutto il resto (interfaccia, cervello) si aggiorna da solo da git. Un nuovo APK si fa solo quando cambia la parte nativa.
- **L'APK si installa sempre SOPRA quello vecchio, mai disinstallare.** Stesso pacchetto `com.jarvisfit.app`, stessa chiave di firma (certificato v2 SHA-256 `CBE33F52DF0FCE8EF19F5A16A1475D8E4854D23AE0A01047F5AFEA624C2F0E07`). Se la firma cambia, Android rifiuta l'aggiornamento e l'unica via sarebbe disinstallare, perdendo i dati.
- **Interazione dal vivo, senza attese.** I modelli lenti che ragionano si usano solo per compiti che lo richiedono.
- **Modelli gratuiti, con cambio prima che finiscano i crediti.** Il cambio avviene senza perdere la sessione.
- **Memoria persistente e modulare**, usata solo quando serve.
- **Onestà sulle azioni.** Jarvis non deve mai dire "fatto" se non l'ha fatto davvero. Questo è stato un problema reale e molto sentito.
- **La lingua è l'italiano.** Le risposte di Jarvis sono in italiano e brevi.
- **Abbonamenti:** Gemini Pro e Claude. Sono abbonamenti da consumatore e non includono crediti API: per le API si usano i livelli gratuiti dei provider.
- **Luogo:** Alessio vive a Klagenfurt (Austria), fuso orario Europa/Roma.

---

## 2. Architettura

```
web/      interfaccia (HTML/CSS/JS senza build): sfera, chat, oggi, cucina, mente, impostazioni, finestra sopra le app
server/   Cloudflare Worker "jarvis-cast" + Durable Object con SQLite: API, cervello, router dei modelli, memoria, diario, promemoria
app/      app Android (Kotlin): guscio WebView + servizio vocale + controllo del telefono
apple/    vecchia versione iOS, non collegata al cloud
scripts/  strumenti (es. apk_cert.py per controllare la firma)
docs/     guide
```

### Perché così

- **Cloudflare Worker con Durable Object e SQLite.** È gratuito, sempre acceso, tiene le chiavi API lontane dal telefono e ha un database vero per persona.
  - Il token `JARVIS_TOKEN` protegge le API.
  - Le chiavi dei provider sono Secrets del Worker, mai nel codice.
- **Web app senza build** (moduli ES nativi). Così ogni modifica su `main` è subito online e Jarvis stesso può modificarla (vedi "Jarvis programmatore").
- **Android come guscio.**
  - Una WebView carica la web app e un ponte `JarvisNative` dà accesso alle funzioni del telefono.
  - Se non è configurato un server, l'app funziona ancora in "modalità classica" (la vecchia JarvisFit).

### File chiave del server (`server/src/`)

| File | Cosa fa |
|---|---|
| `index.js` | ingresso, controllo del token, file statici |
| `api.js` | tutte le rotte `/api/...` |
| `brain.js` | gestione di un messaggio: contesto, modello, azioni, controllo di onestà |
| `context.js` | costruisce il prompt a moduli (`buildMessages`), regole, recupero di JSON troncato |
| `router.js` + `models.js` | scelta del modello, limiti, cambio di provider |
| `memory.js` | moduli, argomenti, grafo della sfera, livelli |
| `phone.js` | agente che usa il telefono, conferme in sospeso, elenco app |
| `flows.js` | compiti sul telefono imparati e ripetuti senza modello, gatekeeper locale della chat |
| `web.js` | ricerca internet (Gemini con Google Search, fallback Wikipedia) e lettura pagine |
| `weather.js` | meteo vero con Open-Meteo |
| `diet.js`, `nutrition.js` | diario alimentare e sportivo |
| `agenda.js`, `jobs.js`, `places.js` | promemoria, compiti in background, luoghi |
| `coder.js` | Jarvis programmatore (modifica solo `web/` tramite PR) |
| `mood.js`, `ui.js` | umore e riquadri personalizzati |

### File chiave Android (`app/src/main/java/com/jarvisfit/app/`)

| File | Cosa fa |
|---|---|
| `voice/JarvisService.kt` | servizio sempre attivo: parola chiave, ascolto, risposta, voce |
| `voice/VoiceText.kt` | riconosce "Jarvis" e le storpiature comuni (giarvis, garvis, jarbis...) |
| `voice/MicGuard.kt` | libera il microfono quando un'altra app registra |
| `voice/VoiceId.kt`, `VoicePrint.kt` | riconoscimento della voce del proprietario, tutto sul telefono |
| `device/JarvisAccessibility.kt`, `PhoneAgent.kt` | controllo del telefono: legge lo schermo, tocca, scrive |
| `device/Dialer.kt` | telefonate ai contatti |
| `device/Overlay.kt` | finestra sopra le altre app (rete 2D, frasi, grafiche) |
| `device/Places.kt`, `PlaceReceiver.kt` | promemoria per luogo ("quando arrivo a casa") |
| `net/Cloud.kt` | chiamate al server |
| `ui/WebShell.kt` | WebView e ponte `JarvisNative` |

---

## 3. Flusso di lavoro (come si cambia qualcosa)

1. **Si lavora su un branch, mai direttamente su `main`.**
2. **Prima di unire, i test devono passare: `npm test`.** Ci sono oltre 60 test in `server/test/`. Se cambi logica, aggiungi un test. Non si disattiva mai un test per far passare la CI.
3. **Si apre una Pull Request.** La CI su GitHub esegue due controlli:
   - "Server e web (test)";
   - "App Android (test e build)", che è l'unico posto dove si compila l'app Android.
4. **Si unisce (squash) quando la CI è verde.** Alessio approva le unioni dicendo "unisci" o "fai l'APK".
5. **Unire su `main` pubblica tutto da solo:**
   - **Cloudflare (Workers Builds)** pubblica server e web app.
     - Il controllo "Workers Builds" sui branch di anteprima fallisce sempre: è normale e va ignorato.
     - Quello su `main` deve essere verde.
     - Se Cloudflare smette di costruire da solo, la soluzione è scollegare e ricollegare il repo Git in Cloudflare › Impostazioni › Build.
   - **GitHub Actions "Build APK"** compila l'APK firmato con la chiave del PC di Alessio (secret `DEBUG_KEYSTORE_B64`). Lo pubblica nella release `apk-latest` solo se la firma coincide con l'app installata.
     - Link fisso: https://github.com/AlexxCast/Jarvis-Cast/releases/download/apk-latest/Jarvis.apk
6. **Se cambia la parte Android:**
   - aumenta `versionCode` e `versionName` in `app/build.gradle.kts`;
   - verifica la firma con `python3 -I scripts/apk_cert.py Jarvis.apk`.
7. **Se cambia la web app**, aumenta la versione della cache in `web/sw.js` (es. `jarvis-shell-v13` → `v14`). Così il telefono prende subito i file nuovi.
8. **Mai nel repo:** keystore, chiavi API, token. Il file `local.properties`, le build e gli APK sono esclusi.

### Sincronizzazione automatica (`scripts/git_sync.py`)

- `python scripts/git_sync.py -m "messaggio"` fa tutto: fetch, controlli, commit, merge di `origin/main` nel branch, push e apertura della PR (con `gh`, altrimenti stampa il link).
- **Su `main` fa solo pull fast-forward**, mai commit né push. Con modifiche su `main` si ferma; `--branch nome` le sposta su un branch nuovo.
- **Prima del commit controlla le regole:** niente file o testi con credenziali, versione di `web/sw.js` aumentata se cambia `web/`, `versionCode`/`versionName` se cambia `app/`, `npm test` verde (se `npm` non c'è, i test li fa la CI).
- Le novità di `main` entrano con un **merge, mai rebase**: così il push non va mai forzato. Un conflitto annulla l'unione senza perdere nulla.
- `--watch 10` ripete ogni 10 minuti; `--auto-commit` salva da solo le modifiche; `--pull-only` solo aggiornamento.
- È in Python perché gira uguale su Windows (PC di Alessio) e Linux (assistenti).

### Secrets del Worker (Cloudflare)

- **Accesso:** `JARVIS_TOKEN`.
- **Modelli:** `GEMINI_API_KEY`, `GROQ_API_KEY`, `NVIDIA_API_KEY`, `OPENROUTER_API_KEY`, `GITHUB_MODELS_TOKEN`.
- **Modelli opzionali:** `CEREBRAS_API_KEY`, `MISTRAL_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`.
- **Jarvis programmatore:** `GITHUB_TOKEN` (fine-grained, Contents e Pull requests in lettura e scrittura) e `GITHUB_REPO`.
- **Fuso orario:** `TZ_NAME`.
- **Account collegati:** `ACCOUNTS_KEY` (cifra gli accessi, non cambiarla), `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, `MS_CLIENT_ID`/`MS_CLIENT_SECRET`. Istruzioni in `docs/ACCOUNT.md`.

---

## 4. Decisioni per area, con il ragionamento

### Modelli e contesto

- **Router a livelli.** Ogni richiesta va su uno di tre livelli: veloce, ragionamento, immagini.
  - Il router conta richieste e token per provider e **cambia modello all'80% del limite**, prima dell'errore.
  - Se un provider cade, la stessa richiesta riparte su un altro.
- **Le sessioni non si perdono** perché conversazione, riassunto e memoria vivono nel database, non nel modello. Cambiare modello a metà discorso è invisibile.
- **Contesto modulare.** Ogni richiesta riceve:
  - il nucleo e il riepilogo della giornata;
  - solo i moduli che servono (la dieta solo se si parla di cibo);
  - il riassunto e gli ultimi messaggi.

  Tutto viene dimensionato sulla finestra del modello.
- **Modelli che "pensano"** (Gemini Flash non-lite, gpt-oss):
  - ricevono +1500 token e `reasoning_effort: low`, altrimenti restituivano risposte vuote;
  - se un provider rifiuta il parametro, c'è un secondo tentativo senza.
- **Timeout e fallback:** 14 secondi per il livello veloce, 30 per `smart`, 35 per `vision`. Se i modelli `smart` sono esauriti, il router ripiega automaticamente su `fast` invece di fallire.
- **Continuità del discorso:** `buildMessages` dà priorità al riassunto e agli ultimi 6 messaggi (3 scambi), i moduli attivi restano caldi per 5 turni e il modello interpreta eventuali storpiature vocali nel contesto degli ultimi scambi.
- **Formato della risposta del modello:** JSON con `reply, expect_reply, card, topics, mood, actions`. Se `reply` termina con `?`, `expectReply` è forzato a `true` per mantenere il microfono aperto.

### Onestà sulle azioni (problema reale, risolto in PR #22)

Jarvis diceva "ho aggiornato il piano" o "chiamo Marcolino" senza farlo.

- Ogni azione dichiarata viene verificata. Un pasto conta solo se il diario è cambiato davvero.
- Se la risposta dice di aver fatto qualcosa e nessuna azione è andata a buon fine, Jarvis fa **un** secondo tentativo con il modello.
- Se anche il secondo tentativo fallisce, Jarvis risponde onestamente "non sono riuscito a...". Se solo una parte riesce, lo dice.
- **Non togliere questo controllo.**

### Sfera e interfaccia

- **Idea di Alessio:** una rete neurale verde a forma di sfera, stile circuito stampato e cervello, con impulsi. Reagisce quando Jarvis ascolta, pensa, parla e guarda.
- **Versione attuale (v3):**
  - Niente rete finta al centro. Al centro c'è un solo nodo Jarvis.
  - Ogni area è un nodo sulla superficie della sfera, con i sotto-argomenti vicini collegati da piste stile PCB curve.
  - La sfera cresce nodo per nodo.
- **Livelli senza limite.** I rami stanno su gusci, e il livello dipende da tre fattori:
  - 40% dimensione delle informazioni;
  - 30% frequenza d'uso;
  - 30% quanto è personale.

  I rami interni sono i più personali, leggeri e usati. Ci sono fino a 32 foglie per ramo e la telecamera si adatta.
- **L'umore colora la rete e gli impulsi**, con un'onda dal centro. **Non colora lo sfondo:** è una richiesta esplicita di Alessio.
- **Dieta e Sport sono rami separati.** Sport ha un nodo per ogni tipo di attività.
- **Argomenti:**
  - i duplicati si uniscono da soli e i sotto-argomenti si annidano (`topics.parent`);
  - i nomi di app storpiati vengono riportati all'app installata.

  Esempio: Alessio usa davvero un'app chiamata **Joytify**, non Spotify.
- **La chat è nascosta** finché non si apre. Toccando un ramo si fa zoom.
- **Impostazioni › Mente** mostra come Jarvis archivia contesti e progetti.
- **Finestra sopra le altre app (ad app chiusa):**
  - mostra la vera rete di Jarvis appiattita in 2D (`web/net2d.js`, `web/overlay.js`), la frase che sta dicendo e le grafiche;
  - non intercetta mai i tocchi;
  - il token passa nel frammento `#t=` dell'indirizzo, che non viene mai inviato in rete.
- **Grafo 2D in ascolto in background (`web/net2d.js`, `web/overlay.js`, `web/overlay.html`):**
  - Barra compatta (`56x56px` per il grafo, pillola snella fino a `260px` che si chiude a cerchio quando non c'è testo).
  - Modalità `sketch: true`: anello centrale cavo prominente da cui partono raggi dritti di lunghezza sfalsata verso fino a 6 rami principali; da ciascun ramo partono solo 1-2 ampi archi orbitali concentrici o tratti angolati che terminano in un singolo cerchietto cavo (niente file di cerchietti sovrapposti).
- **Sfera 3D, pulizia del ramo Dieta e nodi autonomi (`web/orb.js`, `server/src/memory.js`, `server/src/api.js`):**
  - Il ramo `dieta` mostra solo l'ultimo pasto per fascia (`colazione`, `pranzo`, `cena`, `spuntino`, entro `graphLimits.dieta` predefinito a 5 nodi) e `tidyTopics` scarta automaticamente etichette generiche/meta (`pranzo`, `cena`, `spuntino`, `calorie`, `gestione nodi`, `modulo dieta`); l'azione `clean_graph` e `GraphAgent.detectCleanCommand` riducono davvero i nodi quando l'utente chiede di snellire o sistemare un ramo.
  - Ridimensionamento dinamico dei nodi: i nodi sui gusci più interni (`shellScale`), i rami affollati (`leafCrowd`), i grafi molto densi (`densityScale`) e la sfera rimpicciolita quando si apre la chat (`viewScale` / `compact`) riducono proporzionalmente il raggio di rami e foglie per non affollare il centro.
  - Quando Jarvis impara un percorso autonomo (`phoneFlows`) che non richiede modelli LLM esterni, compare automaticamente il ramo/nodo nel grafo con flag `auto: true` (`kind: 'flow'`), colorato di **verde smeraldo acceso** (`[0, 255, 155]`) quando Jarvis è calmo e **viola vivido** (`[190, 65, 255]`) quando è agitato o sotto sforzo (`tensione` / `thinking`), con doppio anello per staccarsi visivamente dagli altri nodi.
- **Sistema multi-agente locale (`server/src/agents.js`):**
  - Quattro micro-agenti specializzati deterministici a costo zero che affiancano i modelli LLM: `GraphAgent` (ordinamento gusci, creazione/accensione nodi, pulizia duplicati), `MemoryAgent` (classificazione per ramo e cattura immediata dei "ricordati che..."), `FlowAgent` (ciclo di vita e potatura dei flow autonomi che falliscono), `UiAgent` (apertura sezioni e comandi diretti dell'app).
- **Grafiche:** l'azione `show` supporta i tipi `bars, line, pie, list, text, svg, image` (`web/visual.js`).

### Voce

- **Parola chiave:** "Jarvis", "Ehi Jarvis", "Ciao Jarvis".
  - Deve capire il contesto: non deve attivarsi quando si parla dei film Marvel.
  - Si riconoscono anche le storpiature.
  - La sensibilità si sceglie in Impostazioni: Bassa, Media o Alta.
  - Dopo una domanda di Jarvis ascolta la risposta senza bisogno della parola chiave.
  - **Reattività e recupero:** nessun blocco minimo di 15s sul `wakeIntent`; appena la frase si ferma (1,1s su wake, 1,4s su comando) chiude l'ascolto e risponde, recuperando i risultati parziali anche se `SpeechRecognizer` termina con timeout/errore.
- **MicGuard:** Jarvis libera il microfono quando un'altra app registra (Gemini, messaggi vocali). Era il bug principale della vecchia app.
- **Limite noto, lasciato così:** Jarvis non ascolta mentre c'è musica.
- **Riconoscimento della voce del proprietario:**
  - Funziona solo sul telefono (MFCC e intonazione).
  - Registrazione della voce: 3 volte la frase "Jarvis, sono io, procedi pure".
  - Protegge l'uso del telefono e le telefonate. La fiducia dura 10 minuti.
  - È stato provato solo con segnali sintetici, quindi le soglie potrebbero aver bisogno di regolazione.

### Controllo del telefono

- **AccessibilityService "Jarvis: usa il telefono"** con un agente che fa una mossa alla volta (`/api/phone/step`).
  - Chiede prima di fare azioni irreversibili.
  - **Non scrive mai password.**
  - Non agisce con il telefono bloccato.
- **Se Android blocca l'Accessibilità** come "Impostazione con restrizioni" (APK installato a mano): Info app › ⋮ › Consenti impostazioni con restrizioni.
- **Il telefono invia l'elenco delle app installate**, così Jarvis apre l'app giusta anche se il nome viene capito male.
- **Il server aggiunge l'azione sul telefono solo quando la richiesta riguarda davvero un'app/funzione del telefono (`phone.isPhoneTarget`):**
  - mai su richieste interne a Jarvis (grafo, dieta, memoria, agenda, meteo) né su semplici formule di cortesia ("subito", "faccio");
  - se la risposta promette esplicitamente un'azione su un'app (`apro`, `mando`, `invio`, `avvio`, `riproduco`) senza metterla, aggiunge un `phone_task`;
  - se l'utente voleva fare qualcosa dentro un'app, un semplice `open_app` diventa un `phone_task`.
- **Una conferma in sospeso** ("sì, invialo") resta valida 15 minuti.
- **Telefonate:** l'azione `call {name}` cerca nei contatti (permessi READ_CONTACTS e CALL_PHONE).
- **Flow appresi, prefisso automatico musicale e gatekeeper locale (`server/src/flows.js`):**
  - Il ramo `Automazioni` (`auto: true`, verde quando è calmo, viola quando è attivo/agitato) è sempre visibile nel grafo, partendo dal flow musicale predefinito (`Joytify: apri e cerca musica`) e arricchendosi con i flow appresi (`phoneFlows`).
  - Per le ricerche musicali ("cerca una musica...", anche vaghe o con il nome dell'app storpiato come "joy-faly"), i primi passi meccanici (aprire `Joytify` e toccare la lente `Cerca` leggendo gli elementi dello schermo) partono sempre in automatico a costo zero; arrivato al campo di ricerca o davanti all'elenco dei risultati sulla pagina, subentra il modello IA veloce (`fast`) che legge i testi sullo schermo, corregge eventuali storpiature/richieste vaghe e seleziona il risultato migliore.
  - Quando un compito sul telefono termina con successo (`done`), la sequenza di mosse viene salvata in memoria procedurale (`phoneFlows`). Il testo preso dall'obiettivo diventa un parametro (`cerca {q} su Joytify`), così la volta dopo cambia solo quello.
  - Un classificatore leggero (filtri booleani + punteggio logistico) decide se ripetere il flow leggendo gli elementi dello schermo (`screen.items`) **senza chiamare modelli esterni**. Tutte le parole fisse del flow devono essere nella richiesta; parole in più solo se il flow ha un parametro. Un flow parte solo dal primo passo.
  - **Torna sempre al modello:** scelte creative ("musica che mi piace"), testi composti (il corpo di un messaggio), schermi imprevisti (il flow perde fiducia), compiti di lettura (l'ultima parola è del modello) e **qualunque pulsante irreversibile o campo sensibile** (invia, paga, elimina, chiama, password...): il controllo e le conferme restano quelli del modello.
  - Un compito ripreso a metà non diventa un flow, per non rovinare quello buono. I flow si vedono e si cancellano con `GET/DELETE /api/flows`.
  - In chat, il gatekeeper risponde da solo solo a richieste semplici e certe (aprire un'app installata, chiamare un contatto, un flow già appreso); domande, dieta, memoria, agenda, più richieste insieme vanno al modello.

### Internet, meteo, luoghi

- **Internet:** ricerca con Google Search tramite la chiave Gemini già presente, con Wikipedia come riserva. Lettura delle pagine solo in https.
- **Meteo:** vero, da Open-Meteo. La città si sceglie così:
  - quella detta nella frase;
  - altrimenti l'ultima chiesta;
  - altrimenti il luogo "casa".
- **Promemoria per luogo:** Android usa avvisi di prossimità.

### Jarvis programmatore

- Su richiesta, Jarvis modifica **solo `web/`** tramite PR su GitHub.
- Alessio vuole **sempre un'anteprima visiva vera** (`/preview/<id>/`) prima di approvare, mai solo testo.

### Autorizzazione con password a telefono spento/bloccato (15/11/2026)

- **Sostituito il riconoscimento biometrico della voce con una password vocale/PIN:** in Impostazioni l'utente imposta una password o PIN (`Settings.phonePassword`).
- **Richiesta solo a telefono spento o bloccato:** quando lo schermo è già acceso e sbloccato (`!wakeFromScreenOff && !VoiceId.isScreenOffOrLocked`), Jarvis esegue subito le azioni sul telefono (`phone_task`, `call`, `open_app`) senza chiedere autorizzazione. Solo se il comando è partito a schermo spento o telefono bloccato Jarvis chiede di pronunciare la password prima di procedere (oppure l'accetta direttamente se inclusa nella frase iniziale).

### Generazione automatica di automazioni e nodi nel grafo della mente (15/11/2026)

- **Automazioni registrate subito (`flows.registerAutoGoal`):** appena parte un `phone_task` (dalla chat, dal gatekeeper o al passo 0 di `phone.step`), oppure quando una sequenza si ferma su `ask` dopo almeno 2 passi, il nodo autonomo (`f:<id>`) viene inserito e acceso in automatico nel ramo `Automazioni` del grafo e nella sezione `Altro → Mente`, senza che l'utente debba dire "aggiungi".
- **Generazione automatica dei nodi (`GraphAgent.inferFallbackTopics`):** se il modello risponde senza compilare `"topics"`, `GraphAgent` estrae comunque in locale app e argomenti (intrattenimento, lavoro, studio, tecnologia, salute, viaggi) e aggiorna subito la sfera 3D/2D e la vista `Mente`.

### Watchdog ascolto continuo, parola d'ordine "niente più fili", Jarvis Core e App Desktop PC (16/11/2026)

- **Ascolto continuo anti-blocco (`JarvisService.kt` + `MicGuard.kt`):** aggiunto un watchdog ogni 10 secondi che ricrea lo `SpeechRecognizer` se Android lo lascia appeso senza callback, rimosso il blocco su `isMusicActive` (così Jarvis ascolta anche mentre c'è musica) e aggiunta una finestra di grazia di 1,8s in `MicGuard` alla chiusura della propria sessione per evitare auto-pause fantasma.
- **Parola d'ordine unica `"niente più fili"` senza conferme intermedie (`VoiceId.kt`, `Settings.kt`, `phone.js`):** la parola d'ordine predefinita è `"niente più fili"`. Una volta autorizzato, Jarvis esegue le attività sul telefono fino in fondo senza fermarsi a chiedere conferme intermedie.
- **Attività già fatte 100% automatiche (`flows.js`):** i flow vengono salvati già dopo 2 passi validi dall'inizio (anche senza aspettare un passo separato `done`) e `CHAT_THRESHOLD` è allineato a `PHONE_THRESHOLD` (0.65), così alla seconda richiesta non viene chiamato nessun modello esterno.
- **Nomi, annidamento e gestione logistica dei nodi (`memory.js`, `api.js`, `context.js`, `orb.js`):** mantenuto invariato il layout estetico di `web/orb.js` (con supporto a più livelli di sotto-nodi); introdotta la gestione logistica dei rami (`CANONICAL_AREAS`, che consolida sinonimi come `alimentazione -> dieta`, `musica/film -> intrattenimento` con `parent` automatico), pulizia concettuale dei titoli (`cleanNodeTitle` e `formatAutoNode` senza frasi discorsive né suffissi tecnici) e annidamento gerarchico automatico (`Automazioni -> App/Dispositivo -> Azione`, `Dieta -> Fascia pasto -> Alimenti`, `Modulo -> Argomento contenitore -> Sotto-argomento / Ricordo`).

- **Deduplicazione semantica e pulizia gerarchica dei nodi (`memory.js`):** `sameTopic` confronta le radici concettuali (`topicStems`) ignorando parole pleonastiche come `"messaggi"` o `"app"` (così `"lettura whatsapp"` e `"lettura messaggi WhatsApp"` si fondono in un solo nodo invece di coesistere o annidarsi tra loro); `isNoiseTopic` elimina nodi generici (`generale`, `ascolto`, `traduzione`) e nodi che ripetono il nome del ramo (`comunicazione` dentro `comunicazioni`); `stripParentWord` rimuove dall'etichetta del nodo figlio la ripetizione del nodo padre (`"ristoranti tipici Klagenfurt"` sotto `"Klagenfurt"` diventa `"ristoranti tipici"`), e `formatAutoNode` unifica le varianti prolisse delle automazioni (`"Apri Joytify, cerca Mannarino e avvia..."` + `"Apri Joytify, cerca Mannarino"` → `"Cerca Mannarino"` sotto `"Joytify"`).

- **Amministratore autonomo a zero crediti (`selfInterrogate` in `jarvis_core.js`), Task Antigravity con Schermo PC Live, Notizie/Diagnostica in Sovraimpressione e Sfondo Nero puro (`#000000`):**
  - `selfInterrogate` gira in automatico su timer e heartbeat senza consumare token LLM: isola per 24h i modelli EOL/410, riattiva i modelli usciti da picchi 503/timeout, avvisa se la RAM del PC supera il 90% e ottimizza il grafo ogni 10 minuti.
  - Chiedendo *"fai partire un task a Antigravity sul progetto X"*, il PC apre Antigravity sulla cartella del progetto, copia il prompt, cattura uno screenshot dello schermo del PC (`POST /api/devices/screen`) e lo mostra in sovraimpressione sul telefono.
  - Diagnostiche e notizie generano sempre una scheda grafica in sovraimpressione (`visual` / `Overlay.showVisual`).
  - Lo sfondo di web app, overlay, WebView Android e app Desktop è ora nero puro (`#000000`) con soli dettagli verdi (`#39ff14`).

### Sensibilità ascolto alta, conversazione continua flessibile, password su flag opzionale, timer interno 90s, 31 modelli e Multi-Agente Progetti/GUI (17/11/2026)

- **Ascolto reattivo senza gridare e conversazione continua (`JarvisService.kt`, `VoiceText.kt`, `Settings.kt`):** sensibilità predefinita a `0.88`, controllo di tutte le alternative parziali per cogliere `"Jarvis"` anche a voce bassa, e conversazione che resta aperta dopo ogni risposta finché l'utente non dice *"grazie Jarvis"* / *"basta"*, non parla chiaramente con altri nella stanza (`isTalkingToOthers`) o non resta in silenzio per 90s.
- **Password disattivata di default (`Settings.voiceLock = false`):** la parola d'ordine `"niente più fili"` non viene chiesta a meno che l'utente non attivi esplicitamente il flag in `Altro → Impostazioni`.
- **Task sul dispositivo migliorati (`JarvisAccessibility.kt`):** esclusi i contenitori vuoti dallo snapshot (che prima saturavano i 120 elementi) e aggiunto l'invio automatico `ACTION_IME_ENTER` dopo la scrittura nei campi di ricerca.
- **Timer interno di 90 secondi e attività temporizzate (`jarvis_core.js`, `index.js`, `JarvisService.kt`, `app.js`):** ogni 1,5 minuti Jarvis controlla compiti in sospeso, stato dispositivi e scadenze, ed esegue azioni temporizzate (*"tra X minuti apri/fai partire..."*).
- **Catalogo espanso a 31 modelli (`models.js`) e Sviluppatore Multi-Agente Multi-File/GUI (`jobs.js` + `jarvis_desktop.py`):** fino a 10 passi multi-agente con estrazione automatica di file (`=== FILE: ... ===`) scritti ed eseguiti direttamente sul PC in `G:\Progetti_Jarvis\<progetto>`.

---

## 5. Stato attuale (17/11/2026)

- **Pubblicato:** tutto fino alla versione 2.21 (`jarvis-shell-v25`).
- **APK:** l'ultimo è il 2.21 (`versionCode = 23`).
- **Mai verificato da noi sul telefono vero:**
  - l'Accessibilità sbloccata;
  - l'affidabilità della parola chiave;
  - le soglie della voce;
  - la finestra sopra le app.

## 6. Prossimi passi (roadmap)

1. **Compagno per Windows:** Jarvis che usa il PC come usa il telefono.
2. **"Cantiere" di programmazione:** progetti come quelli di Claude, con compiti.
3. **Dispositivo da stanza**, poi indossabile. È stato suggerito un XIAO ESP32S3 Sense con microfono, telecamera e amplificatore I2S. Alessio ha un kit con ESP8266, che va bene solo per sensori e LED.
4. **Più avanti:** controllo di un robot e versione iOS collegata al cloud.
5. **Da regolare con l'uso reale:** soglie del riconoscimento vocale e sensibilità della parola chiave.

---

## 7. Regole per chi lavora sul codice (umano o AI)

- **Italiano** nei testi per l'utente, nei commenti e nei messaggi di commit.
- **Non rompere la compatibilità dei dati:**
  - niente migrazioni distruttive del database;
  - il backup (`/api/export`, "Scarica un backup" in Impostazioni) deve includere tutto: diario, luoghi, argomenti, riquadri.
- **Non cambiare** il pacchetto Android né la firma.
- **Non togliere** il controllo di onestà sulle azioni né le conferme prima di azioni irreversibili sul telefono.
- **Mai credenziali nel repo.**
- **Branch e PR**, test verdi, poi unione.
- **Se due assistenti lavorano insieme** (es. Antigravity e Claude), ognuno usa il suo branch e si parte sempre da `main` aggiornato.

## Puntatore di Contesto Attivo (`focusContext`, v2.22)
- Per mantenere coerenza tra turni senza appesantire il prompt con lunga cronologia, ogni sessione mantiene un puntatore gerarchico leggero (`focus:<sessionId>`, es. `dispositivo(pc(chrome · profilo: Persona 1 · apri))`, `dieta(...)`, `progetti(...)`).
- `jarvis_core.js` eredita automaticamente il dispositivo attivo (es. se siamo sul PC, `"apri youtube"` / `"chiudilo"` vanno sul PC senza ripeterlo) e permette il cambio immediato sullo stesso oggetto (`"ora fai la stessa cosa sul telefono"` → `dispositivo(telefono(youtube · apri))`).
- `brain.js` inietta una sola riga `CONTESTO ATTIVO (grafo): ...` nei prompt dei modelli LLM e aggiorna il puntatore a ogni azione eseguita.

## Automatismi Modulari a Step Verificati (`modularSkills`, v2.23)
- Le nuove azioni su PC/telefono/servizi generano una bozza in `pendingSkill:<sessionId>` e chiedono conferma all'utente (*"Ha funzionato?"*); solo dopo conferma esplicita vengono salvate in `modularSkills` con ogni singolo step separato e parametrizzato (`{account}`, `{media}` opzionale).
- Alla riesecuzione (`findMatchingSkill` + `planSkillExecution`), Jarvis si ferma ai blocchi richiesti (es. sulla home di Prime se non è indicato un film), delega al modello solo gli eventuali step finali dinamici e fa autocontrollo quando cambia un solo dato (es. un altro account) senza chiedere nuova conferma.

## Documento Automatico `fix latenti` (`maybeLogLatentIssue`, v2.24)
- Quando l'utente segnala che qualcosa non funziona o insiste per più turni sullo stesso argomento (`ISSUE_HINT_RE` o ripetizione sul `focus.target`), `jarvis_core.js` raggruppa automaticamente gli scambi di messaggi e gli eventuali errori tecnici recenti sotto un titolo descrittivo in `fixLatenti`.
- Il documento è sempre consultabile in formato Markdown (o JSON con `?format=json`) su `GET /api/fix-latenti`.

## Gestione Account Salvati e Conferma Vocale (`pcAccounts`, v2.25)
- `desktop/jarvis_desktop.py` invia nell'heartbeat i profili Chrome reali letti da `Local State`, uniti agli account salvati dall'utente (`pcAccounts` in `flows.js`).
- Quando l'utente nomina un account non esatto o nuovo, Jarvis lo ripete chiedendo conferma (`resolvePendingAccount`); quando ci sono ≥ 2 account e non viene specificato nella richiesta di apertura browser/servizio, Jarvis chiede ogni volta quale utilizzare.

## Modulo Interno di Auto-Diagnostica e Apprendimento (`self_heal.js`, v2.26)
- `server/src/self_heal.js` esegue periodicamente in `selfInterrogate` (e su richiesta vocale *"auto-diagnosi"* / *"sistema i problemi"*, oppure via `POST /api/self-heal`) la pulizia automatica di flussi errati, consolidamento degli automatismi doppi, rimozione di comandi PC scaduti e apprendimento di `learnedAliases` dalle correzioni dell'utente e da `fixLatenti`.
- Su richiesta esplicita `POST /api/self-heal` può anche invocare `diagnoseWithModel` per estrarre nuovi alias e un riepilogo dalle voci aperte in `fixLatenti`.

## Workspace Adattivo di Progetto (`workspace.js`, v2.27)
- Entrando in un progetto (`POST /api/workspace/enter`, pulsante `🎯 Apri Workspace` o caricando un file/PDF con `🎯 Attiva come Workspace Progetto`), Jarvis genera un `workspaceSpec` su misura (`kind`, `systemContext`, `widgets` con timer, checklist spuntabile, tabelle/regole, barre progresso e pulsanti rapidi).
- Finchè il workspace è attivo, `brain.js` sostituisce il contesto generale con `systemContext` (es. regole DSA, livello, formato risposta, temi preferiti) e isola la chat nella sessione `proj:<id>`. All'uscita (`✕ Esci` o `"esci dal progetto"`) ripristina l'assetto standard.

## HUD Celle Curve a Scatti & Navigazione Continua (`orb.js`, `jarvis_desktop.py`, `navMode`, v2.28)
- `web/orb.js` e `desktop/jarvis_desktop.py` condividono l'estetica HUD a nucleo centrale `JARVIS` con celle curve concentriche, caselle dei nodi figli incastonate e rotazione a scatti cadenzati (`steppedAngle`).
- Quando si controlla a distanza PC o Telefono, `navMode:<sessionId>` mantiene `expectReply: true` (ricezione continua in tempo reale per scorrere, cliccare, cercare nella pagina con `find_on_page`) finché non parte un video (`play_youtube`) o l'utente dice `"a posto così"`.

## Identità e Tema Ufficiale: Kestra (v2.27 / v42)
- L'assistente e l'app si chiamano **Kestra** (pacchetto Android `com.jarvisfit.app` e firma invariati per preservare gli aggiornamenti sopra le vecchie installazioni; `app_name = "Kestra"`, wake word `kestra` + varianti fonetiche in `VoiceText.kt`).
- Personalità (`context.js`): ladra/assassina scanzonata contestualizzata come IA brillante, agile e precisa, sempre leale e rispettosa verso l'utente (chiamato **"Capo"**).
- Palette ufficiale **Viola (`#a855f7`) + Verde (`#39ff14`)** su sfondo nero `#05020a`, con il **simbolo ufficiale di Kestra** (diamante + lame incrociate viola e 3 trattini verdi) come logo app (`web/logo.png`, `ic_launcher.xml`), al centro del globo 3D (`web/orb.js`), dentro il cerchio dell'overlay pop-up a celle curve (`web/overlay.js`) e nell'HUD PC (`desktop/jarvis_desktop.py`).

## Revisione affidabilità dai messaggi reali (v2.31, 18/11/2026)
Diagnosi fatta leggendo i 1.589 messaggi salvati. Decisioni:
- **Eco**: `Speaker` avvisa i listener quando Kestra inizia e finisce di parlare, da QUALSIASI fonte (risposte della web app via `WebShell.speak`, `PhoneAgent`, promemoria dell'inbox). `JarvisService` chiude il riconoscimento mentre parla e lo riapre 250 ms dopo la fine (+650 ms di coda). Il confronto con l'eco usa le ultime 4 frasi dette e una finestra misurata dalla FINE della frase, non dall'inizio.
- **Parola di attivazione**: solo omofoni veri di "Kestra". Vietato rimettere parole italiane comuni (destra, finestra, questo, "estra"): facevano partire Kestra con la TV accesa. "chiedi a Kestra", "la serie di Kestra" → ambiguo, decide il contesto.
- **Conversazione aperta**: le frasi dette senza nome dopo una risposta arrivano al server con `followup: true`. `followupVerdict` decide in locale (sì/comando → risponde); per il resto una chiamata da 5 token al modello veloce (SI/NO). Se NO: niente risposta, niente cronologia, la frase finisce in kv `ignoredHeard`. Dopo 2 frasi ignorate di fila Kestra torna in attesa della parola. In caso di errore risponde (fail open).
- **Automatismi**: mai più "Ha funzionato?". La bozza si salva da sola se il messaggio successivo non è una lamentela (`implicitSkillFeedback`); una lamentela la scarta.
- **Flow del telefono**: niente salvataggio a ogni passo. Un compito interrotto diventa un flow *provvisorio*, che rifà i passi da solo ma lascia al modello il "fatto" finale.
- **Promesse a vuoto**: se la risposta promette "dopo/in background/ti avviso" e non c'è un compito vero, parte un `start_job` reale; se è una funzione nuova dell'app finisce in kv `improvementRequests` e Kestra lo dice. Foto e file si analizzano subito.
- **PC/YouTube**: si cerca solo il titolo/artista (`extractMediaQuery`); frasi che parlano di Prime, Netflix, Chrome, telefono, account ecc. non finiscono su YouTube.
- **Stile**: `tidyReply` toglie "Certamente, Capo." in testa e trasforma "signore" in "Capo".
- **Progetti**: il contesto di progetto non può contenere passphrase/parola d'ordine (`cleanProjectContext`), e un'intestazione "Verifica passphrase … [OK]" viene tolta dalle risposte.
- **Pasti**: `update_meal`/`delete_meal` con id sbagliato ritrovano il pasto dello stesso giorno per tipo o alimenti (`findMeal`); senza indizi non si tocca niente.
- **Token del PC**: `jarvis_desktop.py` usa `config.local.json` (ignorato da git) e legge `config.json` solo la prima volta per migrare. `jarvis_bg.log` non è più nel repository. Il token stava nel repository: va ruotato.

## Progetti come i progetti di Claude, contesto e memoria intelligenti (fase 2, 18/11/2026)
- **Progetti veri** (`server/src/projects.js`, tabelle `projects`, `project_files`, `project_chats`, colonna `jobs.project`). Ogni progetto ha:
  - istruzioni proprie;
  - file di conoscenza, salvati come testo (i PDF vengono estratti una volta sola);
  - più chat (sessione `p:<progetto>:<chat>`), ognuna con un titolo preso dalla prima domanda;
  - una memoria sua (modulo `p:<id>`, esclusa dal richiamo generale);
  - compiti legati, che ricevono istruzioni, file e memoria del progetto.
- **Dentro un progetto Kestra resta Kestra**: `CORE_PROMPT` (formato JSON e azioni) sempre presente, più l'intestazione del progetto. Prima il prompt del workspace sostituiva tutto e si perdevano formato e azioni.
- **File per pertinenza**: se tutti i file stanno in circa 7.000 token entrano interi, altrimenti solo i pezzi più vicini alla domanda (radici delle parole). Le altre chat del progetto entrano come riassunto.
- **Progetto attivo** in kv `activeProject`. App, voce e `/api/history` usano la chat del progetto attivo. A voce: "apri il progetto X", "crea un progetto chiamato X", "nuova chat", "esci dal progetto".
- **I vecchi workspace** (`workspaceSpecs`, sessione `proj:<id>`) diventano progetti in automatico (`migrateWorkspaces`) senza perdere la conversazione. "Attiva come progetto" con un file ora crea un progetto con il materiale tra i file.
- **Richiamo dei ricordi**: confronto per radice ("allenamento" ↔ "allenamenti"). Uso frequente e recenza contano solo se il ricordo è già pertinente.
- **Consolidamento giornaliero** (`memory.consolidate` in `selfInterrogate`): nello stesso modulo, ricordi quasi uguali (Jaccard ≥ 0,8) diventano uno, il più recente. Ricordi diversi non vengono mai cancellati.
- **Resoconto del contesto**: `buildMessages` registra le sezioni entrate con i token, i ricordi, i file e cosa è rimasto fuori. Lo salva in kv `contextReport` e la vista Mente lo mostra come "Ultima risposta: cosa ho usato".
- **Interfaccia**: nuova scheda **Progetti**. In chat, la barra del progetto ha "+ Chat", "Apri" ed "Esci".

### Progetti di studio come in Claude (20/11/2026)
Il Capo ha chiesto a Kestra di creare un progetto per arrivare all'inglese B2 e gli ha mandato il PDF con le caratteristiche. Kestra lo gestiva male per quattro motivi:
- con un file allegato, "crea un progetto…" non creava nulla (`openAsk && !fileList.length`) e il PDF entrava solo in quella risposta;
- dentro un progetto un file allegato in chat non diventava file del progetto: al messaggio dopo era già sparito (nella cronologia resta solo "[📎 nome]");
- del PDF restava una riga di memoria, non le regole;
- nessun registro dei progressi, e chat dei progetti sui modelli veloci.

Cosa fa ora:
- **"Crea un (nuovo) progetto per …" con un file allegato**: crea il progetto (nome pulito, es. "Inglese B2"), salva il file e lo usa come istruzioni. Se il testo sta in 12.000 caratteri entra **parola per parola** (come le istruzioni di un progetto Claude); se è più lungo un modello forte (`best`) ne ricava le istruzioni complete e il documento intero resta tra i file. Con "nuovo" si crea un progetto nuovo anche se ce n'è già uno simile.
- **Allegati dentro un progetto** (`projects.saveAttachments`): restano tra i file del progetto; stesso nome = sostituisce. Il PDF in byte si legge con Gemini una volta sola. Se il progetto non ha istruzioni e il messaggio o il nome del file parla di istruzioni, caratteristiche, profilo, tutor o progetto, il file diventa le istruzioni. "Usa il file come istruzioni" prende l'ultimo file. In Progetti › File c'è "Usa come istruzioni".
- **Registro dei progressi** (kv `plog:<progetto>`, max 300 voci): azione `project_log {kind lezione|esercizio|quiz|errore|nota|verifica, topic, text, score, max, errors, level, next}`. Nel contesto entra "REGISTRO DEI PROGRESSI" (livello, lezioni, media, errori che tornano, prossimo passo, ultime voci), anche nei compiti in background del progetto. Si vede e si azzera in Progetti › Progressi.
- **Azione `project_instructions {text, mode append|replace}`**: "da ora in poi nel progetto…" aggiunge una regola alle istruzioni.
- **Metodo di studio** (`STUDY_METHOD`, solo per progetti di studio: lingua, B2, esame, corso, tutor): un esercizio alla volta, correzione breve, quiz con punteggio, ripasso degli errori che tornano, registro sempre aggiornato, materiale lungo con start_job. Le istruzioni del progetto vincono sul metodo.
- **Modelli**: in un progetto con istruzioni, file o di studio la chat usa il livello `smart` (oggi di solito Gemini 3.1 Pro, poi gli altri). Un po' più lenta della chat normale, ma più precisa.
- "Esci dalla progetto" (a voce) ora esce.
- Limiti rispetto a Claude: i modelli gratuiti restano sotto Claude nelle correzioni sottili; file oltre ~7.000 token entrano a pezzi; la voce trascritta può storpiare l'inglese; nessuna valutazione della pronuncia.

### Lezione di inglese che funziona davvero (20/11/2026, app 2.47)
Analisi della prima lezione vera (backup del 20/11). Problemi di struttura:
- il riconoscimento vocale era sempre in italiano e chiudeva dopo 1,4 s di silenzio: l'inglese parlato diventava parole senza senso e i vocali lunghi si tagliavano;
- dentro la lezione Kestra restava l'assistente di tutto: una frase inglese con "breakfast… yogurt… kebab" è finita nel diario come pasto, più un promemoria e una nota;
- `project_log` falliva (campi diversi da quelli attesi) e Kestra lo diceva a metà lezione;
- correzioni troppo morbide (frasi con errori accettate).

Cosa fa ora:
- `/api/chat` risponde con `listen` (`projects.listenMode`): in un progetto di inglese `{lang en-US, alt it-IT, silenceMs 3500}`, altrimenti italiano. Il telefono (`voice/ListenMode.kt`) lo usa per la prossima richiesta: inglese, pause lunghe (anche lo stop manuale dopo l'ultimo parziale), e su Android 14+ passaggio automatico all'italiano per i comandi. Il nome "Kestra" si ascolta sempre in italiano.
- `projects.looksEnglish`: in un progetto di studio una frase più inglese che italiana salta i comandi locali (cucina, core, automatismi), non accende la dieta e perde le azioni sulla vita (pasti, promemoria, ricordi generali, telefono, PC).
- `project_log` accetta note/result/summary, `score` "7/10" o "70%", `mistakes`; un suo errore non si dice più al Capo.
- Metodo di studio più severo: ogni errore va segnalato (scritto → giusto → perché), niente "bene" su frasi sbagliate, niente "avvio in background" per esercizi brevi, parole trascritte male → chiedere conferma.
- Il backup (`/api/export`) contiene progetti, file, chat, registro e ultimo resoconto del contesto.

## Autonomia: iniziativa, notifiche, correzioni e grafica (fase 3, app v2.32, 18/11/2026)
- **Motore di iniziativa** (`server/src/initiative.js`). Gira nel battito del Durable Object (allarme ogni 15 minuti, sempre attivo) e non usa modelli. Controlla:
  - errori uguali ripetuti (almeno 3 in 2 ore);
  - modelli tutti in pausa;
  - compiti falliti, con "riprova il compito";
  - scadenze scritte nei ricordi (3 giorni prima e il giorno prima);
  - diario vuoto la sera (solo se la dieta è in uso);
  - peso non registrato da più di 8 giorni.
- **Regole degli avvisi**:
  - ogni avviso ha una chiave con un intervallo minimo;
  - tetto giornaliero di 3 avvisi (livello "bassa") o 8 (livello "normale");
  - ore di silenzio, 23-7 di default: gli avvisi si accodano e arrivano riuniti al mattino;
  - si regola tutto in Impostazioni › Iniziativa.
- **Notifiche del telefono**: `device/KestraNotifications.kt` (NotificationListenerService) manda gruppi di notifiche a `POST /api/notify`.
  - Il server non salva mai codici di verifica e password, e scarta le pubblicità.
  - Un messaggio urgente (urgente, chiamami, aiuto…) avvisa subito, anche di notte. Una chiamata persa offre di richiamare.
  - "Chi mi ha scritto?" mette nel contesto le ultime notifiche.
  - Serve il permesso Android "Accesso alle notifiche", attivabile da Impostazioni › Iniziativa.
- **Correzioni** (`server/src/lessons.js`, kv `lessons`):
  - il modello ha l'azione `learn {rule}`;
  - se il Capo corregge ("no, intendevo…") e il modello non scrive una regola, si salva lo scambio;
  - un "no" detto per rispondere a una domanda di Kestra non conta come correzione;
  - le regole pertinenti entrano nel contesto;
  - in Mente si vedono e si possono cancellare.
- **Grafica**:
  - bordi viola più leggeri e testo secondario neutro;
  - pulsanti elimina discreti;
  - composer su due righe (campo e invio sopra, strumenti sotto);
  - meno emoji nelle etichette;
  - tutti i testi usano "Kestra" e il "tu" (prima c'erano "Jarvis" e il "Lei").

### Errori 500 muti (2026-11-18)
Se il Durable Object si blocca (riavvio durante un aggiornamento, limite di CPU o memoria, migrazione fallita), Cloudflare rispondeva con una pagina 500 senza dettagli e l'app mostrava solo "Errore 500". Ora `server/src/forward.js` riprova una volta gli errori passeggeri e altrimenti risponde 503 con il motivo vero; il Durable Object risponde sempre in JSON anche se fallisce la migrazione all'avvio. Se l'errore torna, il testo mostrato dall'app dice cosa è successo.

### Limite di scritture di Cloudflare (2026-11-18)
Il vero motivo dell'"Errore 500": "Exceeded allowed rows written in Durable Objects free tier". Il piano gratuito concede 100.000 righe scritte al giorno (si azzera a mezzanotte UTC). Il programma del PC manda un battito ogni 2 secondi da due cicli diversi e ogni battito riscriveva `devicesRegistry`: circa 86.000 scritture al giorno da solo.
- `devices.js`: lo stato più recente dei dispositivi resta in memoria; nel database si salva solo se cambiano nome, piattaforma, app o profili, oppure ogni 5 minuti. Un'ora simulata di traffico (PC, telefono, app, battito) ora fa circa 40 scritture invece di 3.600.
- `db.js`: la migrazione salva la firma dello schema e all'avvio non riscrive nulla se è uguale.
- Con il limite esaurito l'app si apre in sola lettura e mostra un messaggio chiaro invece di "Errore 500".
Regola: niente scritture nel database a ogni richiesta frequente (battiti, polling); tenere in memoria e salvare a intervalli.
- Anche le richieste hanno un limite gratuito (100.000 al giorno) e il PC da solo ne faceva circa 86.000. Ora il server risponde al battito con `nextPollMs`: 2 secondi per 10 minuti dopo un messaggio o un comando, 8 secondi quando è tutto fermo, 30 secondi per la finestra quando il demone in background è attivo. Il programma del PC (`desktop/jarvis_desktop.py`) segue quel ritmo e, se il server non risponde, riprova dopo 10 secondi. Va aggiornato a mano sul PC: il vecchio programma continua a chiedere ogni 2 secondi, ma senza più scrivere nel database.
- Grafica: il Capo vuole "una punta di verde in più". Sfondi leggermente verdi, testi secondari e titoli delle schede in verde chiaro, bordo superiore delle schede e della barra in verde, puntino "attivo" verde. I pulsanti principali restano viola.

### Conferma prima di inviare o chiamare (2026-11-18)
Scelta del Capo: l'agente del telefono invia messaggi e avvia chiamate senza chiedere solo quando il telefono ha appena verificato il Capo (oggi: parola d'ordine detta negli ultimi 10 minuti, `VoiceId.isTrusted()`); altrimenti si ferma con ask dicendo a chi e cosa invia. Il telefono manda `voiceTrusted` a `/api/phone/step`, il server sceglie la regola con `phone.systemFor`. Rimossa dal prompt la parola d'ordine scritta in chiaro. App 2.33 (versionCode 35).

### Ricordi per significato e cassetti chiesti dal modello (2026-11-18)
Dubbio del Capo: senza parole chiave i cassetti giusti possono restare fuori, e una frase può toccare più cassetti. Scelta: niente IA intermedia a ogni messaggio (latenza e crediti), invece:
- `semantic.js`: impronta (embedding Gemini `gemini-embedding-001`, 256 numeri, riserva `text-embedding-004`) per ogni ricordo, colonna `memories.vec`, calcolata una volta (40 per battito, 10 dopo ogni chat). A ogni messaggio un'impronta sola (tetto 1,5 s). In `memory.recall` il significato si somma alle parole; il punteggio è relativo (quanto il ricordo spicca rispetto agli altri), così non dipende dalla scala del modello. Se Gemini non risponde resta la ricerca per parole.
- Azione `recall {module?, query?}`: il modello, vedendo l'indice dei cassetti, può chiedere quello che manca e risponde di nuovo (come `web_search`).

### Continuità tra le chat e Kestra "viva" (2026-11-18)
Richiesta del Capo: un contesto allargato e schematico che dia continuità alle azioni, e una Kestra che riprende i fili da sola senza essere imboccata.
- `continuity.js` (kv `continuity`, una scrittura per messaggio): ultime azioni fatte davvero, fili aperti (piani detti dal Capo con la loro data, l'ultima domanda di Kestra), argomenti recenti, ultimo scambio delle altre chat. Entra sempre nel contesto subito dopo il nucleo, al massimo ~1.200 caratteri. L'ultimo scambio di un'altra chat entra solo se il Capo lo riprende ("allora?", "a che punto siamo") o parla della stessa cosa.
- Prompt: Kestra è la stessa in tutte le chat; riprende un filo quando c'entra, una volta, senza domande di riempimento.
- Iniziativa: il giorno dopo un piano ("domani ho l'esame"), tra le 9 e le 21, chiede com'è andata una volta; se il Capo ne ha già parlato, non chiede.
- `test/conversazioni.test.js`: conversazioni su più giorni e più chat, riassunto dopo 30 messaggi, una frase che tocca più cassetti, messaggi strani e modello che risponde male.
- Punteggio di significato con mediana e deviazione mediana (robusto con pochi o tanti ricordi pertinenti).

### Modelli gratuiti aggiornati (2026-11-18)
Richiesta del Capo: altri modelli gratuiti, più potenti. Elenco predefinito (`models.js`) rifatto dai cataloghi ufficiali del 18/11/2026: tolti i Gemini 2.0 (spenti); aggiunti Gemini 3.8 Flash e 3.1 Pro (anteprima, gratis con pochi messaggi al giorno), Qwen3.8-27B e MiniMax M2.7 su Groq, Cerebras (gpt-oss-120b, Qwen3.8), NVIDIA Nemotron 3 Ultra 550B e GLM-5.3, OpenRouter gratuiti (Nemotron Ultra, Inkling 2 Small, Gemma 4 31B, ERNIE 5.5 Flash). Per i compiti "smart" il router preferisce i modelli pesanti (`isHeavyModel`); se un modello viene ritirato risponde 404 e resta in pausa 24 ore. Attenzione: un elenco salvato a mano in Modelli (kv `models`) sostituisce questi predefiniti.

### Icona a tutto sfondo e chiamata al primo colpo (app 2.34, 2026-11-19)
- Icona: il Capo non voleva il bordo bianco intorno al logo. Era un PNG semplice che il launcher metteva su un riquadro bianco; ora è un'icona adattiva (`mipmap-anydpi-v26/ic_launcher.xml`) con sfondo #040806 che riempie tutta la forma e il logo nella zona sicura.
- Parola d'attivazione: il Capo doveva chiamare Kestra anche 5 volte, ma non vuole che si attivi a ogni parola simile. Il riconoscimento italiano scrive "Kestra" come parole vicine ("kesta", "che stra", "questa"). Ora queste contano solo in posizione di chiamata, cioè all'inizio della frase e dopo al massimo parole come "ehi/ok/allora":
  - sensibilità media: serve un saluto prima ("ehi kesta");
  - alta (predefinita): basta l'inizio; "questa" o "cesta" valgono solo dopo un saluto o dette da sole.
  - In mezzo al discorso e nei parziali non contano mai.
  - "destra", "extra" e simili non chiamano mai.
  - Tra le 5 alternative del riconoscimento si sceglie quella che chiama Kestra.
  - Chiusura dopo il nome più rapida (650 ms) e saluti più brevi, così torna in ascolto prima.

### Ascolto dal microfono del PC (2026-11-19)
Il Capo tiene il telefono sul comodino e parla dalla scrivania: doveva gridare. Android non permette di aggiungere "Kestra" al vocabolario del riconoscimento (solo suggerimenti da Android 13, spesso ignorati). Scelta: il PC alla scrivania diventa l'orecchio.
- `desktop/kestra_ascolto.py`: rilevatore di voce a energia (soglia che segue il rumore della stanza), riconoscimento offline faster-whisper (`small`, int8, CPU) con "Kestra" nel suggerimento iniziale; scarta segmenti con `no_speech_prob` alto (Whisper che "inventa" il suggerimento sul rumore).
- Stesse regole di chiamata del telefono (nome all'inizio o alla fine di una frase breve, storpiature solo in posizione di chiamata). Solo il nome → bip e ascolta la richiesta. Dopo una domanda di Kestra (`expectReply`) ascolta 8 secondi senza nome, con `followup: true` così il server scarta TV e altre voci.
- Gira nel demone in background (casella nella finestra → config `listen`); la finestra chiude un demone vecchio (`DAEMON_VERSION`) perché altrimenti resterebbe il codice prima dell'aggiornamento.
- Dispositivo dedicato in Wi-Fi e app per orologio Wear OS: in thread separati.

### Riconoscimento forte di "Kestra" sul telefono (app 2.35, 2026-11-19)
Anche con la 2.34 il Capo doveva chiamarla molte volte. Il riconoscimento di Android cerca parole italiane e non conosce "Kestra". Scelta: un modello che cerca SOLO la parola, offline sul telefono.
- Porcupine (Picovoice) scartato: il piano gratuito è finito il 30/06/2026 e le chiavi gratuite non funzionano più.
- sherpa-onnx (Apache 2.0), keyword spotting a vocabolario aperto (`sherpa-onnx-kws-zipformer-gigaspeech-3.3M`): la parola si scrive in pezzi del modello (`keywords.txt`), non serve addestrare niente. File Kotlin copiati dalla 2.0.1 in `app/src/main/java/com/k2fsa/sherpa/onnx`; modello e librerie arm64 della stessa versione scaricati durante la build da `scripts/fetch_kws.sh` (CI e Build APK). Se mancano, l'app usa il riconoscimento di Android come prima.
- `voice/KestraKws.kt`: AudioRecord 16 kHz → modello; soglia e spinta seguono la sensibilità (Alta ≈ soglia 0,20). Quando sente il nome: bip e subito il riconoscimento normale della richiesta (niente saluto lungo). Non prende il fuoco audio, quindi ascolta anche con la musica.
- Si comporta come una sessione d'ascolto per MicGuard, la pausa durante la voce di Kestra e il controllo anti-blocco. Interruttore in Impostazioni (`strongWake`, acceso di default).

## Sfera a colori e riconoscimento forte più affidabile (app 2.37, 19/11/2026)
- **Colori della sfera** (richiesta di Alessio): la sfera non è più di un solo colore, ma resta nel tema del
  personaggio Kestra. I colori vengono SOLO dalla figura umanoide del disegno (pixel campionati: prugna, viola del
  mantello, petrolio di guanti e gilet, cuoio, blu viola dei capelli, pelle, oro della fibbia, argento), mai dallo
  sfondo pastello né dal nome scritto: una seconda versione con verde smeraldo e petrolio chiaro presi dallo
  sfondo è stata bocciata. NON tutto lo spettro: una prima versione arcobaleno è stata bocciata
  ("troppi colori"). Ogni ramo prende un colore di `KESTRA_PALETTE` (orb.js); ogni foglia è una sfumatura diversa
  del colore del suo ramo.
- **Sfondo dell'app** (`--bg-art` in style.css): resta scuro ma non tutto verde, con macchie morbide di viola,
  petrolio, prugna e un filo di cuoio, sempre i colori della figura. Le piste sui livelli sfumano dal colore del nodo di partenza a
  quello della foglia; i gusci dei livelli sono grigio-azzurri neutri.
- **Le emozioni colorano SOLO i raggi** dal centro ai nodi (più il nucleo e gli impulsi che ci corrono sopra).
  Un cambio d'umore risale i raggi dal centro come un'onda. Palette: calma/tranquilla = verde, gioia (stato
  intermedio) = azzurro, tensione/rabbia = rosso magenta, confusione = arancione rosato. A riposo vince il verde.
- Nuovo ormone `confusione` in `server/src/mood.js` (dubbio, incertezza, perplessità); quando non riesce a salvare
  davvero una cosa ("me lo può ripetere?") si sente confusa invece che frustrata.
- I nodi autonomi (flow) tengono il loro doppio anello ma il colore è quello dello spettro: l'umore non tocca i nodi.
- **Riconoscimento forte** (rispondeva circa 1 volta su 5):
  - soglie più facili (Media ≈ 0.19 / spinta 2.25, Alta ≈ 0.14; prima 0.26 / 1.5);
  - volume automatico fino a ×5 con limitatore morbido: il telefono sul comodino sente la voce dalla scrivania;
  - se Android dà al servizio un microfono muto (succede quando l'ascolto riparte con l'app chiusa) se ne accorge
    (zeri esatti per 6 s o `isClientSilenced`), passa al riconoscimento di Android per 10 minuti, e riaprire l'app
    lo riattiva (`JarvisService.refresh` a ogni `onResume`, che riavvia il servizio dal primo piano);
  - diagnosi in Impostazioni › Telefono: se è attivo, volume del microfono, quante volte ha sentito "Kestra" e
    l'ultimo problema. Serve a capire dal telefono vero cosa non va.

## Logo con le punte strette (app 2.39, 19/11/2026)
- Schizzo di Alessio (ricalcato linea per linea dopo una prima versione sbagliata): testa a rombo col volto; da
  ogni angolo della testa una gamba scende verso l'interno fino al "ginocchio" (a circa 2/3 della larghezza) e poi
  dritta in giù; due diagonali partono dagli angoli, si incrociano sotto la testa e finiscono in fondo alla gamba
  opposta (punte esterne strette); la punta centrale parte dalle ginocchia. Aggiornati insieme: `web/logo.png` e
  `app/.../drawable/logo.png` (icona dell'app), `ic_launcher.xml`, il simbolo nel popup (`overlay.js`) e
  nell'HUD del PC (`jarvis_desktop.py`).

## Affidabilità: modello giusto, esito dei comandi PC, automatismi sani (19/11/2026)
Diagnosi sugli scambi del 19/11 (Prime Video/Helluva Boss, Streaming Community, "collegati a Outlook", sessione di cucina):
- **La chat restava incollata al modello più debole.** `gemini-3.8-flash` andava in timeout (14 s), il router passava a
  `gemini-flash-lite-latest` e il bonus "stesso modello della sessione" (`preferKey`) lo teneva lì per tutto il giorno
  (86 richieste su lite, quasi zero sugli altri). Il lite risponde "Ci penso io, apro…" senza mettere l'azione.
  Ora: `isLiteModel` non riceve il bonus di coerenza e ha +4 di penalità quando la richiesta chiede di fare qualcosa
  (`needsActions` in brain.js) o è di livello smart; timeout e 5xx bloccano con attesa che raddoppia
  (30 s → 30 min) invece di 30 s fissi; stima token ×1,15.
- **I comandi al PC non tornavano mai indietro**: restavano `queued` per sempre e Kestra non sapeva se erano riusciti.
  Ora la consegna segna `consegnato`, `jarvis_desktop.py` (`run_and_report`) manda `POST /api/devices/result`
  con esito e finestra attiva dopo il comando, e il prompt dei dispositivi mostra gli esiti degli ultimi 15 minuti
  come fatti osservati. Il prompt dice anche cosa il PC **non** sa fare (cliccare dentro una finestra).
- **Automatismi imparati male**: si salvavano con la ricerca già scritta (`google.com/search?q=El+uva+boss`) o con la
  frase intera come nome dell'app ("uva boss su prime video"), e una domanda dopo il comando valeva come conferma.
  Ora `isSaneSkill` li scarta (restano salvati ma non partono), la proposta salva solo il sito, una domanda o la
  stessa frase ripetuta non conferma, "non mi sembra / niente / non lo apre" scartano, e per far partire un
  automatismo serve un verbo di comando ("agenda Google" non apre più "google su PC"). "apri X su Prime Video"
  cerca X; "account Outlook" non diventa un profilo Chrome.
- Promesse al presente senza azione ("apro", "clicco", "ci penso io… apro") ora fanno scattare la riparazione.
- Sessione/ricetta = `live_card` checklist dentro Kestra, mai un'altra app. Domande su modelli IA e link aggiornati
  passano dalla ricerca web.

Valutazione dei consigli di Gemini (19/11): già presenti = blocco dei modelli per errore (402/404/410/429), budget di
contesto con `contextReport`, verifica `CLAIM_WORDS` + riparazione, conferma prima di inviare/chiamare, memoria
separata in moduli/continuità/progetti. Fatti ora = esito a ciclo chiuso sul PC, requisito di capacità (lite fuori
dalle azioni), backoff esponenziale, margine sui token. Rimandati = JSON Schema rigido (non tutti i provider
gratuiti lo supportano allo stesso modo; il parser tollerante più la riparazione bastano per ora), cifratura a
riposo (il Durable Object è già cifrato da Cloudflare), fine-tuning di un modello personale (serve prima un archivio
di tracce verificate, che adesso iniziamo a raccogliere con gli esiti dei comandi).

## Sessione di cucina a schermo (19/11/2026)
- Alessio vuole che una ricetta resti a schermo dentro Kestra come "sessione di cucina", con dosi e passaggi, e che si
  possa salvare. Prima c'era solo `activeRecipeSession` nel diario (titolo + un passaggio di testo, visibile solo in Oggi),
  e il modello a volte apriva l'app bookAmeal.
- Nuovo `server/src/cooking.js`: azione `recipe {title, servings, kcal, minutes, ingredients:[{name, qty}], steps:[...]}`
  (kv `cookingSession`), `recipe_step` (next/prev/goto), `recipe_toggle` (ingrediente preso), `recipe_save` (kv `recipes`
  e anche nel ricettario della dieta `savedRecipes`, con i grammi), `recipe_open` (anche da vecchie ricette del
  ricettario), `recipe_close`, `recipe_delete`.
- Scheda in Kestra (sotto la sfera), Oggi e Attività (con "Ricette salvate" da riaprire). A voce "avanti", "indietro",
  "ripeti" scorrono i passaggi senza chiamare un modello (`cooking.voiceStep`, prima di `handleCoreIntent`).
- Anteprima: `/mnt/project-files/jarvis/anteprime-cucina/sessione-cucina.png`.
## Modello dedicato alla parola "Kestra" (app 2.41, 19/11/2026)
Con la 2.37 il riconoscimento forte era acceso e riceveva audio (diagnosi "Stato": microfono al 9%, alzato ×5),
ma non aveva MAI sentito "Kestra". Prove sulla registrazione di Alessio e su voci italiane sintetiche: il modello
inglese di sherpa-onnx capisce "CASE THERE ARE CASE" e non scatta a nessuna soglia; anche il modello a fonemi
(zh-en 3M) arriva al massimo a 14 su 63 da vicino e quasi zero da lontano. Un confronto diretto con le
registrazioni (MFCC + DTW) non distingue "Kestra" da finestra/maestra/orchestra. Scelta di Alessio: addestrare un
modello solo per "Kestra".
- **Come funziona** (stile openWakeWord, Apache 2.0): due modelli già addestrati e fissi trasformano l'audio in
  "vettori di suoni" (melspettrogramma 32 bande ogni 10 ms → embedding di 96 numeri ogni 80 ms); una piccola rete
  nostra (1536 → 64 → 64 → 1) guarda gli ultimi 16 vettori (~1,3 s) e dà un punteggio 0..1. In app:
  `voice/KestraDetector.kt` (streaming + rete, senza Android, testato), `voice/KestraOnnx.kt` (onnxruntime-android
  1.32), `voice/KestraKws.kt` (microfono, guadagno automatico, microfono muto, diagnosi). Modelli in
  `app/src/main/assets/kestra/` (`melspectrogram.onnx`, `embedding_model.onnx`, `kestra_ww.json`). sherpa-onnx
  è stato tolto (sorgenti, `fetch_kws.sh`, librerie). Solo arm64 (`abiFilters`) per non gonfiare l'APK.
- **Stessi numeri del telefono**: i vettori per l'addestramento si calcolano ESATTAMENTE come nell'app (pezzi da
  1280 campioni, spettro sugli ultimi 1760, righe iniziali a 1): calcolarli sul file intero dava valori diversi
  del 10-15% e il modello scattava sul parlato normale. `features.py` e `KestraDetector.kt` vanno cambiati insieme.
- **Addestramento** (`scripts/kestra_ww/`): `make_kit.py` in CI (`kestra-kit.yml`) sintetizza migliaia di
  "Kestra" e di frasi/parole simili con voci Piper italiane, spagnole, portoghesi, catalane, rumene e 160 voci
  inglesi, in una stanza rumorosa, vicino e lontano, col guadagno automatico dell'app; `fetch_negatives.py`
  (`kestra-neg.yml`) aggiunge ore di parlato, musica e rumore già pronte di openWakeWord. Tutto finisce nella
  release `kestra-kit` (solo vettori, nessuna registrazione reale). `train.py` addestra con in più i vocali di
  Alessio, passati da fuori: **le sue registrazioni non vanno MAI nel repository** (promesso). `evaluate.py`
  prova il modello come l'app, a pezzi da 80 ms, e conta chiamate e falsi allarmi.
- **Sensibilità** → punteggio minimo: `KestraKws.threshold` (Bassa 0,89, Media 0,8, Alta 0,69). Impostazioni › Telefono ›
  Stato mostra anche "Somiglianza con Kestra" (ultimo punteggio, il più alto, soglia): serve a tarare.
- **Risultati (19/11/2026)** con `evaluate.py`, a pezzi da 80 ms come il telefono. Le 15 frasi di Alessio non
  sono mai state usate per addestrare: il modello ha riconosciuto 7 nomi su circa 8 (6 a volume ×0,1). Nei suoi
  ~6 minuti di parlato senza il nome è scattato 0 volte. Su 5,3 ore di parlato, musica e rumore mai visti scatta
  2,6 volte l'ora a soglia 0,8 e 1,3 a 0,9. Prima prova "onesta", addestrata solo coi nomi detti vicino: dalla
  scrivania ne ha sentiti 10 su 12. Se scatta troppo o troppo poco nella vita vera: guardare "Somiglianza" in
  Stato, cambiare la soglia, oppure aggiungere vocali e riaddestrare (vedi `scripts/kestra_ww/README.md`).
- **Correzione dopo la prova sul telefono (app 2.42)**: con la 2.41 scattava con orchestra, finestra e la TV
  accesa, e dopo una chiamata a vuoto faceva bip a raffica. Il bip veniva dalla "conversazione aperta" di 45 s:
  il riconoscimento di Google ripartiva ogni mezzo secondo, con il suo bip. Ora, se dopo il nome non arriva
  nessuna richiesta, si torna subito ad aspettare (`firstCommandPending`); Stato conta queste chiamate vuote. Il
  modello deve superare la soglia per 2 passi di fila (`KestraKws.CONSECUTIVE`, 160 ms). Le soglie salgono:
  Bassa 0,93, Media 0,87, Alta 0,79. Sulle prove: dalla scrivania 11 su 12 (prima 12). Su 5,3 ore di audio vario,
  calcolate passo per passo, i falsi allarmi scendono da ~9 a ~1,5 l'ora.

## Niente bip alla chiamata, contatore delle scritture, backup dal telefono (app 2.43, 19/11/2026)
- **Chiamata**: Alessio non vuole bip, solo la voce. Quando la si chiama, Kestra risponde a voce con una frase breve
  presa da un repertorio di 30 ("Ciao Capo.", "Sì Capo?", "Dimmi tutto."...), mai una delle ultime 10
  (`voice/WakeGreetings.kt`). Se la richiesta è già nella frase ("Kestra, che ore sono") risponde e basta. Il
  bip del riconoscimento di Google all'apertura del microfono è coperto zittendo per 0,9 s i suoni di sistema e
  di notifica, solo se erano accesi e solo per l'ascolto della richiesta. Il bip resta solo con le risposte a
  voce spente.
- **Scritture di Cloudflare** (il limite di 100.000 righe al giorno è finito di nuovo il 19/11): `db.js` conta le
  righe scritte davvero (`rowsWritten` del cursore SQL) per richiesta (`POST /api/chat`, `battito`...) e per
  tabella. I conti si salvano in kv `writeStats` al massimo ogni 15 minuti. Si vedono in `GET /api/writes` e in
  Impostazioni › Dati ("Quante scritture oggi?"). Le notifiche del telefono scrivono solo se ne arriva una nuova.
- **Backup dall'app**: nel WebView i download del browser non partono, quindi `JarvisNative.saveDownload` salva il
  file nella cartella Download.

## Ricette con grammi e calorie per ogni ingrediente (19/11/2026)
- Problema visto dal Capo: il totale di una ricetta era un numero unico detto dal modello, che si dimenticava la piadina; e la schermata della ricetta non poteva mostrare le calorie accanto agli ingredienti (le teneva solo come testo "150 g").
- Ora ogni ingrediente della sessione di cucina ha grammi, kcal e macro di QUELLA dose; il totale lo calcola il server sommando gli ingredienti (`cooking.totals`), mai più il numero del modello quando ci sono i valori.
- Se il modello non dà le calorie di un ingrediente, `server/src/foods.js` le stima da una tabella piccola di cibi comuni (valori medi per 100 g, pezzi tipo "1 piadina" = 110 g, cucchiai); a schermo hanno "~". Se non si può stimare, l'ingrediente è segnato "? kcal" e compare in "Senza calorie" invece di sparire.
- La scheda mostra "nome · dose · kcal · proteine" per riga e sotto il totale con proteine, carboidrati e grassi. Il ricettario della dieta riceve i valori veri.
- Per le correzioni il modello vede nel contesto gli ingredienti con le calorie e rimanda `recipe` con lo stesso titolo: passaggi e punto in cui eri restano.

## Modelli più forti per i compiti e compiti in background che si controllano da soli (19/11/2026)
- Richiesta del Capo: modelli gratuiti quasi al livello dei migliori, e compiti ("fai questo, poi quello") portati a termine in background senza dover correggere gli errori.
- **Due modi di scegliere il modello.** La chat dal vivo resta com'era: prima la velocità (`prio`). I compiti in background usano `best: true` in `router.chat`: si ordina per qualità `q` (1-10, nuovo campo in `models.js`) e si ammettono i modelli del nuovo tier `deep`, lenti ma fortissimi, che la chat non usa mai. `avoid` mette in fondo un modello (secondo parere dopo un errore). Timeout 60 s in background, 120 s per i `deep`.
- **Modelli aggiunti** (ricerca del 19/11 sui cataloghi pubblici; se un nome è sbagliato il provider risponde 404 e il router lo mette in pausa 24 ore):
  - NVIDIA (stessa `NVIDIA_API_KEY`): `moonshotai/kimi-k3.1-pro` (q 10, deep), `moonshotai/kimi-k3` (q 9, deep), `deepseek-ai/deepseek-v4.1-flash` (q 8, endpoint gratuito), `nvidia/nemotron-3.5-super-vl-120b-a12b` (visione).
  - Cloudflare Workers AI col binding `AI` in `wrangler.toml` (nessuna chiave): `@cf/zai-org/glm-5.3`, `@cf/qwen/qwen3.8-27b`, `@cf/openai/gpt-oss-120b`. Solo 10.000 neuroni gratis al giorno, quindi è una riserva con `rpd` bassi; si chiede `reasoning_effort: low` perché alcuni partono da "xhigh".
- **Elenco modelli personalizzato**: i modelli con `added` si aggiungono anche a un elenco salvato prima. Chi salva un elenco da Impostazioni sceglie anche cosa lasciare fuori (kv `modelsRemoved`).
- **Compiti affidabili** (`jobs.js`): il pianificatore fa almeno un passo per ogni richiesta e scrive un criterio "fatto bene se". Ogni passo smart (o con azioni, o di codice) passa da un revisore su un altro modello: se boccia, il passo si rifà con le critiche e con un modello diverso (massimo 3 tentativi). Le azioni vere del passo (blocco ```azioni: promemoria, ricordi, diario, dispensa, note, PC) partono solo dopo il via libera, così un tentativo scartato non lascia doppioni. Un passo può chiedere internet scrivendo `CERCA:` o `LEGGI:` (massimo 2 volte). Alla fine un revisore confronta il compito con quanto fatto e aggiunge, una volta sola, i passi dimenticati. L'avviso finale dice cosa è stato fatto e cosa no.
- **Telefono**: un compito in background non usa il telefono da solo (servono conferme e lo schermo sbloccato). L'azione resta in kv `phonePending` per 15 minuti e arriva un avviso "mi serve il telefono"; il Capo risponde "fallo".
- In chat, una frase con più richieste: quelle immediate tutte nelle actions, quelle lunghe in UN solo `start_job` con l'elenco numerato (regola in `context.js`).

## Kestra modifica anche il server, solo con test verdi e approvazione (19/11/2026)
- Richiesta del Capo: Kestra deve poter migliorare da sola anche come lavora, senza rischi.
- `coder.js`: oltre a `web/` il modello può chiedere (`{"need": [...]}`, max 4) e modificare i file di `server/src/`. Usa il modello più forte (`best`).
- **Regole che il codice fa rispettare** (`applyEdits`):
  - **File protetti**: `coder.js` (così non si toglie i limiti da sola), `db.js` (i dati), `index.js` (il token), `api.js`, `forward.js` e `test/helpers.js`.
  - **Pezzi di sicurezza**: nomi come `CLAIM_WORDS`, `guardMove`, `holdEmergencyCall`, `phonePending` e `sameToken` non possono comparire meno volte dopo la modifica.
  - **Test**: ogni modifica al server deve creare un test nuovo `server/test/kestra-<nome>.test.js`. I test esistenti non si toccano.
- **Ciclo dei test**: una modifica al server passa in stato `testing`. Il battito del Durable Object (`coder.checkTests`, ogni minuto finché serve) legge il controllo "Server e web (test)" del ramo su GitHub; "Workers Builds" si ignora perché sui rami fallisce sempre.
  - Se i test passano, la modifica diventa `ready` e arriva l'avviso "dimmi approva".
  - Se falliscono, Kestra legge il registro dei test (`actions/jobs/<id>/logs`), corregge sullo stesso ramo e riprova, al massimo 2 volte (`FIX_ROUNDS`). Poi la modifica diventa `failed` e non va mai online.
  - Se dopo 40 minuti i test non sono ancora partiti, la modifica diventa `failed`.
- **Approvazione**: una modifica in prova non si approva. Nell'app la scheda mostra i file cambiati e il bottone "Vedi le modifiche", che apre la PR su GitHub. Per le modifiche al server non c'è un'anteprima visiva.
- **Annulla** (`code_revert`, `POST /api/code/<id>/revert`): rimette i file com'erano al commit di partenza (colonna `base`), cancella i file nuovi (`created_files`) e unisce subito, perché l'ha chiesto il Capo.
- **Permessi del `GITHUB_TOKEN`**: oltre a Contents e Pull requests (lettura e scrittura) servono "Checks: Read" e, per leggere gli errori dei test, "Actions: Read". Senza "Checks" la modifica si ferma con un messaggio chiaro.
## Kestra anche col server bloccato (19/11/2026)

Il Capo voleva aprire grafo, storico e alcune funzioni anche quando il server è bloccato (scritture gratuite di Cloudflare finite, Cloudflare giù, telefono senza rete). Prima l'app restava su "Carico…" o "Non riesco a contattare il server". Solo web e server, nessun APK nuovo.

- **Copia sul telefono (`web/offline.js`).** Ogni lettura riuscita (`/state`, `/history`, `/graph`, `/projects`, ...) resta in `localStorage` (`kestra_cache:<percorso>`). All'avvio l'app mostra subito l'ultima copia e poi aggiorna dal server. Se il server non risponde (rete, 502/503/504, letture oltre 9 s) si usa la copia e in alto compare una striscia arancione che dice perché.
- **Service worker.** Se la rete non risponde entro 4 s, la pagina arriva dalla copia; ora copia anche `offline.js`, `net2d.js` e la finestra sopra le app.
- **Scritture finite: le letture funzionano.** `db.view({ tolerant })` in `db.js`: per le richieste GET e per la chat una scrittura rifiutata per il limite si salta invece di far fallire tutto (una vista per richiesta, perché il Durable Object intreccia più richieste). Le altre richieste restano rigide e rispondono 503 con `writesBlocked: true`. `/api/state` ha `server: { writesBlocked, until }`.
- **Chat con le scritture finite.** Risponde lo stesso; la risposta dice onestamente che non è stata salvata (`unsaved`). Le azioni ripetibili (diario, ricordi, promemoria, cucina: `brain.isReplayable`) tornano in `pendingActions` e il telefono le mette in coda insieme ai due messaggi.
- **Coda e `/api/sync`.** Il telefono tiene in coda (`kestra_queue`) azioni, messaggi e frasi da dare al modello. Al ritorno del server le manda a `POST /api/sync`. Ogni operazione ha un id (kv `syncedOps`, ultimi 300), così se la risposta si perde e il telefono le rimanda non si applicano due volte. Si usa l'ora vera dell'operazione: un pasto delle 22 resta nel suo giorno. Le frasi rimandate al modello portano l'ora e il divieto di azioni su telefono/PC; le azioni sul telefono non entrano mai in coda.
- **Cosa fa Kestra da sola senza server** (`localAnswer`): timer, ora, apri app, chiama un contatto della rubrica (non numeri), calorie/proteine di oggi, ultima pesata, prossimi promemoria. Mentre è offline fa suonare anche i promemoria entro 12 ore. Pasti, sport, peso e "ricordami" si segnano e si registrano dopo; il resto riceve l'elenco di cosa si può fare.
- **Limite noto.** La voce dell'app Android (servizio nativo) passa ancora direttamente dal server: senza server risponde con l'errore. Per farla funzionare offline serve un APK.
- Test: `server/test/senza_server.test.js`.

## Sfera e battito senza scritture inutili (20/11/2026)
Il 20/11 alle 9:43 il contatore diceva 15.283 righe: GET /api/graph 7.769 e battito 6.912. La causa: `memory.tidyTopics`
riscriveva ogni argomento annidato (UPDATE parent/label con gli stessi valori) a ogni lettura della sfera e a ogni giro
del battito. La correzione di PR #40 non era ancora unita, quindi è stata ripresa qui.
- `tidyTopics` scrive solo se parent o etichetta cambiano davvero; le letture (`/api/graph`, `/api/mind`) riordinano solo
  se nel frattempo sono arrivati argomenti nuovi (`memory.tidyIfDirty`, segno in memoria).
- `kvSet` non tocca la riga se il valore è uguale (`WHERE kv.value IS NOT excluded.value`): zero righe per salvataggi ripetuti.
- In memoria del Durable Object (`memGet`/`memSet` in `db.js`, persi a un riavvio senza danni): `lastSelfInterrogateMs`,
  `lastAutoTidyMs`, `initiativeTickMs`, l'ultimo giro a vuoto di `lastSelfHeal` (salvato solo se cambia qualcosa).
- Il conto delle scritture ricorda quando è stato salvato (`savedAt`), così non si riscrive a ogni riavvio dell'oggetto.
- Test `scritture.test.js`: 5 letture di sfera e mente + 5 battiti a vuoto = 0 righe.

## Niente bip del microfono durante la richiesta (app 2.44, 20/11/2026)
Alessio sentiva "TT" all'attivazione, "tum tum" dopo la domanda, un "tintino" dopo la risposta e un altro "tum tum"
alla chiusura. Erano i bip del riconoscimento di Google (apertura, fine frase, chiusura per silenzio) e il nostro
ToneGenerator prima di riascoltare. `JarvisService`: hushHold/hushRelease zittiscono sistema, notifiche e, se non suona
musica, il volume multimediale per tutta la richiesta (fino a 0,9 s dopo la fine); l'apertura dell'ascolto della parola
d'ordine è coperta per 1,2 s. Appena Kestra parla (`Speaker` listener) tutto si riaccende subito; massimo 20 s zitti.
Il bip prima di riascoltare resta solo con le risposte a voce spente.

## Meno chiamate false con TV e video (app 2.45, 20/11/2026)
Alessio: con la 2.44 Kestra si attivava e rispondeva spesso con la TV e con i video di TikTok, YouTube e Instagram.
Riaddestrare con la TV dentro aveva peggiorato la vita vera (vedi sopra), quindi il modello resta quello della 2.41.
- **Prove sulle sue registrazioni** (stessa catena del telefono: pezzi da 100 ms, guadagno, tanh): il suo "Kestra" vero
  arriva quasi sempre a 1,00 per più passi di fila; le parole simili si fermano a 0,88; i 4 minuti di TV registrati e
  i suoi ~6 minuti di parlato non superano 0,2. Un indice di "stanza piena di voci" (energia continua) NON separa la TV
  dal suo parlato (il suo è anche più continuo): scartato.
- **Video o musica sul telefono** (`AudioManager.isMusicActive`, controllato ogni mezzo secondo da `KestraKws`): la
  soglia sale a 0,97 (`T_MEDIA`). Sulle registrazioni restano 32 chiamate su 34 (a 0,87: 34). Se la chiamata arriva
  durante un video è "cauta": niente saluto a voce sopra il video, niente app in primo piano, una vibrazione breve
  (permesso VIBRATE) e "Ti ascolto" nella finestra sopra le app.
- **Filtro TV sulla prima frase dopo il nome**: dopo ogni chiamata del modello senza richiesta nella stessa frase, la
  frase sentita dopo va al server con `afterWake: true` (e `media: true` se c'era un video). `followupVerdict` con
  `afterWake` non fa passare da sole le frasi corte né i "sì" (con la TV sono quasi sempre dialogo): passano i comandi
  chiari, "che ore/che tempo", i saluti; il resto lo decide il modello veloce con un prompt sui falsi allarmi. Se è TV:
  nessuna risposta, kv `ignoredHeard`, si torna subito ad aspettare. Se il modello non risponde, la richiesta passa.
- **Stato** (Impostazioni › Telefono): quante chiamate con un video in corso, quante scartate perché dopo c'era la TV,
  e un avviso quando il telefono sta suonando qualcosa.
- Test: `server/test/wake_tv.test.js`, `KestraKwsTest` (soglia con video).
- **Correzione dello stesso giorno**: con la 2.45 Alessio sentiva "eccomi" e poi niente: il filtro sulla prima frase
  dopo il nome scartava anche le sue richieste vere. Ora il filtro vale solo se il telefono stava suonando un video o
  musica (`media`); con la TV nella stanza il nome sentito risponde come prima (solo server, nessun APK).

## Bip "a caso" col microfono muto (app 2.46, 20/11/2026)
Lo Stato di Alessio diceva "Android ha dato al servizio un microfono muto". In quel caso l'app passava per 10 minuti al
riconoscimento di Google per aspettare la parola, e ogni giro di Google si chiude con un bip: bip senza motivo apparente.
- Il riconoscimento forte si riprova dopo 45 s (`KestraKws.SILENCE_RETRY_MS`), non dopo 10 minuti: spesso il muto dura
  solo finché un'altra app usa il microfono.
- Durante l'attesa con Google i suoni di sistema, notifiche e (se non suona musica) multimediali restano zitti per tutto
  il giro (`hushFor(15_000)`, rinnovato a ogni giro), non solo all'apertura. Si riaccendono appena Kestra parla o al
  massimo 15 s dopo l'ultimo giro.

## Modalità Claude: Kestra fa da voce all'app di Claude (app 2.48, 20/11/2026)

Alessio studia inglese (B2) in un progetto dell'app ufficiale di Claude, ma dentro i progetti la voce di Claude non funziona. Kestra fa da ponte vocale **solo sullo schermo del telefono**: niente accesso all'account Claude, niente server, niente modelli.

- **Accensione:** "Kestra, modalità Claude" (anche "leggimi Claude", "claude mode"; riconosciuto sul telefono, `ClaudeChat.isStartPhrase`). Apre l'app di Claude se non è davanti. Serve l'Accessibilità "Kestra: usa il telefono".
- **Lettura:** `device/ClaudeBridge.kt` legge la lista della conversazione ogni 0,7 s (e subito quando l'app di Claude cambia schermo). La risposta è ciò che viene **dopo l'ultimo messaggio di Alessio** (`ClaudeChat.update`). Ciò che c'era sullo schermo all'accensione, o in un'altra chat aperta dopo, è "già visto" e non si legge mai. I paragrafi già finiti si leggono subito; l'ultimo quando il testo resta fermo 1,5 s e non c'è il tasto "interrompi" (dopo 12 s fermo si legge comunque). Le risposte possono essere in italiano o in inglese: `ClaudeChat.language` decide la lingua prevalente della risposta e la voce la usa per i pezzi senza indizi chiari (`Speaker.speak(preferEnglish)`); le frasi chiaramente dell'altra lingua cambiano voce.
- **Dettatura:** finita la lettura Kestra ascolta subito, senza "Kestra", con pause lunghe (2,6 s), nella lingua dell'ultima risposta di Claude (inglese all'inizio); su Android 14+ il riconoscitore può passare all'altra lingua a metà frase. Ciò che sente va nella casella di Claude (`ACTION_SET_TEXT`, altrimenti incolla) e preme il tasto invia. Se non trova la casella o il tasto lo dice ("premilo tu"), mai un finto "inviato". Dopo il nome "Kestra" la richiesta detta nella stessa frase (ascoltata in italiano) si scarta e si riascolta in inglese, tranne i comandi.
- **Comandi:** "basta" / "stop" / "esci dalla modalità Claude" chiude; "ripeti" / "repeat" rilegge l'ultima risposta. Anche il tasto "Esci" nella notifica; si chiude da sola dopo 30 minuti senza attività. Mentre Kestra legge il microfono è spento (anti-eco): per interromperla si usa la notifica.
- **Progetti:** la modalità lavora sulla chat aperta, anche dentro un progetto. Anche in modalità, "apri il progetto inglese", "torna alla lista dei progetti", "nuova chat" (`ClaudeChat.isNavPhrase`) non vanno a Claude: li fa l'agente del telefono nell'app di Claude. La chat appena aperta conta come "già vista".
- **Messaggi scritti a mano:** se la casella si svuota dopo che Alessio ha scritto, quel testo diventa il nuovo punto fermo, così la risposta si legge lo stesso.
- **Limiti noti:** gli id interni dell'app di Claude non sono pubblici e cambiano: tutto si basa su testi e pulsanti visibili (`ClaudeChat.isSendButton`, `isStopButton`, etichette da ignorare). **Non è stato provato su un telefono vero.** Lo stato si vede in Impostazioni › Stato ("Modalità Claude: …, risposte lette N, messaggi inviati M"): se dice "non trovo la casella" o "non trovo il tasto invia", vanno adattate quelle regole.
- **Kestra usa Claude da sola** (app 2.51, richiesta di Alessio: "gestione a 360 gradi dei progetti di Claude", non solo l'inglese). Tre modi, riconosciuti sul telefono (`ClaudeChat`):
  - *Informarsi* (`studyRequest`): "informati sul progetto Monomitos su Claude", "guarda su Claude che progetti ho", "informati sul progetto" (quello aperto). L'agente del telefono apre il progetto, `ClaudeBridge.harvest` legge tutto lo schermo scorrendo (istruzioni, file, chat), il testo va al server che riassume a voce e salva in memoria.
  - *Domanda singola* (`askRequest`): "chiedi a Claude nel progetto Monomitos se …". Apre il progetto, nuova chat, scrive, legge la risposta e chiude (`askOnce`, `oneShot`). Il nome del progetto è una parola (più un codice tipo "b2").
  - *Dal vivo*: la modalità Claude qui sopra. Con "facciamo il progetto B2", "riprendiamo la lezione di inglese", "lavoriamo a Monomitos su Claude" (`workRequest`) Kestra apre il progetto e la sua chat più recente, legge l'ultimo messaggio ("Eravamo rimasti qui") e passa alla modalità dal vivo: la lezione la guida Claude con le istruzioni del suo progetto. Senza "progetto", "lezione" o "su Claude" la frase non conta (es. "facciamo la spesa").
  Solo lettura dello schermo: se l'app di Claude cambia aspetto, l'agente del telefono si adatta (decide il modello), la lettura del testo no.
- **La scheda Progetti diventa "Claude"** (richiesta di Alessio, 20/11): i progetti veri sono quelli dell'app di Claude (Inglese B2, Monomitos, ...). La scheda ha "Modalità Claude" (con un nome di progetto facoltativo, che l'agente del telefono apre) e "Apri Claude". I vecchi progetti di Kestra **non sono cancellati**: si aprono da "Vecchi progetti di Kestra" in fondo alla scheda. A voce: "Kestra, modalità Claude, progetto Monomitos".

## Monomythos: Kestra pubblica i post di Centro social (app 2.50, 20/11/2026)
Richiesta del Capo: quando arriva la notifica di Centro social, Kestra copia il testo di TikTok, pubblica il video su TikTok, copia il testo (diverso) di Instagram, pubblica su Instagram, poi fa gli screenshot delle statistiche e li carica nella sezione apposita di Centro social. Se la notifica arriva in ritardo o prima del post, ricontrolla ogni ora guardando indietro di qualche ora (non un giorno).
- **Dove stanno i dati:** Centro social (repo privato `AlexxCast/centro-social`) è solo una pagina; i dati sono nel ramo `hub-dati` del repo pubblico `AlexxCast/Monomytos`: `pubblicazioni.json` (post pronti, un post per social con la sua `didascalia_instagram`, che è anche il testo di TikTok), `decisioni.json` (cosa ha già fatto il Capo), `instagram_screen/` (screenshot letti dall'analisi AI). Kestra li legge da raw.githubusercontent senza chiavi.
- **Server (`server/src/social.js`):** un post va pubblicato a mano se TikTok è finito nella posta (`SEND_TO_USER_INBOX`, bozza) o Instagram non è `ok`; mai le prove, mai i post già in `decisioni.json`, solo le ultime 6 ore. Il controllo gira nel battito: ogni ora, ogni 15 minuti per 3 ore dopo una notifica di Centro social (`/api/notify`, app `com.alexxcast.centrosocial`). Scrive nel database solo quando offre un post nuovo. Ogni post diventa un avviso nell'inbox con `[SOCIAL_POST:chiave|social]`.
- **Telefono (`device/SocialPoster.kt`):** scarica il video in galleria (Film › Monomythos), mette il testo negli appunti, condivide il video all'app (intent di condivisione: niente ricerca della bozza nella posta di TikTok), poi l'agente del telefono va avanti fino alla didascalia, usa la nuova mossa `paste` (copia-incolla vero, con riserva `SET_TEXT`) e pubblica. Prima TikTok, poi Instagram, un post alla volta.
- **Conferma:** pubblicare non si annulla. Di base arriva una notifica "Post Monomythos pronto" con **Pubblica** (chiede lo sblocco del telefono) e **Salta**; il tocco su Pubblica è la conferma e il server lo passa al modello (`confirmed`, `phone.CONFIRM_TAPPED`). Senza chiedere solo con "Pubblica senza chiedere" in Impostazioni › Monomythos (spento di base), e comunque mai a telefono bloccato.
- **Dopo:** il post è segnato `pubblicata_a_mano` in `decisioni.json` (sparisce da "Da pubblicare a mano" di Centro social). Dopo Instagram l'agente apre Dashboard professionale/Statistiche, due screenshot (Accessibilità `takeScreenshot`, Android 11+) in JPEG in `instagram_screen/` di `hub-dati`. Scrivere su Monomytos richiede il Secret `MONOMYTOS_TOKEN` (la stessa chiave fine-grained di Centro social).
- **Limiti noti:** comandare TikTok e Instagram dallo schermo è fragile (cambiano spesso le schermate) e non è ancora provato sul telefono vero. Se si ferma, la notifica resta per riprovare e il motivo finisce nel registro di Impostazioni › Monomythos.

## Pubblicazione social affidabile + compiti ripetuti (app 2.56, 26/11/2026)
Richiesta del Capo: pubblicare il post di Centro social su Instagram e TikTok, poi gli screenshot delle statistiche di Instagram nel posto giusto di Centro social, e in futuro altri compiti così ripetuti ogni giorno: "deve funzionare sempre e bene". Fallimenti veri visti: «pg aegis» su entrambi, «argo 3» su Instagram, sempre con "Non ho capito come proseguire su questo schermo" (JSON del modello rotto), e nessuno screenshot delle statistiche mai caricato.
- **API ufficiali prima di tutto:** Instagram lo pubblica già Centro social con l'API ufficiale (`promo/pubblica.js` del repo Monomytos, Reels via `graph.instagram.com`) e ne legge le statistiche (`promo/statistiche.js`): mancano solo i Secrets `IG_USER_ID` e `IG_ACCESS_TOKEN` nel repo Monomytos (guida in `promo/LEGGIMI.md`, "Instagram Reels", 30 minuti, account Creator gratis, niente revisione Meta). Con quelli Instagram esce da solo (`esito: ok`) e Kestra non lo tocca più. TikTok invece pubblica in pubblico via API solo dopo l'audit di TikTok (prima i post sono "solo io"): resta la bozza nella posta + Kestra dal telefono. Kestra condivide il video scaricato all'editor di TikTok (non cerca la bozza senza testo nella posta).
- **Ricetta fissa (`server/src/social_recipe.js`):** per le schermate di pubblicazione la mossa la decide il codice, non il modello: Avanti → incolla la descrizione → controlla che il testo nel campo sia quello giusto → Pubblica/Condividi → fatto quando compare "caricamento/pubblicazione in corso" o l'editor si chiude. Instagram sceglie sempre Reel. Chiude i suggerimenti ("Ho capito", "Non ora"), mai "Annulla/Scarta". Mai Pubblica senza la descrizione verificata. Schermo diverso dal previsto (accesso, password, finestre nuove) → decide il modello come prima. Il telefono la chiede con `recipe` ed `expect` in `/api/phone/step`.
- **Agente telefono meno fragile (`phone.js`):** JSON del modello rotto → si riprova subito con un altro modello; se ancora rotto o modello giù → `wait` e si rilegge lo schermo; solo alla terza volta di fila ci si ferma con un messaggio onesto. Il telefono riprova una volta se la rete salta durante un passo (`Cloud.phoneStep`). Nelle pubblicazioni "Avanti" ripetuto non ferma il compito e i passi massimi sono 22.
- **Ritentativi ed esito onesto (`social.js`):** tentativo fallito → si riprova dopo 20 minuti, al massimo 3 tentativi, poi un avviso chiaro con l'ultimo motivo. Telefono bloccato/occupato = "rimandato", non conta. Ogni tentativo riparte da un editor pulito (`FLAG_ACTIVITY_CLEAR_TASK`) e dopo un errore il telefono torna alla Home. Post uscito dalla finestra di 6 ore senza pubblicazione → avviso, mai in silenzio. "Salta" nella notifica = nessun nuovo tentativo.
- **Controllo vero:** dopo "pubblicato" Kestra cerca il video in `statistiche.json` (API ufficiali, ogni 6 ore) confrontando l'inizio della descrizione: trovato → "Confermato da TikTok"; statistiche più nuove di 2 ore dopo la pubblicazione e video assente → avviso "non lo trovo, controlla". Senza API collegata resta "pubblicato secondo lo schermo".
- **Statistiche di Instagram:** dopo ogni Instagram e comunque ogni giorno all'ora scelta (Impostazioni › Monomythos, predefinita 21:30, avviso `[SOCIAL_STATS:giorno]`), al massimo 3 tentativi a 40 minuti. Il telefono apre Instagram da capo, arriva alle statistiche, controlla che sullo schermo ci siano davvero (account raggiunti, interazioni…), fa 3 screenshot PNG e li carica in `instagram_screen/` con lo stesso nome dei file di Centro social (`2026-11-26-21-30_1.png`, ora italiana). Prima erano JPEG `_kestra_` e partivano solo dopo un Instagram riuscito.
- **Compiti ripetuti (`server/src/routines.js`, `device/RoutineRunner.kt`):** "ogni giorno alle 21 fai X sul telefono" (azione `routine_add {goal, time, repeat, kind}`, o Impostazioni › Compiti ripetuti). Tipi: `telefono` (obiettivo qualsiasi, con l'agente) e `statistiche_instagram`. Il battito manda `[ROUTINE:id|tipo]`, il telefono risponde sempre a `/api/routines/done`; fallito → riprova dopo 10 minuti (3 tentativi), nessuna risposta dopo 30 minuti = tentativo, telefono bloccato = aspetta 20 minuti (massimo 4 ore); alla fine un avviso con il motivo. Non sono promemoria: i promemoria avvisano, questi fanno.
- **Prima il browser del PC (2/12/2026, scelta proposta ad Alessio):** con "Pubblica senza chiedere" e l'opzione "Prima dal browser del PC" (accesa di base), se un PC è acceso con Chrome e l'estensione Kestra Bridge (il demone manda `bridge: true` nel battito quando l'estensione ha chiesto i compiti negli ultimi 3 minuti) il post va al PC (comando `social_publish`, `run_social_publish` → `kestra_bridge_server.publish_post_and_wait` → TikTok Studio / Meta Business Suite) e l'esito torna a `/api/social/done` con `via: 'pc'`. Se il PC fallisce passa subito al telefono senza consumare i suoi 3 tentativi; se non risponde in 25 minuti, idem. Gli adattatori ora scrivono la descrizione come una persona (`setEditableText`: seleziona tutto + `insertText`, prima impostavano `textContent` che gli editor di React ignorano) e NON pubblicano se il testo non risulta nel campo; dopo il clic su Pubblica l'esito è sempre "pubblicato" (mai ritentare: sarebbe un doppione), con `verified: pagina|clic`.
- **Limiti onesti:** le schermate vere di TikTok/Instagram non le abbiamo viste: i testi dei pulsanti sono quelli noti (italiano e inglese); se l'app li cambia decide il modello e il registro dice dove si è fermata. Le risposte del telefono servono l'APK 2.56.

---

## Stabilità del cervello, modelli e diario palestra (23/11/2026)

Dall'analisi degli scambi reali del 21/11/2026 (colazione e allenamento *Giorno C*) sono emerse cinque cause concatenate dei malfunzionamenti, risolte insieme senza toccare l'APK:

1. **Prompt compatto (~16k → ~4,5–6k token) e sblocco di Groq:** `dietContext` (`server/src/diet.js`) caricava sempre `DIARIO GIORNI 4-31` (~5.600 token) e `STORICO` ad ogni turno. Ora usa `compact: true` quando la frase non chiede lo storico oltre i 3 giorni (`HISTORY_DIET_RE`) e `sportOnly: true` quando si parla solo di allenamento (niente `DISPENSA`/`RICETTARIO`). In più `buildMessages` (`server/src/context.js`) limita il budget in base a `model.tpm` (`Math.floor(model.tpm * 0.80)`) conteggiando sempre `CORE_PROMPT` in `used`, `brain.js` riduce il tetto dei ricordi generali da 24 a 12 e `router.js` ammette prompt fino all'85% del TPM prima di scartare un modello.
2. **`update_activity` e `findActivity` (`server/src/diet.js`, `context.js`, `brain.js`, `web/offline.js`):** mancava l'azione per aggiornare un allenamento già salvato (carico, ripetizioni, calorie bruciate). Aggiunti `update_activity`, `findActivity` (ricerca per ID o per parole nello stesso giorno, con fallback sull'ultimo esercizio odierno negli aggiornamenti), supporto in `delete_activity` per descrizione, `ACTION_ASK` estesa ai comandi rapidi da palestra e `REPLAYABLE` aggiornato.
3. **Controllo di onestà reale (`server/src/brain.js`):** `nothing()` considerava `parsed.topics` come azione eseguita, aggirando di fatto `CLAIM_WORDS` quasi sempre (perché il prompt chiede `topics` ad ogni turno). Rimosso il bypass di `topics`, aggiunto `corrett` in `CLAIM_WORDS` e intercettati eventuali dict Python malformati (`{'reply': ...}`) per far scattare la riparazione automatica.
4. **Catalogo modelli pulito e stop al ping-pong (`server/src/models.js`, `router.js`):** rimossi da `DEFAULT_MODELS` i modelli ritirati/non-free (`gemini-2.5-*`, `groq:llama-3.3-70b-versatile`, `minimax-m2.7`, `llama-3.1-8b-instant`, `nvidia:z-ai/glm-5.3`, `nemotron-3-super`, `kimi-k3`, `deepseek-v4.1-flash`, `workersai:@cf/zai-org/glm-5.3`), spostata `sambanova` tra `free: false`, ribilanciati i `prio` per tenere i modelli `lite` dietro ai completi e aumentato a `-2.5` il bonus di coerenza `preferKey` per modelli non-lite in `scoreLive`.
5. **Niente finti errori offline nello storico, né lezioni/job spazzatura (`web/app.js`, `web/offline.js`, `server/src/api.js`, `lessons.js`, `brain.js`):** `offlineReply` non accoda più `OFFLINE_HELP` nella coda server (mentre `localAnswer` ora riconosce e accoda gli esercizi da palestra); `/api/sync` scarta vecchi `OFFLINE_HELP` e duplicati ravvicinati entro 2 minuti; `lessons.js` filtra auto-correzioni e trascrizioni vocali rumorose; `brain.js` / `context.js` impediscono `start_job` sul cloud per cercare file locali del dispositivo.

## Direzione di lungo periodo: livello Mark III con grafica Kestra (23/11/2026)

Obiettivo condiviso da Alessio (riferimento visivo al video *Mark III* su schermo touch multi-punto): portare Kestra a quel livello di fluidità, controllo e interazione dal vivo su PC/tablet/schermo touch, **mantenendo interamente l'identità e la grafica Kestra** (palette viola/verde, logo geometrico a 3 punte, sfera neurale 3D al centro):

- **Interfaccia HUD multi-finestra reattiva:** finestre mobili/ridimensionabili e trascinabili con touch o mouse attorno alla sfera neurale 3D.
- **Apertura e gestione a voce o tocco:** richiamare schede live in tempo reale (allenamento, dieta, statistiche, video/media, controllo dispositivi PC/telefono e futura vista 3D della casa/domotica) con risposte vocali rapide senza attese.
- **Chiusura fluida ("spazza via"):** gesto/comando rapido per chiudere o raccogliere le finestre aperte e tornare subito al nucleo 3D di Kestra.
- I fix di stabilità e riduzione del contesto del 23/11/2026 pongono la base di velocità e affidabilità necessaria per arrivare a questo traguardo.

## HUD dinamico multi-finestra e precisione deterministica su pasti, allenamento e telefono (23/11/2026)

Per eliminare le ultime imprecisioni dei modelli gratuiti e trasformare l'interfaccia web nella prima versione dell'HUD dinamico ispirato al *Mark III* (senza toccare l'APK):

1. **HUD dinamico a finestre olografiche trascinabili (`web/app.js`, `web/style.css`, `web/sw.js` v69):** sostituita la pila rigida sotto la sfera con il palcoscenico `.hud-stage`. Intorno alla sfera 3D di Kestra compaiono finestre olografiche indipendenti (`.hud-win`) per schede vive (checklist esercizi, timer, cronometri, contatori), diario pasti di oggi, allenamento e calorie bruciate, cucina, grafiche in sovraimpressione e compiti in corso. Ogni finestra si trascina liberamente col dito o col mouse (`.hud-win-bar`), si riduce a pillola (`−`) o si chiude (`×`). Su schermi ampi (PC/tablet `>= 920px`) l'HUD si allarga a `1380px` disponendo le finestre su due colonne laterali intorno alla sfera 3D. Il dock rapido (`.hud-dock`) in alto permette di accendere/spegnere al volo Dieta, Sport, Dispositivi, Grafica e di spazzare via tutte le finestre con un tocco (**✦ Pulisci HUD**, doppio tocco sullo sfondo o comando vocale `"Kestra, pulisci l'HUD"`).
2. **Calcolo matematico deterministico dei pasti (`server/src/diet.js`, `server/src/foods.js`, `server/src/brain.js`):** prima ancora che il modello risponda, `foodMathPrompt` estrae cibi e grammi dal messaggio del Capo, consulta prima lo storico dei cibi già corretti nel diario (`findDiaryFoodRef`) e poi `foods.js` (arricchito con whey, cracker, gallette, fiocchi di latte, burro d'arachidi, frutta secca, cioccolato fondente) e inietta i totali matematici esatti nel prompt. In più `normalizeMealItem` ricalcola automaticamente calorie e macro in `add_meal`/`update_meal` se il modello lascia zeri o valori incoerenti (`>25%` di scarto dalla formula di Atwater `4P+4C+9G`).
3. **Calorie bruciate e durata automatiche sugli allenamenti (`server/src/diet.js`):** quando `add_activity` o `update_activity` riceve `kcal_burned <= 0` o `duration_min <= 0`, `estimateActivity` calcola automaticamente i minuti (dalle serie `3x10`, `4*6`, `3*sfinimento`) e le calorie bruciate (MET × peso del profilo + bonus per il carico in kg).
4. **Richiamo integrale Scheda A/B/C e apertura automatica finestra checklist (`server/src/brain.js`):** quando il Capo chiede `"dimmi la scheda C"`, `"cosa c'è da fare oggi in palestra"` o `"aprimi la finestra con gli esercizi"`, `loadWorkoutPlanMemories` carica tutti i ricordi del giorno richiesto, completa automaticamente la risposta se il modello ha dimenticato qualche esercizio e apre sempre la finestra interattiva `live_card` (`id: 'workout-today'`, `kind: 'checklist'`) con tutti gli esercizi spuntabili.
5. **Stop immediato del controllo telefono se chiuso o bloccato (`server/src/phone.js`):** se durante un `phone_task` l'app era già stata aperta (`opened: true`) e il Capo chiude la finestra tornando alla Home/Launcher/Kestra, `phone.step` risponde subito `{ do: 'done' }` senza mai riaprirla a forza; blocca qualsiasi seconda `open_app` nello stesso compito e si ferma immediatamente se due mosse consecutive falliscono o si ripetono identiche.

## Barra inferiore a 4 schede, fix testi, Player Video in-app, Analisi 360° con Ponte Claude e isolamento grafica per dispositivo (23/11/2026)

In seguito allo screenshot di Alessio sulla scheda *Oggi* e alle richieste sull'HUD multi-dispositivo (cache `kestra-shell-v70`, zero modifiche all'APK):

1. **Barra di navigazione inferiore snellita da 6 a 4 schede (`web/app.js`):** rimosse le schede ridondanti *Cucina* e *Attività* dalla barra inferiore (ora rimangono solo **Kestra · Oggi · Claude · Altro**). *Cucina & Dispensa* e *Attività & Timer* sono ora accessibili sia come finestre dinamiche sull'HUD sia tramite il selettore rapido a 3 pillole in cima alla scheda *Oggi*.
2. **Fix dimensionamento e a-capo dei testi nelle liste (`web/style.css`, `web/app.js`):** la regola `.grow` vale ora globalmente (`flex: 1 1 0%; min-width: 0`) anche dentro `.list > .item`; le descrizioni di pasti e allenamenti usano `.item-desc` (`white-space: normal; overflow-wrap: anywhere`) e le calorie `.item-kcal` hanno `flex: none; white-space: nowrap`, così i testi lunghi vanno a capo pulitamente senza mai spingere le calorie (`204 kcal`) o il cestino fuori dal bordo destro dello schermo.
3. **Player Video integrato dentro Kestra senza navigazione schermo (`server/src/web.js`, `brain.js`, `api.js`, `web/app.js`):** `searchYoutubeVideo` cerca il `videoId` direttamente via HTTP su YouTube (zero navigazione schermo!) e apre la finestra flottante **🎬 Player Video Kestra (`hud-video`)** con player 16:9 incorporato e barra di ricerca interna (`POST /api/video/search`).
4. **Finestra dinamica Analisi 360° & Ponte diretto Claude → Grafica + Voce senza altri modelli (`server/src/jarvis_core.js`, `api.js`, `web/app.js`):**
   - Chiedendo *"analizza il mio profilo"* (o premendo **🔄 Analizza Profilo 360°** nella finestra **📈 Analisi**), `buildFullProfileAnalysis` calcola istantaneamente a zero crediti LLM il bilancio completo (calorie, macro, deficit cumulativo, perdita stimata, allenamenti degli ultimi 7 giorni e schede in memoria), apre la grafica a barre e prepara il dossier completo per Claude (**🧠 Manda Dossier a Claude**).
   - Quando Claude restituisce l'analisi (`POST /api/claude/ingest` o messaggio `[CLAUDE] ...`), `ingestExternalAnalysis` **non chiama nessun altro modello LLM per riformulare la frase**: Kestra legge a voce le parole esatte di Claude e ne estrae deterministicamente metriche, grafico a barre e checklist operativa (`claude-plan`) sull'HUD.
5. **Grafica isolata sul dispositivo esatto della richiesta (`web/app.js`, `server/src/brain.js`, `api.js`):** ogni dispositivo genera un `clientId` univoco e dichiara `deviceKind` (`phone` o `pc`). Le richieste fatte da PC non inviano più l'azione `visual` all'overlay Android del telefono e ogni dispositivo apre le finestre grafiche/video/analisi (`localVisual`, `localVideo`, `localAnalysis`) esattamente sullo schermo da cui è partita la richiesta (con supporto tasto `Esc` e schermo intero `⛶` su PC).

## Video davvero locale in-app (0 crediti), Ponte Dual-Brain Claude + Antigravity con gestione crediti e navigazione telefono validata (23/11/2026)

Per chiudere gli ultimi tre colli di bottiglia segnalati da Alessio (cache `kestra-shell-v71`):

1. **Video aperto SEMPRE nel player locale di Kestra (`server/src/brain.js`, `phone.js`):** le richieste di video/YouTube (quando non rivolte al PC o esplicitamente all'app esterna) vengono ora intercettate **prima** di `flows.gatekeepChat` e **prima** di qualsiasi modello LLM (0 crediti): cercano il `videoId` via HTTP e aprono la finestra `🎬 Player Video Kestra` con `device: []`, rimuovendo inoltre `youtube` dai target automatici di navigazione schermo in `phone.js`.
2. **Ponte Dual-Brain Claude + Antigravity e stato crediti (`server/src/jarvis_core.js`, `api.js`, `web/app.js`):** nella finestra **📈 Analisi 360°** è ora visibile la barra **⚡ Modelli gratis & crediti residui** (`creditsSummary`) con entrambi i pulsanti **🧠 Manda a Claude** e **🚀 Manda ad Antigravity** (`POST /api/antigravity/send` verso il PC). Anche le risposte di Antigravity (`[ANTIGRAVITY] ...` o `POST /api/ai/ingest`) vengono trasformate in grafica + checklist + lettura vocale diretta a **0 crediti LLM**.
3. **Navigazione telefono più affidabile (`server/src/phone.js`):** `phone.step` ora usa `tier: 'smart'` (300 token), abbassa `MAX_STEPS` a `14`, esclude le ricerche Google/internet dai target telefono e **convalida ogni `move.n` contro `screen.items`**: se il modello inventa un nodo inesistente, `type`/`paste` si aggancia automaticamente al `campo` reale sullo schermo, mentre un `tap` inventato si ferma subito con `ask` invece di toccare a caso.






## Kestra sotto-sistema, fase 1: il PC come il telefono + correzioni dalle chat reali del 23/11 (23/11/2026)

Dal backup del 23/11 (84 scambi del 22-23/11) e dalla sessione Antigravity dello stesso giorno sono emersi questi problemi, corretti senza nuovo APK (cache `kestra-shell-v73`):

1. **Video ancora aperti nell'app YouTube.** Il filtro del player interno voleva sempre un verbo: "video di thunderbolts", "un video di dubstep", "doomsday" andavano al modello, che apriva YouTube sul telefono. Ora basta la parola video/trailer in una frase corta, e c'è una rete di sicurezza dopo il modello: se prova `open_app`/`phone_task`/`open_url` su YouTube, il video si apre nel player di Kestra (tranne "nell'app YouTube", "fuori da Kestra" o richieste al PC). Dall'Europa la ricerca su YouTube finiva sulla pagina dei cookie: ora manda i cookie di scelta fatta (`SOCS`). Senza risultati niente player finto ("listType=search" non esiste più): Kestra lo dice.
2. **Totali calorici inventati** ("cena a 2202 kcal", un minuto dopo "1452"). Dopo ogni azione sul diario le frasi coi totali del giorno vengono tolte dalla risposta e sostituite da quelle calcolate (`realTotalsReply` + `N.todaySummary`).
3. **Risposte lette come dizionari Python** (`{'reply': ..., True}`, tipiche di gpt-oss): `parseReply` le converte in JSON (`pyToJson`), così frase e azioni funzionano.
4. **"Mi scusi signore, non sono riuscito a salvarlo"** anche quando non c'era niente da salvare: ora "Non sono riuscita a farlo davvero, Capo: non ho salvato né eseguito niente".
5. **Telefono che "si blocca a metà".** Se dopo `open_app` lo schermo era ancora Kestra o il launcher (app lenta ad aprirsi o bloccata da Android), il server rispondeva `done` muto: sembrava un blocco. Ora aspetta una volta e poi dice che l'app non si è aperta. Due "back" di fila non fermano più il compito; tolti `pixel` e `permissioncontroller` dalla lista delle schermate "Capo ha chiuso l'app".
6. **Token del PC in chiaro nel repository:** `desktop/config.json` ora ha il token vuoto (il PC usa `config.local.json`). Il token resta nella storia di git: va cambiato (Cloudflare › Worker › Secrets › `JARVIS_TOKEN`, poi nuovo token nel telefono e nel PC).

### Il PC passo passo (agente del PC)

Primo pezzo del "sotto-sistema operativo": Kestra usa Windows come usa Android, con lo stesso schema.

- **Server (`server/src/pc_agent.js`, `POST /api/pc/step`):** riceve la finestra in primo piano (elementi numerati con tipo e testo, campi password segnati) e l'elenco delle finestre aperte; risponde con UNA mossa: `click`, `double_click`, `right_click`, `type`, `key`, `scroll`, `focus`, `open_app`, `open_url`, `wait`, `done`, `ask`. Il server controlla da solo: elemento inesistente → ask; campo password → ask; tasti solo da una lista (niente Alt+F4, Win+R, Ctrl+Alt+Canc); due errori o due mosse uguali → ask; massimo 20 passi; una seconda `open_app` dello stesso programma diventa `focus`. Modello veloce per le mosse semplici, quello che ragiona al primo passo e dopo un errore.
- **Conferma:** prima di inviare, pubblicare, pagare o cancellare chiede. Se il Capo risponde "sì/procedi" (entro 15 minuti) il compito riparte con `args: confirmed`; "no/lascia stare" lo chiude (`devices.pendingPcQuestion`/`answerPcQuestion`).
- **Come parte:** `pc_action {kind: "task", target: obiettivo}` dal modello, oppure frasi come "sul PC scrivi in Word…", "sul PC manda una mail…", "sul PC leggimi lo schermo" (prima finivano in `type_text`, che batteva la frase così com'era).
- **PC (`desktop/kestra_pc_agent.py`):** legge la finestra con UI Automation di Windows (pacchetto `uiautomation`, installato da `Installa_Agente_PC.bat`), esegue la mossa (Invoke o clic, `SetValue` o incolla, tasti con `keybd_event`, rotella) e riporta l'esito vero a `/api/devices/result` (`say`, `end`: fatto, domanda, errore).
- **Limiti noti:** mai provato su un PC vero; le pagine web molto grandi in Chrome possono dare alberi lenti (taglio a 150 elementi, 2500 nodi, 4 secondi). La visione (screenshot + modello vision) è la fase successiva, per le finestre che UI Automation non legge (giochi, video, app disegnate a mano).

### HUD sempre sopra lo schermo del PC (23/11/2026)

Alessio vuole Kestra come una "periferica semi-autonoma": mentre lavora al PC, l'HUD è sempre sullo schermo; "cercami questo" apre una finestrella con informazioni, immagini, dati e grafici; "metti musica" la fa partire in sottofondo.

- **Finestra (`desktop/kestra_hud.py`, pywebview):** trasparente, senza bordi, sempre sopra, sul lato destro. A riposo è solo il logo (74x74 px), così il resto dello schermo resta cliccabile; la pagina chiede al programma di ridimensionare la finestra sul contenuto. Il demone di Kestra Desktop la tiene accesa (config `hud`, acceso di base se c'è pywebview; `Installa_HUD.bat`). Clic sul logo o Ctrl+Spazio (pacchetto `keyboard`, facoltativo) per scriverle.
- **Pagina (`web/hud.html`, `hud.js`, `hud.css`):** si aggiorna col sito. Il token passa nel frammento `#t=` come nella finestra sopra le app di Android. Finestrelle: testo, grafico (`visual.js`), fonti cliccabili, al massimo 3, spariscono da sole (si fermano col mouse sopra, Esc le chiude). Video in una finestrella; musica nel mini-lettore (sottile, il video resta vivo così l'audio continua; ⏸, ▣ per vederlo, ✕).
- **Server (`server/src/hud.js`, `GET /api/hud/feed`):** eventi solo in memoria (niente scritture: l'HUD chiede ogni 1,5 s). Le richieste fatte dal programma del PC (`clientId` che inizia con `desktop`, `deviceKind: 'pc'`) diventano finestrelle; per le richieste dal PC il modello riceve `PC_HUD_RULE` (risposte brevi, sempre un `show` con i dati veri). Le fonti della ricerca su internet tornano nella risposta (`sources`).
- **Musica:** "metti musica…" dal PC (o "sul PC" da un altro dispositivo con l'HUD acceso) parte nel lettore dell'HUD, zero crediti, mai sul telefono e mai una finestra di Chrome sopra il lavoro. Con l'HUD spento resta il vecchio comportamento (`play_youtube` in Chrome).
- **Mai provato su Windows vero.** Punti da controllare: trasparenza di pywebview con WebView2, autoplay (`--autoplay-policy=no-user-gesture-required`), posizione con più monitor.

- 2026-11-23 (Alessio): le schede dell'HUD sul PC sono in trasparenza (vetro scuro al 42%, testo con ombra); col mouse sopra diventano più scure per leggere meglio. Vale anche per grafici e mini-lettore.
- 2026-11-23 (Alessio, "un po' più cyberpunk"): HUD con angoli tagliati (neon verde in alto a destra, viola in basso a sinistra), barra neon a sinistra, scanline, riflesso che passa all'arrivo, titoli in font tecnico con leggero glitch, anello tratteggiato che gira attorno al logo. Sempre solo nero, verde e viola.
- 2026-11-23 (Alessio): il logo dell'HUD sul PC è lo stesso del telefono (overlay.html con `#hud=1`: simbolo di Kestra e anelli che girano a scatti, sulla rete vera), non più l'immagine fissa. Finestra a riposo 92x92 px.

## 2026-11-23 · Più PC con Kestra

- **Ogni PC è un dispositivo a sé** (id `desktop-<nome di Windows>`, nome da `pc_name` in config o "PC <nome>", forma `portatile`/`fisso` dalla batteria). Prima tutti i PC finivano in un solo record e i comandi andavano al primo che si collegava. Il vecchio record senza nome (`desktop`, `desktop-main`) viene assorbito.
- **Quale PC (`devices.pickDesktop`):** quello nominato nella richiesta ("sul portatile", "sul fisso", nome), poi quello da cui arriva la richiesta (`deviceId` nella chat del PC), poi quello acceso con l'ultimo input (`metrics.idle` → `lastInputAt`). Con un solo PC resta `desktop` come prima. Il modello può indicare `device` in `pc_action`; il prompt glielo dice solo se ci sono più PC.
- **HUD:** ogni HUD legge il suo canale (`/hud#…&d=<id>`); `hud.pcFeed` sceglie dove mandare finestrelle e musica, con ripiego sul canale comune `pc` dei vecchi HUD.

## 2026-11-23 · Tutta la grafica in stile cyberpunk

Alessio: "ridisegna tutta la grafica di Kestra in stile cyberpunk". Si parte dall'HUD del PC, che gli piaceva già.

- **Web app (`web/style.css`, blocco finale "STILE CYBERPUNK"):** sfondo nero con griglia verde appena visibile e due bagliori fissi (viola in alto, verde in basso), scanline leggere su tutto lo schermo. Schede, finestre dell'HUD, riquadri e messaggi con angoli tagliati, barra neon verde a sinistra, filo verde in alto a destra e viola in basso a sinistra. Titoli e numeri in font tecnico (Cascadia Code/JetBrains Mono/Consolas), maiuscoli, con alone sfasato verde/viola; il nome in testata ha un piccolo glitch ogni 6 s. Pulsanti tagliati (principale viola pieno), sotto-schede a parallelogramma (attiva verde neon), barra delle calorie a segmenti, barra in basso con tacca neon sulla scheda attiva, pulsante invio verde neon.
- **Solo nero, verde e viola:** lo sfondo perde il petrolio e il cuoio delle macchie del 19/11; errori in magenta (`#ff4fd8`), avvisi in lilla. Le grafiche (`visual.js`) usano solo tonalità di verde e viola.
- **Sfera:** struttura, colori dei nodi (`KESTRA_PALETTE`) e umore invariati; solo le etichette sono in font tecnico. L'umore continua a colorare solo rete e raggi, mai lo sfondo.
- **Finestra sopra le app (`overlay.html`):** fumetto tagliato con filo neon e testo tecnico preceduto da `>`; a riposo resta il cerchio col logo. Nell'HUD del PC resta trasparente.
- **Kestra Desktop (`desktop/jarvis_desktop.py`):** testata "KESTRA // DESKTOP" con ombra viola sfasata, riquadri con barra neon e titoli tecnici, pulsanti viola/verde piatti, logo animato invariato dentro una cornice ad angoli tagliati con scanline. Font Cascadia Code se installato, altrimenti Consolas. Va riscaricato sul PC come le altre modifiche a `desktop/`.
- Anteprime in `/mnt/project-files/jarvis/anteprime-cyberpunk/` (cartella del progetto Claude).

## Fix HUD del PC (addio riquadro bianco), voce neurale naturale su PC, frasi di risposta al nome e voce automatica nella Web App (23/11/2026)

1. **Addio riquadro bianco dell'HUD su Windows (`desktop/kestra_hud.py`, `web/hud.css`):** in `pywebview` 6.x su Windows WebView2/WinForms:
   - l'attributo pubblico `api.win` causava errori COM su thread secondario (rinominato `api._win`);
   - `transparent=True` su WinForms non imposta `Form.TransparencyKey`, quindi lasciava un rettangolo bianco/grigio; risolto con colore chiave `#010203` (`TransparencyKey = Color.FromArgb(1, 2, 3)`) per trasparenza reale al 100%;
   - il valore predefinito `min_size=(200, 100)` di `webview.create_window` costringeva il logo chiuso (`96x96`) a essere largo almeno 200 px (causando una banda vuota a sinistra e spingendo la destra fuori schermo); impostato `min_size=(60, 60)` e coordinate logiche ancorate in basso a destra sopra la barra delle applicazioni (`_work_area()` / `_dpi_scale()`).
2. **Riavvio automatico di demone e HUD dopo aggiornamenti (`desktop/jarvis_desktop.py`, `Avvia_Jarvis_PC.bat`, `Installa_HUD.bat`):** `Avvia_Jarvis_PC.bat` aggiorna via `git pull --ff-only`; `Installa_HUD.bat` riavvia subito `Avvia_Jarvis_PC.bat`; `restart_old_daemon(force=True)` termina sia il demone (porta 47621) sia il vecchio HUD (porta 47833), e in background il demone si auto-riavvia appena cambiano i file su disco (`kestra_hud.py` incluso).
3. **Voce neurale naturale italiana su PC (`desktop/jarvis_desktop.py`, `Installa_HUD.bat`, `Installa_Ascolto.bat`):** `speak_tts` usa ora **Microsoft Edge Neural TTS (`edge-tts`, voce `it-IT-ElsaNeural`)** con cache MP3 locale per le risposte istantanee e riproduzione silenziosa via WPF `MediaPlayer` (ripiego automatico a SAPI femminile italiano se offline).
4. **Frasi standard quando chiami "Kestra" dal PC (`desktop/kestra_ascolto.py`, `test_ascolto.py`):** chiamare solo `"Kestra"` non emette più un semplice bip ma risponde a voce con le frasi standard (`"Dimmi, Capo."`, `"Eccomi, Capo."`, `"Ti ascolto, Capo."`, `"Sì, Capo?"`) prima di restare in ascolto.
5. **Voce automatica nella Web App su portatile e PC (`web/app.js`, `web/sw.js` `v84`):** aggiunta la lettura automatica `speakBilingual(out.reply)` anche quando `!native` (con interruttore rapido `🔊 Voce` / `🔇 Muto` nel dock dell'HUD, salvato in `localStorage`).

## Fusione estetica FUI / HUD tecnica e trasparenza reale su Windows 11 (23/11/2026)

1. **Geometria FUI fusa con lo stile Cyberpunk e la Sfera 3D di Kestra (`web/orb.js`, `web/style.css`, `web/app.js`, `web/sw.js` `v87`):**
   - Intorno alla sfera 3D di Kestra (mantenuta intatta con `KESTRA_PALETTE`, piste PCB 3D e onde dell'umore sui raggi) compare una cornice goniometrica FUI calibrata (`0.6px–1.1px`) con tacche graduate ogni `15°`, etichette cardinali (`000°`, `090°`, `180°`, `270°`), archi in contro-rotazione, mirini ottici (`+`) e telemetria azimutale (`AZM` e conteggio nodi).
   - Sullo sfondo e sulle finestre `.hud-win`: micro-perforazioni sub-pixel (`0.65px`), vetro scuro stratificato con *backdrop blur* che si intensifica al passaggio del mouse e *hairline brackets* `[ ]` sui blocchi metrici cartesiani.
   - Nuova pillola e finestra interattiva **🕸️ Topologia & Rami Sfera (`hud-topo`)** nel dock HUD: mostra l'ispettore live del ramo selezionato (guscio, nodi, tipo di pista), la gerarchia dei rami attivi/autonomi (`AUTO`) rispetto ai processi in background (`SYNC.D1`, `HEARTBEAT`) e consente di fare zoom immediato sulla sfera 3D con un clic.
2. **HUD a schermo su PC e Overlay in trasparenza reale al 100%, senza cornice grigia né tagli (`desktop/kestra_hud.py`, `web/hud.css`, `web/hud.js`, `web/overlay.html`, `web/overlay.js`):**
   - Con il solo `transparent=False` WebView2 disegnava una superficie DirectComposition opaca (`#010203`) non forata da `Form.TransparencyKey`, mentre Windows 11 aggiungeva automaticamente un bordo grigio arrotondato DWM (`DWMWCP_ROUND`) e il doppio fattore DPI spingeva il cerchio a tagliarsi sul lato destro.
   - Ora `kestra_hud.py` attiva `transparent=True` (`WebView2.DefaultBackgroundColor = Color.Transparent`) abbinato a `Form.BackColor = Form.TransparencyKey = Color.FromArgb(1, 2, 3)`, rimuove bordo e angoli arrotondati DWM di Windows 11 tramite `DwmSetWindowAttribute` (`DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_DONOTROUND`, `DWMWA_BORDER_COLOR = DWMWA_COLOR_NONE`) e posiziona la finestra in pixel fisici esatti (`SetBounds` su `WorkingArea` usando il `devicePixelRatio` reale inviato da `hud.js`).
   - Schede `.card`, mini-player `#player`, barra `#ask` e fumetto `overlay.html` adottano vetro FUI trasparente (`rgba(4, 10, 7, 0.36)` → `0.80` in hover) con micro-griglia, tag telemetrico e righello *hairline* del tempo residuo (`fui-ttl`) che va in pausa col mouse sopra.
   - **Trascinamento libero su tutto lo schermo (`start_drag` + `hud_pos`):** trascinando il nucleo `#orb`, la testata `.head` di una scheda o il mini-player `.pbar`, l'HUD si muove in tempo reale via Win32 `SetWindowPos` (distinguendo il trascinamento dal clic rapido per aprire `#ask`), salva la posizione in `desktop/config.local.json` (`hud_pos`, anche su più monitor) e inverte automaticamente il lato di apertura (`body.left-side`) se posizionato nella metà sinistra dello schermo.


### HUD del PC: logo nativo, finestrelle in una finestra scura (23/11/2026, sera)

Alessio dopo la PR #74: "si vede così e non si muove". Sul suo PC il logo stava in un quadrato grigio (#202020) e restava fermo. Sei tentativi di fila (TransparencyKey, DefaultBackgroundColor, DWM) non sono bastati: WebView2 dentro pywebview su Windows non è trasparente, e in una finestra "layered" con colore chiave smette pure di ridisegnarsi (fotogramma congelato).

- **Logo (`desktop/kestra_hud.py`, classe `Orb`):** finestrella Tk nativa con `-transparentcolor` (trasparenza vera di Windows, funziona da sempre con Tk), sempre sopra, disegna lo stesso simbolo di Kestra con le celle curve che girano a scatti (più veloci e verdi quando pensa/parla). Si trascina col mouse; la posizione resta in `config.local.json` (`hud_pos`). Clic: barra per scrivere. Tasto destro: apre o chiude le finestrelle. Gira in un thread suo perché pywebview tiene il thread principale. `python kestra_hud.py --orb` prova solo il logo.
- **Finestrelle:** la pagina `/hud` con `&embed=1` in una finestra pywebview scura e opaca (nero di Kestra con griglia leggera), accanto al logo verso il centro dello schermo, allineata in basso al logo. Compare solo quando c'è qualcosa (la pagina chiede 0x0 quando è vuota) e segue il logo quando lo sposti.
- **Regola:** niente più tentativi di trasparenza con WebView2 su Windows; quello che deve essere trasparente si disegna in nativo.

### Ascolto dal PC: la domanda dopo "Eccomi, Capo" e il logo che mostra cosa fa (23/11/2026, notte)

Alessio: dopo "Eccomi, Capo" spesso Kestra non rispondeva alla domanda, e non si capiva se stava ascoltando.
- **Causa:** la finestra per fare la domanda senza ripetere il nome (8 s) si controllava quando finiva la trascrizione. Con Whisper sul processore una domanda iniziata in tempo arrivava spesso dopo la scadenza e veniva scartata in silenzio.
- **Ora (`desktop/kestra_ascolto.py`):** conta l'inizio della frase, la finestra è di 10 s, e nel registro di Kestra Desktop compaiono "ti sento per 10 secondi", "non ho capito la frase, ripeti pure" e "nessuna risposta dal server".
- **Logo dell'HUD:** l'ascolto scrive lo stato in `desktop/hud_state.json` (`jarvis_desktop.hud_state`), il logo nativo lo legge 6 volte al secondo. A riposo: anelli lenti, cerchio viola. Ti ascolta: cerchio verde che pulsa e onde verdi che si allargano. Sta pensando: anelli veloci e arco viola che gira. Sta parlando: barre del suono verdi e lilla attorno al simbolo.

## Kestra finisce quello che annuncia: ragionamento a più passi (23/11/2026, notte)

Alessio: "quando Kestra dice ti preparo la ricerca, finisce la frase e poi non fa la ricerca", "risponde con un'azione da fare e poi non continua con le informazioni o le proposte".

- **Cause trovate.** Dopo una `web_search` il secondo giro ricostruiva lo stesso prompt senza dire al modello di finire: spesso rispondeva di nuovo "ti cerco..." con un'altra ricerca, che veniva buttata via. Un annuncio senza azione ("ti preparo la ricerca") non faceva partire nessun giro. Le azioni del primo giro (es. un pasto chiesto insieme a una ricerca) si perdevano quando il secondo giro le sostituiva.
- **Ciclo a più passi** (`server/src/passi.js`, usato in `brain.js`): fino a 3 passi. A ogni passo si eseguono le azioni informative (`web_search`, `read_url`, `recall`, massimo 2 nuove, mai la stessa due volte), poi il modello rivede la sua frase di prima con l'ordine "ORA COMPLETA LA RISPOSTA... niente ti preparo/cerco/un attimo". Un annuncio senza azione conta come passo: se parla di cercare fuori (internet, notizie, prezzi) la ricerca la fa il server sulla domanda del Capo.
- **Le azioni non si perdono:** quelle dei giri prima restano, e se l'ultimo giro rimette lo stesso tipo (es. il pasto corretto con i dati trovati) vale l'ultimo, senza doppioni (`mergeActions`).
- **Onestà:** se dopo tutti i passi resta solo un annuncio, Kestra dice che non è riuscita a completare invece di lasciare il Capo in attesa.
- **Non toccati:** le promesse su telefono/PC e i lavori "in background" hanno già le loro reti di sicurezza (azione aggiunta o compito vero), quindi lì l'annuncio non fa partire passi in più. Una risposta normale costa sempre una sola chiamata.

### Navigazione sul PC più affidabile

- **La pagina web non resta più fuori:** prima l'elenco degli elementi (150) e il tempo (4 s) si riempivano con pulsanti, schede e segnalibri del browser. Ora si leggono al massimo 40 comandi del programma e poi il contenuto dei documenti (pagina web, testo di Word), con 6 s di tempo.
- **Mai la finestra di Kestra:** se in primo piano c'è Kestra Desktop o l'HUD, l'agente passa alla prima finestra vera e la attiva.
- **Occhi quando l'elenco non basta:** con meno di 8 elementi utili, dopo un errore o se il modello chiede `look`, il PC manda anche lo screenshot (Pillow, altrimenti PowerShell, con DPI corretto). Il server usa un modello che vede e permette `click_xy {x, y}` in millesimi dello screenshot, solo se lo screenshot c'è davvero.
- **Dentro la pagina lo fa l'agente:** "clicca sul primo video", "apri il secondo risultato", "vai sul link..." sul PC diventano un compito passo passo (prima: Ctrl+F e Invio alla cieca, oppure "apri l'app il secondo risultato"). Solo se il PC non ha l'agente resta la vecchia ricerca nella pagina. Il PC dice al server se ha l'agente (`agent` nel battito); su Windows l'agente installa da solo uiautomation/psutil/pillow al primo compito.
- **L'esito arriva in chat:** quando un compito sul PC finisce (fatto o domanda), quello che ha trovato o chiede viene scritto in chat e mostrato nell'HUD, non solo detto a voce.
- **Regole nuove per il modello del PC:** ricerche dirette con l'indirizzo (YouTube, Google, Amazon), "il primo risultato" è il primo link di contenuto, in `done` va quello che ha trovato e non "fatto".
- Test: `server/test/passi.test.js`, `server/test/pc_naviga.test.js`, `desktop/test_pc_agent.py` (finto albero UI Automation). Mai provato su un Windows vero: dopo `git pull` va riavviato Kestra Desktop.

### Ricerca video dentro Kestra (23/11/2026, notte)

- Alessio: "quando chiedo dei video devo avere la ricerca qui, non su YouTube o altri siti". Con "DOOM" il player diceva "Nessun video trovato": la pagina dei risultati di YouTube non rispondeva più al server.
- `web.searchYoutubeVideos` prova quattro strade di fila: l'API interna di YouTube (`youtubei/v1/search`, solo video), la pagina dei risultati, DuckDuckGo (`site:youtube.com`), Google tramite Gemini. Gli id trovati via Gemini vengono controllati con oEmbed, così non ci sono mai id inventati.
- Il player dentro Kestra mostra fino a 8 risultati (miniatura, titolo, canale) e si sceglie lì. Il pulsante "Apri in YouTube" è stato tolto.

### Film e serie sul PC: "apri prime video su helluva boss" (24/11/2026)

- Chat reali: "apri prime video su helluva boss" e "apri prime video e vai su helluvaBoss" aprivano solo la home di Prime Video; il microfono capisce "l'uva boss".
- `jarvisCore.parseStreamingAsk` legge servizio e titolo in qualunque ordine (Prime Video, Netflix, Disney+, Crunchyroll). `fixSpokenTitle` corregge le storpiature note: "l'uva boss" diventa Helluva Boss, "as bin hotel" diventa Hazbin Hotel. Per un titolo nuovo, aggiungilo a `SPOKEN_TITLES`.
- **Con l'agente del PC:** un compito passo passo apre la ricerca della piattaforma, trova il titolo e apre la pagina della serie. Il goal dice al modello che il titolo può essere storpiato.
- **Senza agente:** si apre la pagina di ricerca con il titolo corretto.
- Detto dal microfono del PC senza dire "sul pc", va comunque a quel PC.

### I video partono sempre dentro Kestra (24/11/2026)

- Alessio: "ogni volta che chiedo di far partire un video deve essere dentro Kestra; togli gli automatismi che aprono direttamente le pagine web".
- **Sul PC:** `devices.enqueueCommand` non mette più in coda comandi che aprirebbero YouTube nel browser (`play_youtube`, `open_url` o `search_web` verso YouTube). Diventano un evento video nell'HUD di Kestra (`devices.videoToPc`). L'HUD è quello acceso o, se è spento, quello del PC scelto, che lo mostra appena si accende. Vale anche quando è il modello a chiederlo.
- **Automatismi:** quelli imparati che aprivano YouTube (`service` youtube, passi `play_youtube` o link YouTube) non si eseguono più (`flows.isSaneSkill`).
- **Telefono e web app:** il player di Kestra c'era già. Prime Video e Netflix restano siti esterni: i loro video non si possono incorporare.

## Il video si apre da solo + video collegati a notizie e studio (24/11/2026)
Alessio: "quando chiedo di aprire un video me lo apri direttamente ... mi si apre proprio la finestra, non è che devo andarla io a cercare", e per notizie o studio "quando vede che ci sono video allegati deve prendermi pure lui quelle automaticamente".
- **Player che si apre da solo**: la web app apre il player quando nello stato arriva un `latestVideo` nuovo (`openNewVideo` in `web/app.js`), non solo per le domande scritte. Al primo avvio si apre solo se il video ha meno di 60 secondi.
- **Dal telefono a voce**: la risposta con `video` diventa l'azione `kestra_video` (`net/Cloud.kt`); il servizio porta davanti l'app (`MainActivity`, `REORDER_TO_FRONT`), la pagina si ricarica dopo lo scambio e il player parte (WebView con `mediaPlaybackRequiresUserGesture = false`). Il microfono non resta aperto sopra il video. La musica (`background`) resta esclusa. APK 2.52 (vc 54).
- **Video collegati** (`server/src/brain.js`): per notizie, studio, spiegazioni e tutorial (`RELATED_VIDEO_RE`) Kestra prende prima i video allegati alle fonti (link YouTube delle fonti di Google, risolti dai reindirizzamenti, e video dentro le pagine lette: `web.videoIdsIn`), altrimenti cerca su YouTube il tema (`relatedVideoQuery`). Il video va nel player di Kestra con l'elenco degli altri. Mai pagine web esterne.
- Escluso quando la richiesta è un'azione sul dispositivo, una lezione d'inglese o una foto. Le domande normali non fanno ricerche video (niente latenza in più).
- **"Kestra apri YouTube" = player di Kestra** (24/11, stessa giornata): non apre più l'app YouTube né la pagina youtube.com. Sul telefono si apre il player vuoto con la ricerca e Kestra chiede "cosa vuoi vedere?": la frase dopo (corta, entro 3 minuti, kv `videoAsk`) parte nel player. Sul PC (`dispatchPcOpen`, `devices.videoQueryOf` per `open_app YouTube` / `open_url youtube.com`) si apre il player vuoto sull'HUD.
- **Più finestre video insieme**: nella web app ogni video chiesto apre una sua finestra (`store.videos`, fino a 4, la più vecchia si chiude; lo stesso video non si raddoppia; "＋" apre un altro player). I player stanno in uno strato fisso (`#video-layer`, `syncVideoFrames`) che li tiene sopra il loro riquadro: prima ogni ridisegno della pagina ricreava l'iframe e il video ripartiva da capo. Sull'HUD del PC fino a 4 player, ognuno con la sua ricerca; le risposte di testo non li scacciano più.
- **Prime Video, Netflix e gli altri servizi** (24/11): non possono entrare nel player di Kestra, perché bloccano l'incorporamento e chiedono il DRM del browser vero. Sul PC si aprono in una **finestra a sé** (Chrome, o Edge se Chrome manca, in modalità app: niente schede né barra degli indirizzi, col profilo Chrome salvato) e ogni richiesta apre una finestra nuova (`desktop/kestra_stream.py`, `open_stream_window`). Vale anche per l'agente del PC. Sul telefono resta l'app ufficiale del servizio, perché i loro siti da mobile rimandano all'app.
- **Video anche da altri siti gratuiti** (24/11): TikTok, Instagram (reel e post), Vimeo, Dailymotion, Facebook e Internet Archive si aprono nel player di Kestra con il loro **player ufficiale incorporabile** (`server/src/video_siti.js`: `embedOf`, `searchSiteVideo`, `searchVideo`). Funziona con un link incollato o con frasi come "video di X su TikTok" (ricerca con DuckDuckGo, Bing o Google `site:`; per Dailymotion la sua API pubblica). TikTok e Instagram si vedono in verticale. "Apri TikTok" detto da solo apre ancora l'app, perché il feed non si può incorporare. La ricerca nel player e l'HUD del PC passano da `searchVideo`. **I siti pirata (es. StreamingCommunity) non vengono integrati**: diffondono film e serie senza licenza.

## Sessione di lavoro: Kestra sempre in ascolto sul PC (24/11/2026)
Alessio: "voglio un pulsante a tastiera che attiva work session che tiene Kestra sempre in ricezione, così da avere un colloquio continuo".
- **Tasto globale `Ctrl+Alt+K`** (funziona con qualunque finestra davanti; si cambia con `session_hotkey` in `desktop/config.json`, es. `f9` o `pause`). Usa `RegisterHotKey` di Windows senza librerie in più (`kestra_ascolto.Hotkey`), nel processo dell'ascolto. Serve l'ascolto dal microfono acceso.
- Si accende anche a voce: "Kestra, sessione di lavoro" (o "modalità conversazione").
- In sessione ogni frase va a Kestra senza dire il nome. Le frasi passano dal filtro "è rivolta a Kestra?" (`followup`), così la TV e le altre persone vengono scartate. "Grazie" da solo non chiude né si manda.
- Si chiude col tasto, con "fine sessione" / "chiudi la sessione", o da sola dopo 20 minuti di silenzio. Kestra lo dice a voce sia quando si apre sia quando si chiude.

## Kestra assistente autonomo: riflessi, spesa, calendario, pensiero di fondo, prova completa (24/11/2026)
Alessio: "se parliamo che ho un impegno domani lui automaticamente mi segna sul calendario, mi crea le note; se parlo che mi manca qualcosa in frigo mi crea la lista della spesa e quando capisce che sono al supermercato me la tira fuori da solo… deve pensare continuamente, formularsi domande… prima deve girare un piccolo modello che non consuma token per il pensiero riflesso, dell'ambiente e del contesto; quando si parte a domande effettive o task partono i modelli a consumo token". Più: test veri su progetti complessi, lezioni B2, apprendimento, ricerca.
- **Riflessi a zero token** (`server/src/riflessi.js`): prima dei modelli, ogni frase (non le frasi inglesi di una lezione) viene letta da regole: impegni con giorno/ora → calendario + promemoria; "manca / è finito / devo comprare" → lista della spesa; "ho comprato" → tolto; "cosa devo comprare?" / "sono al Billa" → legge la lista; "prendi nota…" → nota (modulo `note`). Se la frase è solo questo risponde subito (`model: kestra-riflessi`). Se c'è altro ("sono stanco, comunque giovedì ho il colloquio…") risponde il modello con il blocco "RIFLESSI GIÀ FATTI" e i suoi `add_reminder` uguali non raddoppiano (`riflessi.sameAsEvent`). "Mi manca" vale solo per cose da spesa (lessico) o con frigo/dispensa nella frase: "mi manca mia madre" resta al modello.
  - `\b` di JavaScript non vede le lettere accentate: le regex dei riflessi passano da `U()` che usa un confine Unicode.
  - "alle 3" = 15:00, "alle 7" resta 07:00 (treno) tranne con cena/festa/concerto.
- **Calendario** (`calendario.js`, kv `calendario`, niente tabelle nuove per non rischiare migrazioni con le scritture finite): ogni impegno ha un promemoria vero un'ora prima (o alle 8 del giorno, 17:00 per "stasera"). Azioni del modello: `calendar_add`, `calendar_delete`. Card "Calendario" in Oggi › Attività. Nessun collegamento a Google/Outlook (PR #36 non è stata unita).
- **Lista della spesa** (`spesa.js`, kv `spesa`): azioni `shopping_add`, `shopping_done`, card in Attività. I **supermercati entro 3 km da casa** si cercano gratis su OpenStreetMap (Overpass, ogni 14 giorni, kv `negozi`) e vanno al telefono come luoghi in più (`state.shops`, chiavi `spesa-…`): **nessun APK nuovo**, il telefono già registra gli avvisi di prossimità per ogni luogo ricevuto. Passandoci vicino `/api/place-event` risponde con la lista (al massimo ogni 2 ore). Serve "casa" salvata nei Luoghi e la posizione "Consenti sempre".
- **Pensiero di fondo** (`pensiero.js`): nel battito (15 min) e 2 minuti dopo ogni scambio. Prima regole (domani hai X, esame tra 1-3 giorni → "preparamelo" avvia un compito vero, lezioni saltate da 2+ giorni, lista lunga il sabato mattina); poi un **modello piccolo di Workers AI** (`SMALL_MODELS`, nessuna chiave, nessun credito dei provider, ~5-10 neuroni a giro, max 48 al giorno) che rilegge gli scambi delle ultime 6 ore e segna impegni/spese/note sfuggiti e decide se dire una frase. Tutto passa dal motore di iniziativa (tetto, ore di silenzio). Diario dei pensieri in kv `pensieri`, visibile in Altro › Mente "Cosa sta pensando". I nomi dei modelli Workers AI non sono verificati: se non rispondono restano solo le regole.
- **Prova completa con i modelli veri** (`autotest.js`, Altro › Impostazioni › "Prova Kestra"): 8 prove (riflessi, impegni in un discorso, progetto complesso, lezione B2, apprendimento e memoria tra chat, ricerca web, onestà, pensiero). Gira nel Durable Object `autotest` con un database suo: `index.js` mette l'intestazione `x-kestra-do: autotest` (e la toglie da ogni altra richiesta), `api.js` serve `/api/autotest` solo con quella, e l'oggetto di prova non ha battito. Una prova per richiesta. Serve perché dal cloud di Claude il server vero non si raggiunge.

## Kestra intermediaria con Claude (24/11/2026, app 2.53)
Alessio: "io parlo con Kestra, ma dietro Kestra parla con Claude e mi risponde con lui".
- Nessuna regola rigida: il modello vede tutte le azioni e sceglie da solo (regola AUTONOMIA); i riflessi a regex restano solo come scorciatoia gratuita.
- Azione `claude {project, message, mode}` (server/src/claude_ponte.js): `lezione`, `chiedi`, `continua`, `leggi`. Il modello la usa da solo per studio, progetti Claude e lavori lunghi di testo; bloccata dentro le lezioni di inglese.
- Il telefono (device/ClaudeBridge.kt) aspetta finché Claude pensa: dice "Claude sta pensando", dopo 90 s "ci sta ancora lavorando, ti avviso", non chiude mai la chat mentre scrive. File e PDF preparati da Claude vengono annunciati e aperti (ClaudeChat.fileName).
- La risposta torna al server con POST /api/claude/reply: chat `claude:<progetto>`, kv `claudeProjects`, `claudeLast`, filo di continuità. Così Kestra sa cosa ha detto Claude.
- Limiti: serve l'app di Claude in primo piano con il telefono sbloccato (l'abbonamento Claude non ha API); non ancora provato sul telefono vero.

## Progetti sempre attivi dentro Kestra (24/11/2026)
Alessio: "Kestra deve comunicare coi progetti direttamente e funzionare sempre, non può dipendere da Claude aperto sul telefono" (un domani avrà un corpo, un robottino). Scelta: "Progetti dentro Kestra".
- I progetti vivono sul server. L'azione `progetto {project, mode, message}` (la vecchia `claude` vale uguale) apre il progetto (`lezione`/`continua`), facendolo nascere se manca, oppure avvia un compito con i modelli forti dentro il progetto (`chiedi`). Funziona dal telefono bloccato, dal PC e da qualunque dispositivo che parli con /api/chat.
- L'app di Claude è solo un aiuto in più: la si usa solo se il Capo nomina Claude. In quel caso c'è kv `claudePending`, e se entro 10 minuti non arriva /api/claude/reply, il battito avvia il compito nel progetto di Kestra (claude_ponte.checkPending).
- Le risposte di Claude per un progetto che esiste in Kestra finiscono nella chat di quel progetto.
- "Informati sul progetto X su Claude": il testo letto sullo schermo diventa il file "Visto su Claude.txt" del progetto di Kestra (claude_ponte.importSeen). Il progetto nasce se manca.
- La scheda "Claude" torna a chiamarsi "Progetti" e mostra i progetti di Kestra. La modalità Claude è in fondo, sotto "Anche su Claude (facoltativo)".
- Revisore delle lezioni (`server/src/revisore.js`). Alessio vuole una tutor che "capisca veramente quando sbaglio e non mi dica bravo". Durante una lezione d'inglese, in parallelo con la tutor, un secondo modello (smart, massimo 14 s) controlla solo la frase del Capo e restituisce gli errori in JSON. Gli errori che la tutor non ha corretto si aggiungono alla risposta, e il complimento iniziale si toglie. Gli errori vanno sempre nel registro dei progressi (`project_log` kind "errore"), anche se la tutor se ne dimentica. Se il revisore non risponde, la lezione prosegue normalmente.
- Monomythos: i compiti che parlano di Monomythos, Centro social, TikTok o Instagram, e quelli del progetto Monomitos, leggono i post veri di Centro social (`social.snapshot`, ramo hub-dati) prima di lavorare.
## 2026-11-24 · Grafica viva e organica

Alessio: "la grafica mi piace ma la vedo statica, la voglio più viva, organica, dinamica: deve sembrare che pensi davvero, che parli e si muova, mantenendo quello che c'è già". Nessun colore, forma o palette cambiati: si aggiunge solo movimento. Solo web e `desktop/`, niente APK.
- **Sfera (`web/orb.js`):** la rete respira tutta (non solo il nucleo) e ondeggia come una membrana (campo morbido che scorre nel tempo + leggera torsione); le piste seguono i loro nodi. Gli impulsi hanno una coda a cometa. Nei raggi scorre energia (verso fuori quando pensa/parla, verso il nucleo quando ascolta). Sinapsi: archi brevi tra nodi vicini con un lampo che corre, poche a riposo, fitte quando pensa. Ogni nodo pulsa col suo ritmo. Pulviscolo che fluttua attorno alla rete. Parla: voce finta con sillabe e pause (o il volume vero con `orb.setLevel(0..1)`, se un giorno l'app lo passa) che fa vibrare la rete e manda onde dal nucleo. Ascolta: onde che entrano verso il nucleo. Pensa: tre scintille in orbita attorno al nucleo. Le onde usano il colore dell'umore (come i raggi), mai lo sfondo. `prefers-reduced-motion` rallenta tutto.
- **Finestra sopra le app / nucleo HUD (`web/overlay.js`):** celle curve che respirano a onda dal centro verso fuori e si deformano appena (le caselle seguono), rotazione a scatti invariata con una piccola deriva, scintille con coda negli spazi tra gli anelli, onde voce/ascolto, orbite quando pensa, simbolo che si illumina con la voce.
- **Logo nativo del PC (`desktop/kestra_hud.py`, classe `Orb`):** stessi comportamenti in Tk (sfumature fatte mescolando verso il disco scuro, `_shade`). Va riscaricato sul PC come le altre modifiche a `desktop/`.
- **Tutta l'app (`web/style.css` blocco "GRAFICA VIVA", `web/app.js`)** — Alessio: "questa logica a tutta l'app". Lo stato di Kestra arriva al `body` (`data-k`). Effetti:
  - Fondo: le macchie viola e verdi si spostano piano.
  - Velo `#kx-aura` sopra tutto: quando ascolta i bordi verdi respirano; quando pensa un fascio scorre giù e i bordi diventano viola; quando parla una luce in basso vibra a sillabe.
  - Schede e finestre: la barra neon respira (viola quando pensa) e una scintilla corre sul bordo alto.
  - Cambiando scheda i riquadri entrano uno dopo l'altro.
  - Testata: il trattino scorre.
  - Pulsanti: il principale respira di luce e tutti cedono sotto il dito.
  - Barra in basso: una luce corre sulla linea neon.
  - Barre a segmenti: scorrono.
  - Campo di testo: respira mentre ascolta.

  `--kt` (impostato a ogni `render`) tiene le animazioni continue allo stesso punto del tempo, così il ridisegno non le fa scattare. `prefers-reduced-motion` spegne tutto.
- Prova Kestra con i modelli veri (24/11, 32 su 34). I 2 controlli falliti erano troppo severi: un esercizio proposto in italiano ("Ti propongo di tradurre…") e una domanda sul pasto senza punto interrogativo. Dalla prova sono emersi anche due problemi veri, ora corretti: il Markdown (`**`, `*`) veniva mostrato e letto così com'è (`tidyReply` ora lo toglie), e un modello aveva scritto le azioni dentro la reply (`[{"type":"phone_task"…}]`, che `parseReply` ora sposta tra le azioni).
- Ricordi appena detti (24/11, seconda prova): "il mio colore preferito è il verde smeraldo", e poco dopo, in un'altra chat, "non ho quell'informazione". Il modello salva il ricordo con parole sue, diverse da quelle della domanda. Ora `memory.recall` mette nel contesto gli ultimi ricordi delle ultime 3 ore, ma solo se il Capo chiede qualcosa di suo ("qual è il mio…", "ti ricordi…"): la memoria si usa comunque solo quando serve.

## 2026-11-24 · Progetto Hardware "Kestra Viva" (Kestra Bot + Kestra Pin)

Alessio vuole dare a Kestra due corpi fisici collegati allo stesso cervello, eliminando le sovrapposizioni tra microfono del telefono e del PC e rendendola più "viva" (curiosa, intraprendente e amica, mantenendo sempre lo scopo primario di assistente affidabile):

- **Kestra Bot (scrivania):** robottino autonomo su ruote (Raspberry Pi Zero 2 WH + Camera Module 3 con cavo 22→15 pin + ReSpeaker 2-Mics Pi HAT come microfono centrale + display IPS 1.54" ST7789 per la faccia espressiva + Waveshare UPS HAT C + motori N20/DRV8833 + 3 sensori IR TCRT5000 anti-caduta). Riutilizza dal kit esistente Servo SG90, Laser Ranging, Touch Module, Hall Switch e LED RGB. Fa anche da webcam per il PC e si appoggia al PC in LAN per Computer Vision locale a 0 crediti.
- **Kestra Pin (indossabile):** spilla/ciondolo magnetico elegante (Seeed Studio XIAO ESP32-S3 Sense + LiPo 3.7V 400–500 mAh + magneti al neodimio) con telecamera e microfono da portare sempre addosso fuori casa.
- **Software & Personalità (implementato):**
  - **Filtro anti-invasione Dieta/Palestra (`shouldLoadDiet` in `server/src/brain.js`):** impedisce che il contesto completo Dieta/Dispensa/Ricettario (~2.000+ token) resti acceso per trascinamento "sticky" quando il Capo cambia argomento (es. *"se io ti costruirò un corpo fisico"* non viene più interpretato come scheda da palestra). I follow-up brevi sulla dieta continuano a funzionare normalmente.
  - **Guardia anti-job sui frammenti vocali ambigui (`isAmbiguousFragment` in `server/src/brain.js`):** una frase monca di 1–2 parole senza verbo d'azione (es. `"fisico"`) non può più avviare `start_job` in background, e Kestra chiede chiarimenti in modo naturale.
  - **Kestra Viva & Traccia caratteriale D&D (`server/src/context.js`, `server/src/mood.js`, `server/src/pensiero.js`):** integrata la traccia psicologica del personaggio D&D originale (pragmatismo lucido, attenzione ai dettagli e verifica dei fatti, sangue freddo sotto pressione, ironia brillante, autonomia, onestà diretta, avversione alle promesse a vuoto) adattata in chiave più amichevole, solare e complice col Capo come punto fermo/alleato fidato; tolto il freno *"lascialo trasparire appena"* dallo stato d'animo ed eliminato lo stile burocratico nei pensieri di fondo.
  - **Arbiter microfoni multi-dispositivo (`server/src/devices.js`, `server/src/api.js`):** nuovi endpoint a 0 scritture DB (`POST /api/voice/claim`, `POST /api/voice/release`, `GET /api/voice/status`) con priorità `Pin (4) > Bot (3) > PC (2) > Telefono (1) > Web (0)` e supporto nativo dei nuovi dispositivi `bot` e `pin` in `devices.heartbeat`.
  - **Sblocco modello e tono vivo (`server/src/router.js`, `server/src/models.js`):** ridotto il bonus `preferKey` da `-2.5` a `-0.4` così la chat non resta intrappolata per sempre su `cerebras:gpt-oss-120b` (più rigido/robotico) dopo un singolo 429 di Gemini; portato `qwen-3.8-27b` (`prio: 15/17`) davanti a `gpt-oss-120b` (`prio: 21/23`) e alzata la `temperature` della chat dal vivo da `0.4` a `0.65` (tenendo `0.2` per i classificatori SI/NO).
  - **Trascrizione vocale HD gratuita (`server/src/transcribe.js`, `POST /api/transcribe`, `desktop/kestra_ascolto.py`):** aggiunto endpoint server a 0 scritture DB basato su **Groq `whisper-large-v3-turbo`** (accetta JSON base64, multipart e WAV grezzo per il futuro `XIAO ESP32-S3 Sense`). Il client PC usa ora `CloudTranscriber` per trascrivere l'italiano con precisione 10× superiore rispetto a `faster-whisper small` locale, ripiegando automaticamente sul modello locale se offline.
- **Hardware 2-in-1 ottimizzato (~55 €):** riutilizzando dal kit già posseduto da Alessio OLED, L9110S Motor Driver, 1× motore TT giallo, 1× IR Obstacle, SG90, Laser Ranging, MPU6050, Buzzer, Touch, Hall Switch, Vibration, PIR e LED RGB, bastano **Seeed XIAO ESP32-S3 Sense** (`SE-113991115`, testa/occhio staccabile magnetica 2-in-1) + **1× ESP32 DevKit** per il corpo + 1× `ADA3777` + 2× `ADA3757` + 1× `KY-033` + LiPo 500/1200 mAh + `TP4056` + magneti al neodimio.
- Documento completo con lista della spesa e roadmap: **[docs/KESTRA_VIVA_HARDWARE.md](KESTRA_VIVA_HARDWARE.md)**.


## 2026-11-24 · Scelta automatica del microfono (telefono ↔ PC)

Alessio: "la funzionalità di selezione microfono automatica non funziona". L'arbitro `/api/voice/*` (PR #88) c'era, ma nessun dispositivo lo chiamava, e con la regola "priorità più alta ruba il microfono" il telefono (che sente il nome subito) e il PC (Whisper, 1-3 s dopo) avrebbero risposto comunque tutti e due.
- Chi sente "Kestra" chiede il microfono (`POST /api/voice/claim`) prima di salutare. Se un altro dispositivo sta già rispondendo (ultimi 20 s, rinnovati a ogni frase a voce con `deviceId` in `/api/chat`), tace. A fine conversazione `POST /api/voice/release`.
- Il telefono cede al PC quando il Capo sta usando il PC: il demone del PC manda `listening: true` nel battito e tastiera/mouse sono stati usati negli ultimi 3 minuti (`devices.presentPc`). Altrimenti risponde chi sente per primo.
- Niente "furto" del microfono a conversazione iniziata: chi ha già iniziato non lo saprebbe e parlerebbero in due.
- Server lento o irraggiungibile (telefono: tetto ~1,5 s): si risponde comunque. Il tocco sul pulsante e la risposta a una domanda di Kestra non chiedono il microfono.
- Lato client: `Cloud.claimVoice/releaseVoice` + gate in `JarvisService.onWakeWordDetected` (APK nuovo), `Listener(claim, release)` in `desktop/kestra_ascolto.py` + `listening` nel battito di `jarvis_desktop.py`. L'orologio (modulo wear, PR #32) non è su main e non è collegato.

## 2026-11-24 · Barra viola che spostava la grafica (correzione di "Grafica viva")
Alessio (video dal PC): ogni tanto compariva in basso una barra viola e tutta la grafica si spostava a scatti. Era la barra di scorrimento orizzontale. La luce che corre sulla linea della barra in basso (`nav.tabs::after`) usciva a destra con `translateX` e allargava la pagina: misurata fino a ~2100px su 1600. Correzioni in `web/style.css`:
- le luci che corrono (barra in basso, bordo delle schede, trattino della testata) si muovono **dentro** il loro bordo, spostando lo sfondo (`background-position`) o `left`, mai con `transform` verso fuori;
- `html, body { overflow-x: hidden }` come rete di sicurezza;
- `main { scrollbar-gutter: stable }`: lo spazio della barra verticale è sempre riservato, così quando compare non sposta niente;
- l'entrata dei riquadri non si sposta più in verticale (solo dissolvenza e scala).
Regola: un'animazione decorativa non deve mai uscire dal box del suo elemento.
- Stesso giorno, Alessio: "sullo schermo l'HUD deve prendere tutto lo spazio laterale, niente bande laterali, e le finestre mobili si devono poter spostare liberamente su tutto lo schermo".
  - `#app.hud-mode` sul PC non ha più `max-width` (prima 1380px).
  - Una finestra trascinata diventa `position: fixed` con coordinate dello schermo (`store.hudPos[id] = { fixed, x, y, w, z }`). Prima era `translate` dentro la sua colonna, che la tagliava.
  - La barra della finestra resta sempre dentro lo schermo, anche dopo un ridimensionamento.
  - Una colonna che contiene solo finestre spostate diventa `display: contents`, così la sfera si allarga fino ai bordi.

## 2026-11-24 · Ascolto attivo garantito per almeno 1 minuto (PC, Android e server)
Alessio: "Kestra spegne l'ascolto troppe volte: a prescindere deve rimanere in ascolto quando la chiamo per almeno un minuto, poi si spegne da sola".
- **PC (`desktop/kestra_ascolto.py`, `test_ascolto.py`):** `FOLLOW_S` portato da `10 s` a `60 s`. Dopo ogni chiamata ("Kestra") e dopo ogni risposta (anche con `expectReply: false`), Kestra resta sempre in stato `LISTENING` per 60 secondi prima di tornare da sola in `WAITING` e liberare il microfono (`_check_follow_timeout`). Frasi ignorate (TV/rumore) o errori momentanei non spengono più l'ascolto prima della scadenza (e non allungano il timer all'infinito). Solo una chiusura esplicita ("grazie Kestra", "basta", "stop") chiude subito.
- **Android (`app/.../voice/JarvisService.kt`, app `2.55`, `versionCode 57`):** `CONVERSATION_TIMEOUT_MS` portato da `45 s` a `60 s`. Rimossa la chiusura istantanea al primo silenzio dopo la chiamata (`firstCommandPending`) e rimossa la chiusura dopo 2 frasi ignorate (`ignoredFollowups >= 2`). Il timer da 60 s parte alla fine del saluto/risposta e si rinnova solo su scambi reali (non su frasi ignorate dalla TV), spegnendosi da solo allo scadere del minuto. `isTalkingToOthers` non chiude più la conversazione né blocca il primo comando ("chiama mamma").
- **Server (`server/src/devices.js`, `server/test/kestra_viva.test.js`):** `VOICE_TTL_MS` alzato da `20 s` a `65 s` (tetto `90 s`) per coprire l'intero minuto di ascolto del dispositivo attivo senza cedere il microfono a metà finestra; il rilascio resta immediato su `POST /api/voice/release` a fine minuto o su chiusura esplicita.

## 2026-11-24 · Kestra OS: Kestra diventa il desktop di Windows
Alessio: "cambio di paradigma, Kestra deve diventare il sistema operativo, deve essere direttamente il desktop, deve raggruppare da sola le app in cartelle; se c'è una webcam deve vedermi, con le mani ingrandisco, rimpicciolisco e sposto finestre e video; deve riconoscere il volto".
- **Sopra Windows, non al posto suo.** Kernel, driver, programmi e file restano di Windows: scrivere un sistema operativo vero vorrebbe dire perdere driver, giochi e app. Kestra prende il posto del **desktop** (`desktop/kestra_os.py`): finestra pywebview a tutto schermo, sempre subito sopra il desktop di Explorer e sotto tutte le altre finestre (`kestra_finestre.keep_bottom` ogni 250 ms, senza rubare il fuoco), icone di Windows nascoste, fuori da barra e Alt+Tab. La barra delle applicazioni resta, a meno della "modalità totale" (`os_taskbar: false`).
- **Niente chiave `Winlogon\Shell`.** Sostituire explorer.exe è possibile, ma se Kestra si chiudesse male il PC resterebbe senza desktop né barra. Si avvia con la chiave `Run` (`Installa_Kestra_OS.bat`), uscita di sicurezza Ctrl+Alt+Fine, `Disinstalla_Kestra_OS.bat` rimette tutto. Icone e barra tornano sempre alla chiusura (`atexit`).
- **App in cartelle a zero token** (`kestra_app_catalogo.py`): elenco da `Get-StartApps` (programmi classici + app dello Store, si aprono con `shell:AppsFolder\<AppID>`), categoria da parole nel nome, poi AppID e cartella del menu Start (i giochi di Steam si riconoscono da `steam://rungameid`). Le parole corte valgono solo intere, le altre all'inizio di una parola ("posta" non prende "Impostazioni"). Disinstallatori e "Leggimi" esclusi. Alessio sposta un'app trascinandola su un'altra cartella: la scelta (`kestra_os_cartelle.json`) vince sempre. Icone vere estratte una volta dai collegamenti (PowerShell + System.Drawing) in `os_icone/`.
- **Mani** (`kestra_visione.py` + `kestra_gesti.py`): MediaPipe Hands, gratis e in locale (API Tasks: le versioni nuove non hanno più `mp.solutions`; modello `hand_landmarker.task` scaricato una volta). Gesti: indice = puntatore; pizzico e muovi = prendi e sposta la finestra sotto il puntatore; doppio pizzico = tutto schermo/normale; pizzico a due mani = zoom della finestra (sul desktop di Kestra: zoom della sfera); mano aperta ferma: niente (prima accendeva la sessione di lavoro, ma partiva a caso: Alessio 24/11/2026 "non deve più succedere"; la sessione si apre solo con Ctrl+Alt+K o dicendo "Kestra, sessione di lavoro" per intero); pugno = riduci; mano aperta che scorre = finestra successiva/precedente. Sul desktop di Kestra il pizzico è un clic. Isteresi sul pizzico (0,33 chiude, 0,5 apre) contro i tremolii; la parte centrale dell'inquadratura copre tutto lo schermo.
- **Volto** (OpenCV YuNet + SFace, ~40 MB di modelli da opencv_zoo): registrazione di 5 impronte dalle impostazioni, salvate solo sul PC (`kestra_os_volto.json`, in `.gitignore`). Somiglianza coseno ≥ 0,40 = il Capo. Prova con foto vere: stessa persona 0,91, un'altra 0,16. Di base i gesti valgono solo quando la webcam vede il Capo (dopo la registrazione); facoltativo: blocca il PC se c'è un volto sconosciuto e il Capo manca da più di un minuto.
- **La pagina** (`desktop/os/`, stessa estetica dell'app: carica `web/style.css` e usa le sue classi `.hud-win`, `.hud-pill`, `.composer`, `.brand-title`; `os.css` fa solo l'impaginazione): sfera di Kestra (stessa `web/orb.js`, grafo da `/api/graph`), cartelle a sinistra, finestre aperte e gesti a destra, barra "cerca un'app o chiedi a Kestra" (si scrive in qualsiasi punto). Il server locale `127.0.0.1:47840` passa `/api/*` al server col token: la pagina non vede il token. `?demo=1` = anteprima con dati finti (`os/demo.json`).
- Mai provato su Windows vero: va visto sul PC di Alessio (posizione sopra il desktop, gesti con la sua webcam e la sua luce).
- **Kestra vera dentro Kestra OS (stesso giorno).** Alessio: "Kestra deve essere integrata al 100% nel sistema operativo, deve ascoltare da lì tutto quanto, il grafo deve essere quello di Kestra, le stesse funzioni tutte quante".
  - Al centro del desktop non c'è più una sfera rifatta: c'è la **web app vera** (`#kapp`, iframe). La serve `kestra_os.AppHandler` su `127.0.0.1:47841`: i file arrivano dal server (sempre l'ultima versione pubblicata; senza rete, dalla cartella `web/` del PC). Le chiamate `/api` passano dal server locale, che aggiunge il token vero; nella pagina c'è solo il segnaposto `kestra-os`. Così grafo, chat, Oggi, Progetti, Altro, video, analisi e tutto il resto sono gli stessi, e ogni miglioria dell'app arriva anche sul desktop senza toccare Kestra OS.
  - **Ascolto sempre acceso** (`os_ascolto`, di base sì): Kestra OS mette `listen: true` in `config.local.json` e avvia il demone di Kestra Desktop se non gira. Chi ascolta è sempre `kestra_ascolto.py` (Whisper, "Kestra…"). `Installa_Kestra_OS.bat` installa anche faster-whisper, sounddevice ed edge-tts.
  - **La mano fa da mouse:** pizzica e lascia = clic vero (`kestra_finestre.click`), quindi funziona anche dentro l'app di Kestra. Due pizzichi = doppio clic (sulla barra del titolo: tutto schermo). Pizzica e muovi oltre 30 px = sposta la finestra.
  - La barra a sinistra cerca solo le app; per parlare con Kestra si usa la sua chat al centro o la voce.

- **Kestra OS rifinita (24/11/2026 sera).** Alessio: "funziona tutto ma è grezzo". Scelte: (1) mano dominante (calibrazione, destrorso/mancino) = cursore, clic, sposta, pugno; l'altra solo zoom a due mani e scorrimento; (2) puntatore sulla nocca dell'indice con filtro One Euro e cursore vero di Windows che segue la mano; si aggancia a icone e pulsanti (rettangoli mandati dalla pagina e dall'app al centro) e alla barra del titolo/ai tre pulsanti delle finestre; (3) app, cartelle e finestre a voce in locale (`kestra_os_comandi.py`, Kestra Desktop chiede a 127.0.0.1:47840/os/comando prima del server; frasi con parole in più restano al server); (4) "mi vedi?" = foto della webcam a Kestra solo perché lui lo chiede; (5) "calibra visione" = webcam con scheletro, area di lavoro con due angoli, pizzico, fluidità (config os_calib); (6) colonne laterali uguali e logo dell'HUD nascosto quando c'è Kestra OS (la sfera è già al centro). Poi (stessa sera) Alessio: "destra e sinistra invertite; pizzicando il cursore si sposta e il clic non sempre parte: disaccoppia". Quindi: etichette di MediaPipe scambiate (il fotogramma è specchiato prima); pizzico = SOLO clic, col puntatore fermo dalla chiusura delle dita a poco dopo l'apertura, clic dove si vede il puntatore; pugno (riconosciuto prima del pizzico: indice chiuso verso il palmo) e muovi = sposta la finestra, mano aperta = lasciala; il vecchio "pugno = riduci" è passato alla voce.
- **"Apri …" istantaneo e dispositivo in uso (24/11/2026 sera).** Alessio: "se dico apri … app lo deve fare all'istante, la navigazione deve essere rapida; deve sapere su quale dispositivo sto lavorando: se non specifico un altro dispositivo, tutte le azioni vanno fatte lì". Scelte: (1) sul PC l'ascolto prova prima i comandi del desktop (`Listener(local=…)`, `jarvis_desktop.local_command`): apri app installate, passa a / chiudi finestre, e con Kestra OS anche cartelle, "mi vedi?", calibrazione. Si fa subito, senza modello e senza aspettare il server; il microfono si prende sul server in sottofondo così il telefono tace. YouTube, musica, progetti, liste restano a Kestra (i video sempre nel player). (2) Server (`dispositivo.js`): la frase sa da dove arriva (PC o telefono). Dal PC "apri X" va al nucleo locale come "apri X sul pc" e le azioni pensate per il telefono (apri app, sito, compito) si fanno sul PC; dal telefono le azioni del modello per il PC tornano al telefono e "apri chrome" non va più al PC. Nominare l'altro dispositivo ("sul telefono", "sul pc", il nome del PC) cambia destinazione come prima.

- **Modalità debug sul PC (25/11/2026).** Alessio: "un'impostazione di debug: dico avvia debug, registra lo schermo e trascrive tutto, così ti mando e vedi i problemi effettivi". `desktop/kestra_debug.py`: a voce ("avvia/ferma debug", fatto subito sul PC), Ctrl+Alt+D (`debug_hotkey`) o **bottone dedicato** (aggiunto nella barra in alto + impostazioni di Kestra OS e nel pannello SISTEMA di Kestra Desktop, collegato via socket `127.0.0.1:47621` al demone `--bg` con stato e timer live, così cattura anche tutte le frasi del microfono). Una schermata JPEG al secondo + ogni frase sentita dal microfono (anche senza "Kestra") + le righe di jarvis_bg.log, kestra_os.log e hud.log scritte nel frattempo. Massimo 15 minuti. Zip + cartella con `guarda.html` in `desktop/debug/` (ignorata da git). Si accende solo se lo chiede lui e i file restano sul PC.

- **Comandi del PC senza "Kestra" (25/11/2026).** Alessio: "tutti i comandi di apertura file, calibra visione, navigazione devono essere diretti senza passare da Kestra, anche se non ascolta devono attivarsi subito; Kestra è solo per interrogarla". Ogni frase sentita dal microfono del PC, anche senza il nome, passa prima da `local_command(text, woke=False)`: apri app/cartelle, passa a / chiudi / riduci finestre, desktop, calibra visione, avvia/ferma debug partono subito; non apre una conversazione e non prende il microfono. Senza il nome restano esclusi "mi vedi?/come sto" (frasi da conversazione) e la parola "debug" da sola. Le domande vanno sempre a Kestra col nome.

- **Interrompere Kestra mentre parla, sul PC (25/11/2026).** Alessio: "posso interrompere Kestra mentre sta parlando: se dico Kestra fammi questo, subito deve aprire il mio comando anche se mi sta rispondendo". Mentre parla, il microfono non va nell'ascolto normale ma in un ascolto a parte (`Listener._barge_loop`, frasi di massimo 6 s). Se sente "Kestra …" e la frase non è la sua voce dalle casse (`is_echo`: almeno il 75% delle parole sta nella sua risposta), `stop_tts()` chiude subito il processo della voce e il nuovo comando parte. "Kestra basta/zitta/stop" la fa solo tacere e resta in ascolto. Serve il nome, così la sua voce non si interrompe da sola. Il telefono non è ancora fatto (serve un APK).

- **Debug del portatile MSI (25/11/2026), cosa è emerso e cosa si è sistemato.** Il microfono unisce quello che dici prima al comando ("Non lo apre. Apri antigraviti.") e scrive "Aprei" per "apri": i comandi senza nome ora si cercano anche nell'ultima frase del pezzo sentito (`kestra_os_comandi.clauses`), con i verbi storpiati. Una frase che spiega ("se dico apri Chrome,") non apre nulla. Selezione a voce: "seleziona quello / clicca qui" = clic dove è il cursore (la mano indica), "apri quello" = doppio clic. "Sono in chiamata / non rispondere più" chiude subito l'ascolto senza nome. Restano da fare (detti nel debug): niente pizzico per selezionare, la mano solo per prendere/trascinare e allargare/restringere, distinguere i gesti voluti dal gesticolare; "metti la musica" mette sempre la stessa canzone; Kestra risponde troppo a frasi non per lei.
- **"Sistema tutto" (25/11/2026), dopo il debug del portatile.** Mani: comandano solo se alzate e tenute ferme un attimo (0,45 s), così il gesticolare parlando non fa nulla; il pizzico non clicca più (si seleziona a voce), lo scorrimento a mano aperta è spento (finestre a voce); il pugno tenuto 0,35 s prende e trascina, due mani chiuse (pugni o pizzichi) allargano/restringono; chiudendo la mano il puntatore segue il polso + la distanza nocca-polso a mano aperta, così non scatta. In config `os_calib`: `clic_pizzico` e `scorrimento` per riaccenderli. Musica: "metti la musica" senza titolo gira fra 10 generi e salta i 15 brani passati da poco (kv recentMusic). Risposte: a conversazione aperta le frasi corte vanno da sole solo se sono sì/no/grazie o rispondono a una sua domanda, il resto lo decide il modello con "nel dubbio NO"; a voce risposte di una o due frasi (VOICE_SHORT_RULE).
- **Ascolto selettivo durante le call dal PC e filtro "parla con lei o con altri" (25/11/2026).** Alessio: "Kestra ascolta troppo anche quando sono in call dal PC: deve capire quando parlo con lei oppure no".
  - **Rilevamento automatico call su Windows (`desktop/kestra_ascolto.py`, `detect_pc_call`):** controlla (1) le app non-Python che stanno usando davvero il microfono nel registro Windows (`CapabilityAccessManager\ConsentStore\microphone`, filtrando i processi effettivamente in esecuzione tramite `CreateToolhelp32Snapshot` così le app crashate in passato non danno falsi positivi) e (2) i titoli delle finestre di chiamata attive (`Google Meet`, `Zoom Meeting`, `Teams` in riunione, `Videochiamata`, `Slack Huddle`, `Webex`, `Jitsi`), con cache di 2 s.
  - **Comportamento in call (`Listener`, `jarvis_desktop.py`):** appena parte una call si chiude subito l'eventuale finestra di ascolto aperto da 60 s; i comandi PC senza il nome (PR #102) si sospendono; la parola d'ordine diventa stretta (`strict_only=True`: solo `"Kestra"` esatto, mai `"questa"`/`"kesta"`); dopo una risposta in call torna subito silenziosa (`WAITING`) senza tenere aperto il minuto (finestra breve di 15 s solo dopo `"Kestra"` da solo o `expectReply: true`). Anche dire `"Kestra sono in call"` / `"silenzio"` chiude subito l'ascolto.
  - **Filtro contesto sul server (`server/src/brain.js`, `server/src/api.js`):** `/api/chat` accetta `inCall: true`. `followupVerdict` scarta subito a 0 token le frasi tipiche di call/riunioni/colleghi (`CALL_OR_OTHERS_RE`: *"non ti sento"*, *"condivido lo schermo"*, *"sei mutato"*, *"ciao ragazzi"*, ecc.), non usa mai le scorciatoie sulle frasi brevi quando `inCall: true` o con parole da call (`CALL_HINT_RE`), e il classificatore `isFollowupAddressed` riceve un prompt dedicato molto più severo (in call, su errore o dubbio, resta in silenzio). Test in `desktop/test_ascolto.py` (35/35) e `server/test/wake_tv.test.js`.
- **Secondo debug del portatile (25/11/2026): "quasi tutte le parole sbagliate, mette musica o cose a caso".** Dal debug: le frasi lunghe erano trascritte bene (il microfono funziona), sbagliavano i comandi corti ("Abre croma", "Apricromo", "A prestimo") e Whisper inventava "Grazie." sul silenzio (13 in 6 minuti). Quindi non serve per forza un microfono nuovo. Cambi: `/api/transcribe` usa `whisper-large-v3` (più preciso in italiano sulle frasi corte) con ripiego sul turbo, scarta "Grazie." anche col punto e ritorna `confidence` (avg_logprob medio, no_speech massimo); il suggerimento per Whisper (`PROMPT`) non contiene più comandi (prima "Kestra, metti la musica": se Whisper lo ripeteva sul rumore partiva la musica); `is_ghost` scarta i fantasmi e i pezzi del suggerimento; senza il nome, una frase con sicurezza bassa (`LOW_CONF` -1.0) non fa nessuna azione; il modello locale usa beam 5 sulle frasi corte. Comandi: verbi storpiati/attaccati (abre, apre, a pre…) e nomi storpiati (croma/cromo → Chrome, stimo → Steam), "apri internet" = cartella Internet se c'è, se no il browser, "cartella giochi" senza verbo, "chiudi calibra visione" e "chiudi" da solo (solo con la calibrazione aperta). Col debug acceso ogni frase porta [motore, sicurezza, silenzio], così il prossimo debug dice se è il microfono o la trascrizione.
- **Tastiera scambiata per voce e vocabolario che si impara da solo (25/11/2026).** Alessio: "alzare la soglia di attivazione e cancellazione rumore, mette come risposta anche il digitare sulla tastiera; mappare gli errori frequenti (Abre croma, Apricromo) in automatico, anche su Android". PC: `voice_like` in `kestra_ascolto.py` fa contare solo i frame che sembrano voce (energia tra 100 e 3800 Hz, spettro con armoniche, non un colpo di 5 ms), quindi tasti e colpi non aprono né allungano le frasi; soglia `THR_MULT` 3.0 (prima 2.6), minimo 180, regolabile con `soglia_voce` (2.0-5.0) nel config. Vocabolario: un comando che non va seguito entro 30 s da uno che va dà le coppie sbagliato → giusto se le parole si somigliano (Levenshtein ≥ 0.5, mai parole comuni). Il PC (`kestra_vocabolario.py`, file `desktop/vocabolario.json`, non in git) le manda a `/api/vocab/learn`; il server (`server/src/vocabolario.js`, kv `vocab`, max 200) impara anche dalle frasi a voce del telefono (comando senza azioni poi uno con azioni) e corregge ogni frase a voce prima di capirla, per PC e telefono. `GET /api/vocab` (il PC lo scarica ogni 10 min), `POST /api/vocab/forget` per togliere una parola sbagliata.
- **Mani alla Iron Man 2, adattate al monitor (25/11/2026).** Alessio: la selezione con la mano serve, ma il pizzico si confonde; "gesto E stare fermo, tipo cliccare e tenere premuto, non solo stare fermo perché uno magari sta pensando". Scelta: **punta col dito → piega l'indice → tieni** (`kestra_gesti.py`, `_press`): a 0,5 s seleziona (clic), a 1,2 s apre (doppio clic), un anello olografico si riempie; se la mano si muove più di 3,5% dello schermo o si riapre prima, niente. La forma di prima decide: pugno dal dito puntato = selezione, pugno dalla mano aperta = presa; quindi le due cose non si confondono mai, e stare fermi col dito non fa nulla. Presa: si lascia solo con la mano aperta per 0,12 s (un fotogramma storto non la fa cadere) e la fine della presa porta la velocità della mano. `kestra_fisica.py`: lasciata in corsa scivola con attrito e rimbalza sui bordi; lancio forte (> 2,2 schermi/s) = esce e si riduce a icona tornando poi dov'era (`fin.minimize_to`); lasciata al bordo = mezzo schermo, in alto = tutto schermo; due mani strette sotto 0,4 = accartocciata (riduce, o chiude con `os_accartoccia: "chiudi"`); un video allargato con due mani tiene le proporzioni e oltre 1,8x va a tutto schermo. `kestra_ologramma.py`: finestra Tk trasparente sempre sopra e che non prende clic, contorno azzurro sulla finestra puntata, verde che pulsa su quella presa, contorno che si chiude quando si accartoccia. Limiti detti ad Alessio: niente profondità vera da una webcam 2D, le finestre di Windows non si ruotano, braccia alzate a lungo stancano (le mani per gesti brevi, il resto a voce). Config: `os_ologramma`, `os_lancio`, `os_accartoccia`.
- **Debug del portatile, sera del 25/11/2026 (dopo #108).** La trascrizione ora è buona (whisper-large-v3, sicurezza quasi sempre sopra -0,6). Problemi visti e sistemati: (1) puntare fermo selezionava ("basta che ci sta sopra un po' e viene selezionato"): puntando verso lo schermo l'indice nell'immagine 2D sembra corto, cioè piegato; ora `kestra_visione.py` passa anche la profondità z di MediaPipe e `is_fist`/`fingers_up` usano la distanza 3D (`_d3`); (2) il clic "non sempre va": il pugno che sfarfalla per meno di 0,15 s non annulla più la pressione (`PRESS_GRACE_S`); (3) "dovrebbe scorrere i messaggi" e poi "deve funzionare come la rotellina del mouse": due dita alzate (indice e medio) = rotellina, il puntatore resta fermo dove le hai alzate, mano su = su e giù = giù, a quarti di scatto (16 scatti per altezza di schermo), zona morta contro il tremolio; (4) "non posso muovere i singoli componenti": il pugno sopra Kestra OS stesso fa un trascinamento vero del mouse (tasto giù/su); (5) "quando la trascino via velocemente in un lato la voglio chiudere": lancio fuori dallo schermo = chiude (WM_CLOSE, l'app può chiedere di salvare), `os_lancio_fuori: "riduci"` per ridurla; (6) app storpiate: Cloud → Claude, breve → Brave, i tab/Kitab → GitHub, "Apply" come "apri".
- **Nomi delle app storpiati: dal suono, e a mano (25/11/2026 sera).** Alessio: "devi calcolare tutte le possibili storpiature delle applicazioni e implementa un'opzione per inserire a mano se non capisce". Invece di una lista di errori, `kestra_os_comandi.sounds_like` confronta il SUONO di quello che sente col nome di ogni app installata: suoni simili uniti (c/k/q/g, b/p, d/t, v/f, z/s), h e doppie tolte, vocali inglesi semplificate (ea→i, oo→u, au/ou→o), e muta finale; vale anche lo stesso scheletro di consonanti ("breve"/"Brave", "cloud"/"Claude", "uotsap"/"WhatsApp", "kitab"/"GitHub"). Si usa solo per "apri X" dopo il confronto normale e le cartelle. A mano: a voce "quando dico X intendo Y" / "impara che X vuol dire Y" (PC: `kestra_vocabolario.parse_teach`, telefono e chat: `/api/chat` con `vocabolario.parseTeach`, senza modello), oppure Kestra OS › Impostazioni › "Parole che Kestra sbaglia" (aggiungi/togli, `vocab_list/add/del`); se "apri X" non trova niente Kestra OS mostra come insegnarlo. Solo forme esplicite: "X vuol dire Y" da solo, o "ricorda che…", non insegnano niente. Il file `vocabolario.json` si rilegge da solo quando cambia (Kestra OS e il demone sono due processi).
- **Modalità sonno sul PC (25/11/2026 sera).** Alessio: "quando non devo interagire con lei: vai a dormire, e non risponde proprio finché non batto le mani almeno una volta e dico Kestra al lavoro / svegliati / è il momento di svegliarsi; non va bene solo Kestra, deve essere una frase". `kestra_ascolto.py`: "Kestra, vai a dormire / dormi / buonanotte / modalità sonno / vai in pausa" (`is_sleep`) → `set_sleep(True)`: chiude sessione e ascolto aperto, i gesti di Kestra OS si fermano (file `desktop/kestra_dorme.flag`), l'HUD rallenta. Dormendo NON si trascrive niente (zero chiamate a Groq): solo `ClapDetector` sui fotogrammi del microfono (colpo forte e improvviso, 9 volte sopra il rumore, a banda larga e non voce, che si spegne in 90 ms; tastiera e voce non contano). Dopo un battito, per 6 s si trascrive una frase: si sveglia solo se ha il nome E una frase di risveglio (`is_wakeup`: svegliati, al lavoro / a lavoro, è il momento di svegliarsi, torna attiva, riprendiamo, buongiorno…); "Kestra" da solo o altro → resta a dormire. Al riavvio del programma è sveglia. Solo PC per ora: sul telefono servirebbe un APK nuovo.
- **Barra Start nativa di Kestra OS + ottimizzazione profonda anti-lag (25/11/2026).** Alessio: "ora fa da sistema operativo ma ancora si vede Windows; vorrei che non si vedesse quindi crea una barra Start da metterci sopra, poi fai un lavoro di ottimizzazione, togli lag e rendi il tutto più leggero e veloce".
  - **Addio barra di Windows + Barra Start di Kestra (`desktop/kestra_barra.py`, `kestra_finestre.py`, `kestra_os.py`):** `os_taskbar` è ora `False` di default. Kestra OS nasconde `Shell_TrayWnd`/`Shell_SecondaryTrayWnd`/Start (e li ri-nasconde in `_keeper` se Explorer prova a riaprirli), riserva lo spazio in basso con `SPI_SETWORKAREA` (così le finestre massimizzate si fermano esattamente sopra la barra di Kestra, senza coprirla né mostrare Windows sotto), rimuove i bordi DWM di Windows 11 (`strip_win11_border`) e avvia **`kestra_barra.py`**, barra nativa Tkinter ultraleggera (~10 MB RAM, 0% GPU, sempre in primo piano, fuori da Alt+Tab, processo dedicato per zero conflitti con Tk/MediaPipe) con pulsante `◆ KESTRA` + Menu Start popup (ricerca istantanea app, cartelle, Desktop, Impostazioni, Blocca/Riavvia/Spegni/Esci OS), elenco finestre aperte con evidenziazione della finestra attiva (clic focus/riduci, tasto destro chiudi), stato vocale Kestra, CPU/RAM/batteria, orologio/data e striscia Mostra Desktop. Alla chiusura (`restore`, `Ctrl+Alt+Fine`, `--ripristina`, `Disinstalla_Kestra_OS.bat`) icone, barra di Windows e WorkArea vengono sempre ripristinati.
  - **Ottimizzazione anti-lag:**
    - `kestra_ologramma.py`: finestra trasparente full-screen nascosta (`withdraw`) quando non c'è nulla da disegnare e tick idle portato da 16 ms a 120 ms (elimina il ridisegno DWM a 60 fps costante che causava lag su tutto il sistema).
    - `kestra_visione.py`: MediaPipe Hands eseguito su frame ridotto `320×180` (4× meno pixel), frequenza adattiva (~20 fps con mani presenti, ~7 fps a riposo → ~70% CPU in meno), `CAP_PROP_BUFFERSIZE=1`, salto dei moduli spenti (`os_gesti`/`os_volto`), volto ogni 2,5 s quando il Capo è già riconosciuto.
    - `kestra_os.py`: cache su disco `os_apps_cache.json` per avvio istantaneo (refresh in background), cache mtime per `load_cfg()` e `hud_state.json`, singleton `ssl_ctx()`, cache HTTP `max-age=86400` su `/icons/`, push differenziale di `KOS.windows`/`KOS.state`, pausa automatica della sfera 3D (`KOS.visible(false)` → `orb.js` ferma `requestAnimationFrame` a 0% GPU/CPU) quando una finestra massimizzata copre il desktop.
    - `desktop/os/os.js`, `os.css`, `calma.css`, `web/orb.js` (`sw.js` `v103`): `#hand` su GPU `translate3d` con `elementFromPoint` limitato a 80 ms, polling ridotto, `contain: layout style paint` sui riquadri, disattivazione scanline full-screen `body::after` in modalità OS.
- **Sonno: non si svegliava (25/11/2026 sera, dopo #111).** Alessio: "non esce dalla sleep mode". Il rilevatore del battito era tarato su un colpo ideale (picco altissimo, spento già nel frame dopo); un battito vero sul portatile è più debole, cade a cavallo di due frame e ha l'eco della stanza. Ora: colpo improvviso (2,5× il frame prima, 5× il rumore), spento entro 150 ms; il battito apre solo l'ascolto (8 s), la frase col nome resta obbligatoria. Accetta anche il nome capito male se somiglia a Kestra ("Questra, svegliati"). **Ctrl+Alt+K mentre dorme la sveglia a mano**; riavviare Kestra la sveglia sempre. Il debug scrive l'energia di ogni battito e dei colpi scartati, per regolare le soglie.
- **Architettura Core di Kestra (`kestra_core/`, 25/11/2026):** base modulare Python pronta per daemon locale (RTX 5070, cache forzata su `E:\kestra_models` e `E:\kestra_data` per proteggere `C:` e tenere tutto sul volume interno `E:`) e futura migrazione edge/Android:
  - `kestra_state.py` + `neurochemistry.py`: stato omeostatico continuo e modello affettivo completo (7 ormoni/neurotrasmettitori, 6 emozioni di base, assi Valenza × Arousal, `Emozione + Chimica + Pensiero = Sentimento` e integrazione lenta in `Stato d'animo`).
  - `neural_steering.py`: modifica diretta dei layer intermedi PyTorch (`ActivationSteeringEngine` con forward hook e calibrazione Difference-in-Means), supporto `DynamicLoRABlender` e `SleepLoRAConsolidator` in `DEEP_SLEEP`.
  - `wake_pipeline.py` + `orchestrator.py`: FSM `DEEP_SLEEP` ↔ `AWAKE` a doppio fattore (acustico Goertzel + parola d'ordine complessa), orchestrazione Tool Use silenziosa con conferme su azioni irreversibili e policy tassativa `TTS = MUTE` (solo testo HUD/UI/console + eventuali `EarconCue` non verbali).
  - `adaptive_memory.py` + `knowledge_graph.py`: cambio metodo automatico su fallimento, apprendimento permanente dalle spiegazioni del Capo, e mirror SQLite locale sincronizzato col grafo a nodi di Jarvis-Cast con libero accesso di modifica e storico anti-perdita dati.
  - `self_evolution.py` + `consciousness_loop.py` + `run_local_test.py`: loop continuo di pensiero/introspezione e watchdog a 0 token, osservatore proattivo del contesto, auto-fix sicuro su branch dedicato + test obbligatori + rollback automatico. Test in `kestra_core/test_kestra_core.py`.
  - `system_tools.py` + Function Calling reale in `LocalSteeredLLM` (Passo 2, 25/11/2026): tool operativi deterministici (`open_app`, `web_search_or_open`, `graph_memory`, `check_process`), sync automatico del grafo reale da `desktop/config.local.json` (senza credenziali nel repo) e chat live `--gpu --chat` con comando `/grafo`.
  - `vision_engine.py` (Passo 3, 25/11/2026): vista multimodale locale `LocalVisionSteeredLLM` (`Qwen2.5-VL-7B-Instruct` 4-bit su RTX 5070, `E:\kestra_models`) con `ActivationSteeringEngine` sui layer del decoder, `VisionInspectTool` (`see_camera_or_screen`) e modalità `--vision --chat` con comando `/vedi [webcam|schermo]`.
  - `brain_server.py` + `brain_client.py` (Cervello Unico LAN + Failover Cloud, 26/11/2026): server HTTP/LAN (`0.0.0.0:47850`) a 0 dipendenze con mini HUD web integrato per telefono/portatile/PC, autenticazione Bearer da `config.local.json`, supporto fotogrammi remoti `image_b64` verso la RTX 5070, policy `TTS = MUTE`, avvio automatico Windows (`Installa_Cervello_Avvio.bat`), ponte diretto in `desktop/kestra_os.py` (`Handler._try_local_brain` su `/api/chat` con fallback trasparente a Cloudflare per moduli solo cloud o PC spento), ponte **Cloudflare Tunnel** in `server/src/brain.js` (`LOCAL_BRAIN_URL` nei Secrets del Worker + `kestra_core/Avvia_Tunnel_Cloudflare.bat` + test `server/test/local_brain_tunnel.test.js`) e client `UnifiedBrainClient`.
  - **Solo il modello locale quando il server è acceso (regola di Alessio, 26/11/2026):** `server/src/local_llm.js` + `router.chat`. Se `LOCAL_BRAIN_URL` (tunnel https verso `brain_server`) o `LOCAL_LLM_URL` (base OpenAI-compatibile, es. Ollama/LM Studio dietro tunnel; ha la precedenza) è configurato e il controllo di salute passa (`GET /health` con `llm_ready`, oppure `GET /models`; risultato tenuto 30 s in memoria, mai nel database), TUTTE le chiamate ai modelli (chat dal vivo, azioni, compiti in background, revisore, coder, foto se il locale ha la visione) vanno a `POST <base>/v1/chat/completions` con lo stesso prompt dei cloud. I cloud solo se il locale è spento, in modalità mock, va in timeout/5xx (pausa di 1 minuto) o rifiuta quella richiesta (4xx, es. foto senza visione). `brain_server` espone `/v1/chat/completions` e `/v1/models` (`kestra_core/openai_compat.py`): genera con il modello già caricato e lo steering della chimica, oppure inoltra a `--openai-backend http://127.0.0.1:11434/v1 --openai-model <nome>` (avviare allora con `--mode mock` per non occupare la GPU due volte). Indirizzi LAN/127.0.0.1 nei secrets sono ignorati (il Worker non li raggiunge). `LOCAL_ONLY=0` spegne la regola. Con il locale attivo "Unica Voce" (`voiceThroughLocalBrain`) non riparte: la risposta è già locale. Impostazioni › Modelli mostra la scheda "Server locale". Restano strumenti cloud, non modelli che rispondono: ricerca web/video (Gemini grounding), embeddings, trascrizione voce, lettura PDF. **Indirizzo del tunnel automatico:** il tunnel rapido trycloudflare cambia URL a ogni avvio, quindi `kestra_core/tunnel_kestra.py` (avviato da `Avvia_Tunnel_Cloudflare.bat` e, in silenzio, all'accensione da `Installa_Cervello_Avvio.bat`) avvia cloudflared, legge l'URL e lo manda al Worker con `POST /api/local-brain` (token di `desktop/config.local.json`; kv `localBrainUrl`, valido 30 giorni, riconfermato ogni 6 ore, scrittura solo se cambia o una volta al giorno). L'URL registrato vince sul secret `LOCAL_BRAIN_URL` (`withLocalUrl` in `handleApi` e nel battito). `GET`/`DELETE /api/local-brain` per vederlo o toglierlo. Test: `server/test/solo_locale.test.js`, `kestra_core/test_openai_compat.py`.
  - **Il carattere di Kestra dentro il modello locale (richiesta di Alessio, 26/11/2026):** "il modello locale deve essere Kestra, i cloud solo strumenti". Tre pezzi in `kestra_core/`:
    - *Ricordi persistenti:* `conversation_store.py` salva ogni scambio (HUD LAN e chat arrivate dal Worker su `/v1/chat/completions`, solo se il prompt di sistema contiene "Sei KESTRA", cioè chat vere e non lavori tecnici) e ogni pensiero in `E:\kestra_data\conversations.db`. Solo aggiunte, mai cancellazioni. Al riavvio gli ultimi 6 scambi tornano nella memoria a breve termine. Le risposte si salvano pulite (`clean_reply`: niente JSON, niente "[MOCK…]"/DEEP_SLEEP).
    - *LoRA vera:* `lora_trainer.py` (doppio clic `Addestra_Carattere_Kestra.bat`, che spegne il Cervello, addestra e lo riaccende). Esempi: `carattere_kestra.jsonl` (24 scambi scritti a mano su chi è e come parla Kestra, senza fatti inventati sul Capo, peso doppio), chat locali salvate, ultime 80 chat e tutti i ricordi del Worker (`/api/history`, `/api/memory`), nodi del grafo, lezioni del Capo. QLoRA 4-bit r=16 solo su `q/k/v/o_proj` del modello di testo (la vista di Qwen2.5-VL usa `qkv/proj`, quindi resta intatta), perdita solo sulla risposta di Kestra. Salva in `E:\kestra_models\lora_adapters\carattere_<data>` e lo attiva con `attivo.json`; i vecchi non si cancellano mai. All'avvio `attach_active_lora` lo inietta nello stesso oggetto modello (generate, processor VL e hook di steering invariati), solo se è stato addestrato sullo stesso modello base; `KESTRA_NO_LORA=1` torna al modello base. Non si può addestrare col Cervello acceso (12 GB di VRAM): lo script rifiuta senza `--forza`. `--solo-dataset` prepara gli esempi senza GPU.
    - *Pensieri veri:* il ciclo di coscienza ora gira davvero mentre Kestra è sveglia, un battito ogni `--pensieri-minuti` (15 di default, 0 = mai). Il pensiero lo scrive il modello locale (80 token, partendo da emozione più forte, valenza/attivazione e ultimi scambi), solo se la GPU è libera e il Capo non ha scritto negli ultimi 2 minuti; altrimenti resta la frase fissa di prima. I pensieri si salvano e gli ultimi 2 entrano nel prompt di Kestra. `/health` mostra `lora` e `ricordi_chat`, `/api/core/state` i `pensieri_del_modello`.
    - *Correzioni trovate per strada:* le lezioni in DEEP_SLEEP venivano segnate "consolidate" (e sparivano dal prompt) appena esportate in JSONL, senza essere mai addestrate: ora restano finché non c'è la LoRA, e l'export è un solo file `lezioni_da_addestrare.jsonl`. Cloudflare risponde 403 allo User-Agent di Python-urllib: per questo il grafo del cloud non si scaricava mai e la registrazione del tunnel (`tunnel_kestra.py`) non arrivava al Worker. Ora tutte e tre le chiamate mandano `User-Agent: KestraCore/1.0`. Test: `kestra_core/test_carattere.py`.
    - *Tutti i pezzi collegati ("FACCIAMO TUTTO", 26/11/2026):*
      - **Ricordi veri:** `cloud_memory_sync.py` scarica `GET /api/export` all'avvio (in background) e ogni `--sync-ore` (6), lo salva in `E:\kestra_data\cloud_export.json` (resta sul PC) e lo importa nel grafo: profilo (`capo:profilo_cloud`, nodo a parte perché `capo:profilo` può avere modifiche locali), ricordi a moduli (`mem:<modulo>:<hash>`, esclusi quelli `p:` dei progetti), argomenti della mappa con il loro genitore (`topic:<modulo>/<nome>`), riassunti delle chat. Un nodo modificato in locale e non sincronizzato (`dirty`) non viene sovrascritto; nessuna cancellazione. Prima il grafo aveva 3 nodi; ora ~650.
      - **LoRA su tutta la storia:** `lora_trainer` usa l'export completo (fino a 1200 coppie Capo/Kestra più recenti su ~3300 messaggi), 1 epoca di default (30-60 minuti). La cache HuggingFace si imposta all'import del modulo (prima veniva impostata dopo l'import di peft e il modello da 16 GB è stato riscaricato su C:, riempiendolo) e, se il modello è già su `E:\kestra_models\hf_cache`, si carica con `local_files_only`. L'output va anche in `E:\kestra_data\addestramento.log`.
      - **Pensieri che contano:** il pensiero generato passa da `appraise_thought_text` (parole serene/preoccupate/curiose → valenza, attivazione, novità) prima di `synthesize_feeling`, quindi cambia davvero la chimica. Il modello può aggiungere una riga `PROPOSTA:`: diventa una domanda/proposta in `conversations.db` (tabella `proposals`, senza doppioni aperti) e le ultime 3 entrano nel prompt ("tirale fuori solo se c'entrano"). `/api/core/state` → `domande_e_proposte`; `POST /api/core/proposals/done {id}` la chiude (non la cancella).
      - **Memoria adattiva con controlli veri:** `watchdog_locale.py` controlla a ogni battito il modello caricato e se il Worker vede il PC (`GET /api/local-brain`; rotta assente = controllo saltato). Riparazioni scelte da `AdaptiveMemory`: `riavvia_tunnel` (solo se `tunnel_kestra` non gira) e `aspetta_rete`; il modello spento non si ricarica da solo (bloccherebbe la GPU) e diventa un "problema" da dire al Capo. Le frasi "d'ora in poi / ricordati che / quando dico / devi sempre / non devi mai / la prossima volta" nelle chat (HUD e Worker) diventano lezioni permanenti.
      - **Auto-riparazione solo come proposta:** `POST /api/core/observe {summary, category, file, severity}` per Kestra OS/HUD → `ContextWatcher` → proposta salvata. `SelfEvolutionEngine` (branch + test + patch) resta spento di proposito: farebbe `git checkout` nella cartella da cui gira Kestra.
      - **Errore corretto prima del push:** inserendo il ciclo di sync, il risveglio automatico era finito dentro `_cloud_sync_loop` e Kestra partiva in DEEP_SLEEP; ora `_init_async` sveglia prima e poi avvia coscienza e sync (test di regressione). `KESTRA_NO_CLOUD=1` (impostato dai test) spegne sync, controlli del Worker e riavvio del tunnel. `Riavvia_Cervello_Kestra.bat` riavvia il server col codice aggiornato.
      - **Prime LoRA vere (26/11/2026, ~11 minuti l'una, 8,8 GB di VRAM, 1 epoca):** `carattere_20261126_1741` (1393 esempi) e `carattere_20261126_1759` (1360 esempi, attiva). Con il prompt di Kestra si presenta come Kestra e chiama "Capo"; senza prompt resta l'assistente generico, quindi il carattere non è ancora "solo nei pesi". Difetto trovato: dice di aver salvato/impostato cose senza azione ("Pranzo salvo, Capo"), anche dopo aver tolto dagli esempi 115 risposte con azioni dichiarate o al maschile (`usable_for_training`). La LoRA non basta a renderla onesta, quindi c'è anche un controllo di onestà locale (`honest_reply` in `brain_server.py`, sul percorso `/api/core/chat`): se dichiara un'azione e non è partito nessun tool, la risposta diventa un avviso onesto. Le chat dal Worker restano coperte dal controllo di onestà di `brain.js`. Gli argomenti della mappa (`topic:`) non entrano più negli esempi (parole chiave senza frase).
      - **Addestramento ogni notte (richiesta di Alessio, 26/11/2026):** attività pianificata di Windows `Kestra\AddestramentoNotturno` alle **6:00** (Alessio di notte spegne il PC: `WakeToRun` lo sveglia se è in sospensione, `StartWhenAvailable` la fa partire alla riaccensione se era spento; consiglio dato: sospensione invece di spegnimento, perché accendere un PC spento a orario si può fare solo dal BIOS. Creata sul PC Ghideon; `Installa_Addestramento_Notturno.bat` la ricrea con le stesse impostazioni) → `Addestramento_Notturno.bat`: `lora_trainer --controlla-novita 20` (senza GPU; esce 3 se dall'ultimo adattatore attivo ci sono meno di 20 tra chat locali, chat cloud totali, lezioni e ricordi nuovi), poi spegne il Cervello, addestra con 2 passate (~25 minuti), lo riaccende. Ogni notte un adattatore nuovo `carattere_<data>`, i vecchi restano. Log in `E:\kestra_data\addestramento.log`. Gira solo con l'utente collegato e il PC acceso.
      - **Ponte che si ripara da solo (26/11/2026):** il primo indirizzo trycloudflare registrato dopo l'unione delle PR 117/118 non esisteva (NXDOMAIN, il Worker dava "health 530") mentre `tunnel_kestra` restava acceso. Ora `riavvia_tunnel` in `watchdog_locale.py`, se il tunnel gira ma il Worker non vede il PC, spegne `tunnel_kestra` e il suo cloudflared (solo quello verso 127.0.0.1:47850) e lo riavvia, così prende un indirizzo nuovo e lo registra. Al massimo un riavvio ogni 10 minuti; dentro quella finestra il metodo risponde "ok, aspetto", così `AdaptiveMemory` non lo segna come fallito e non smette mai di usarlo. `avvia_cervello_silenzioso.vbs` (generato da `Installa_Cervello_Avvio.bat`) avvia Cervello e tunnel; `Riavvia_Cervello_Kestra.bat`, `Addestra_Carattere_Kestra.bat` e `Addestramento_Notturno.bat` riaccendono **solo** `brain_server`, per non avere un secondo tunnel.
      - **Ragionamento interno continuo (richiesta di Alessio, 26/11/2026: "che abbia un ragionamento interno continuo su se stessa e sull'esterno"; limiti accettati: massimo ~1 GB di VRAM in più, risposte mai rallentate, log e metriche salvati per presentarlo all'università).** `kestra_core/inner_monologue.py`, avviato da `brain_server` ogni `--monologo-secondi` (90; 0 = spento), solo in modalità gpu/vision. Sostituisce il pensiero ogni 15 minuti: il battito di coscienza resta solo per i controlli. Un giro:
        - *Porta:* pensa solo se Kestra è sveglia, nessuna chat è in attesa o è arrivata negli ultimi 45 s, il lock della GPU è libero e `nvidia-smi` dice uso GPU ≤ 40% (giochi, video, addestramento → salta). I salti si contano per motivo (`salti` in `/api/core/monologo`).
        - *Fuori:* finestra in primo piano, secondi dall'ultimo input (API Windows), ora, agenda e promemoria delle prossime 24 ore da `cloud_export.json`, ultimo scambio. Ogni 4 giri guarda lo schermo e ogni 8 la webcam (solo se il Capo è al PC, immagini ≤ 448 px, si salva solo la frase che le descrive, mai l'immagine).
        - *Dentro:* errore di previsione δ = parte delle parole concrete della previsione precedente che non compare in ciò che vede ora (si saltano parole comuni e verbi al futuro). Se si era fatta una domanda, cerca nel grafo e le dà la risposta trovata.
        - *Uscita:* il modello scrive `PENSIERO` / `PREVISIONE` / `DOMANDA` (120 token al massimo). Il pensiero passa da `appraise_thought_text` più la sorpresa δ → `synthesize_feeling`, quindi la chimica cambia davvero. Le domande con α ≥ 0,6 diventano "domande" da fare al Capo.
        - *Salienza* α = 0,4·min(1, 4·|Δchimica|) + 0,4·δ + 0,2·novità (Jaccard sugli ultimi 20 pensieri). `lora_trainer` usa i 60 giri più salienti degli ultimi 7 giorni con α ≥ 0,55 come esempi ("Momento di riflessione… Cosa noti: …" → pensiero), filtrati da `usable_for_training`; contano anche per la soglia delle 20 novità.
        - *Precedenza alle chat:* `generate_with_backend` accetta `stop_check` (StoppingCriteria). Quando arriva `/v1/chat/completions` o `/api/core/chat` il giro in corso si interrompe a metà e viene buttato, quindi la risposta aspetta al massimo un token.
        - *Diario e metriche:* tabella `monologue` in `conversations.db` + `E:\kestra_data\monologo\AAAA-MM-GG.jsonl`, con osservazione, pensiero, previsione, previsione precedente, δ, novità, Δchimica, α, valenza/attivazione, vista, durata, uso GPU, VRAM (nvidia-smi e `torch.cuda`). `GET /api/core/monologo?n=50` dà giri, salti e statistiche: l'errore medio di previsione nella prima e nella seconda metà dei giri mostra se impara a prevedere il Capo. Test: `kestra_core/test_monologo.py`.
        - *Prove reali del 26/11 (104 giri):* circa 4-7 secondi a giro, picco di VRAM allocata da torch circa 5,9 GB (+0,2 GB), GPU quasi ferma tra un giro e l'altro, vista schermo partita regolarmente. Problemi trovati e corretti: il 7B rispondeva spesso solo "Nessuna." (la risposta alla riga DOMANDA dell'esempio), quindi ora la risposta parte già da "PENSIERO:" (`assistant_prefix` in `generate_with_backend`); saltava la PREVISIONE, quindi se manca viene chiesta a parte con una domanda corta (prefisso "Il Capo"); inventava ("ho programmato la cena: pollo al forno"), quindi `grounded()` scarta i pensieri le cui parole concrete (sentimenti esclusi) non compaiono mai in osservazione, stato o ricordi; ricopiava la chat o l'avviso di onestà, quindi c'è `is_echo()`. I giri scartati si contano in `salti` (`pensiero_inventato`, `pensiero_scartato`). Temperatura 0,45. Limite noto: i pensieri restano semplici e un po' ripetitivi (modello 7B).
        - *Cervello di supporto adattivo (scelta di Alessio, 26/11/2026, dopo la domanda "addestrandosi su questi a un certo punto non servono più?"):* per i giri con α ≥ 0,6, con probabilità p, lo stesso prompt del giro va a `POST /api/kestra/supporto` del Worker. Lì `router.chat(..., cloudOnly: true)` usa solo i modelli cloud gratuiti (tier smart, massimo 400 token, niente azioni) e non rimanda mai la domanda al PC. Poi Kestra riscrive in parole sue il pensiero migliore (`pensiero_migliore`, controllato con `grounded`), ed è quello che impara la LoRA delle 6:00 (distillazione da un modello più grande). p parte da 0,10 e scende fino a 0,02 man mano che sale la media mobile (EMA 0,8) della somiglianza Jaccard tra pensiero e previsione di Kestra e quelli del modello grande (`SupportState`, salvato in `E:\kestra_data\supporto.json`, ultimi 500 valori). Così si vede quanto ha imparato: in `/api/core/monologo` → `cervello_di_supporto` ci sono chiamate, p attuale e somiglianza della prima e della seconda metà. Dati inviati al cloud: l'osservazione del giro (finestra, agenda, ultimo scambio, descrizione dello schermo), come già succede per le chat. Limite: Jaccard misura parole in comune, non il significato, quindi la somiglianza resta bassa anche tra frasi equivalenti e p scende lentamente. Test: `server/test/solo_locale.test.js` (cloudOnly), `kestra_core/test_monologo.py`.
- **Kestra OS "Viola Lab": estetica viola/verde, sistema nella Barra Start, widget che si adattano (26/11/2026).** Alessio ha mandato un prompt di estetica (vetro viola #8B5CF6/#A855F7 su ossidiana #090712, verde #22C55E/#4ADE80 solo per ciò che è attivo, laboratorio scuro sullo sfondo), poi tre correzioni sulle prove: "a schermo solo cose che servano veramente" (via le finestre di scena: monitor finto, terminale, vista 3D), "volume col mixer, Wi-Fi con le modifiche interagibili, Bluetooth, tutte le modifiche di sistema a portata di mano", "la gestione di sistema nella barra Start, non deve prendere così tanto spazio; deve essere modulare a piacere cosa mettere e adattabile: Kestra piano piano deve capire cosa mi serve e riconfigurare la formazione oltre le richieste dirette", "devi metterci le icone". Approvato con "unisci". Prove in `jarvis/anteprime-viola/`.
  - **Tema (`desktop/os/viola.css`, `os/lab.svg`, `os/viola-app.css`):** acceso di base (`os_tema: "viola"`; Impostazioni › "Tema Viola Lab", spento = nero e verde neon di prima). Solo colori e forme sotto `html.kx-viola`; niente sfocatura dietro le finestre né animazioni decorative (calma.css resta: poca GPU). La barra in alto della pagina sparisce: ora, CPU/RAM, Wi-Fi, volume e Bluetooth stanno nella Barra Start. Anche la Kestra al centro prende i colori viola (`viola-app.css` iniettato da `AppHandler` solo sul PC).
  - **Barra Start (`desktop/kestra_barra.py`):** palette Viola Lab; a destra piccole icone 📶 Wi-Fi (con il nome della rete), ᛒ Bluetooth, 🔊 volume %, ⚙ rapide, più "✎ Personalizza". Un clic apre una finestrella (`TrayPanel`) sopra l'icona: audio (volume, muto, uscita predefinita, mixer per app), Wi-Fi (accendi/spegni, reti con tacche, connetti/disconnetti, password per le reti nuove), Bluetooth (accendi/spegni, dispositivi associati e collegati), rapide (Wi-Fi, Bluetooth, aereo, risparmio energia, ascolto di Kestra, gesti, non disturbare e luce notturna che aprono la loro pagina, luminosità sui portatili, scorciatoie alle Impostazioni). `--demo --pannello audio|wifi|bt|quick` per provarla fuori da Windows.
  - **Controlli di Windows (`desktop/kestra_sistema.py`), senza amministratore:** audio con pycaw (si installa da solo se manca; aggiunto a `Installa_Kestra_OS.bat`) e uscita predefinita con IPolicyConfig; Wi-Fi con netsh (testo letto in italiano e inglese; rete nuova = profilo WPA2 temporaneo, il file con la password si cancella subito); radio Wi-Fi/Bluetooth/aereo con WinRT da PowerShell; Bluetooth: Windows non ha un comando pubblico per collegare un dispositivo, quindi "Collega" apre la pagina Bluetooth delle Impostazioni (detto chiaramente nella finestrella). Luminosità via WMI solo dove lo schermo la espone. Niente di questo è stato provato su un Windows vero: in caso di problemi chiedere uno screenshot della finestrella o `kestra_os.log`.
  - **Widget modulari (`desktop/os/os.html`, `os.js`, `os.css`):** colonne sinistra e destra fatte di widget: App (cartelle con le icone vere delle app), Oggi (calorie/proteine/passi da `/api/state`), Agenda (impegni + promemoria non doppi), Spesa, Musica (play/avanti/indietro coi tasti multimediali + volume delle app), Meteo (Open-Meteo, città `os_meteo`, di base Klagenfurt), Finestre aperte, Gesti, Sistema. Sono blocchi fissi della pagina spostati dalla disposizione (`os_widget` in config), così cartelle, finestre e gesti funzionano come prima. "✎ Personalizza" (pagina o Barra Start): ✕ per togliere, trascina per spostare, "+ Aggiungi widget".
  - **Kestra impara e propone (`desktop/kestra_abitudini.py`, zero token, tutto sul PC):** annota app aperte (con la cartella), widget toccati e finestrelle della barra in `desktop/os_abitudini.json` (gitignored, 30 giorni). Ogni 10 minuti: se un'abitudine si ripete ≥3 giorni diversi alla stessa ora (±1 h) negli ultimi 14 e il widget che la serve non c'è, propone di aggiungerlo; se un widget sta lì da 14 giorni senza essere mai toccato, propone di toglierlo (mai l'App). Risposte: Sì, No (vale 30 giorni), "Sempre da sola" (`os_widget_auto`: applica e lo dice con un avviso).
- **Debug del portatile 26/11/2026 (zip 16:18, 15 minuti).** Visto nello zip: (1) "Calibra visione": webcam accesa e mano ben visibile, ma nessuno scheletro e "Pizzico adesso: –" per tutto il tempo. Rifatto MediaPipe sulle stesse immagini del debug: la mano si trova in 18 fotogrammi su 19 anche a 320x180, quindi il modello va bene; il guasto è nel percorso del PC, che non diceva niente. Dopo l'anti-lag del 25/11 sera, se MediaPipe non partiva una volta le mani si spegnevano per sempre in silenzio (`want_hands = False`). Ora: si riprova ogni 10 s (`HAND_RETRY_S`), `Vision.hands_status` dice il motivo, in calibrazione le mani sono sempre accese anche coi gesti spenti, la pagina scrive perché non vede (MediaPipe fermo, poca luce, controluce), e ogni 5 s di calibrazione `kestra_os.log` riceve "mano vista in X/Y fotogrammi, luce, stato" (finisce nel prossimo debug). Fotogramma per MediaPipe: 640x360 in calibrazione o dopo ~3 s senza mani, 480x270 dopo ~1 s, 320x180 con la mano agganciata (`hands_size`); soglie 0,5. (2) "Ci hanno detto chiudi modalità debug" andava al modello, che rispondeva "Chiusa, Capo" senza chiudere niente: il comando debug ora si cerca anche in fondo a frasi corte, e "debug" con verbo storpiato dopo "Kestra" non va mai al modello (se è acceso dice come chiuderlo). (3) "Adri Croma" = apri Chrome (`RISKY_VERBS`: valgono "apri" solo davanti a un'app conosciuta). (4) "Sottotitoli e revisione a cura di QTSS" (3 volte sul rumore) e la firma Amara.org sono fantasmi di Whisper. WhatsApp si apriva bene (due volte perché Alessio l'aveva chiuso).
- **Debug del portatile 26/11/2026 ore 17 + ricerca file + sonno.** Alessio: "deve esserci la ricerca file, non solo app; su Esplora file deve essere integrato; quando Kestra dorme l'apertura file a voce e la gestione con le mani deve funzionare se attivato".
  - **File (`desktop/kestra_file.py`):** "apri il file/documento/pdf/foto/presentazione/excel/word X" apre il file se uno solo somiglia bene, se no apre Esplora file con la ricerca già fatta (`search-ms:` su cartella utente, D: ed E:). "cerca/trova il file X" e "trova X nei file / sul pc" aprono direttamente la ricerca di Esplora file. "Apri X" senza "file", quando X non è un'app, apre un file solo se il nome è proprio quello. Cerca prima nell'indice di Windows Search (PowerShell + ADODB, lo stesso di Esplora file), se no un giro di massimo 2,5 s nelle cartelle utente e in D:/E:; niente cache su disco. "Video" e "canzone" restano a Kestra (player). Barra "Cerca app e file…" di Kestra OS e Menu Start della Barra: sotto le app i file (clic = apri, tasto destro = mostra in Esplora file) e "Cerca in Esplora file".
  - **Sonno:** nuove impostazioni di Kestra OS `os_sonno_mani` e `os_sonno_comandi` (accese di base). Dormendo le mani comandano, e le frasi corte (≤6 s) si trascrivono: i comandi chiari del PC (app, file, cartelle, finestre) si fanno in silenzio, Kestra resta addormentata e non chiama il server; le domande no. Svegliarla resta battimani + "Kestra, svegliati".
  - **Debug:** "il debug è attivo, giusto?" risponde sul PC (acceso da N minuti / spento); "apri il debug allora" (parole di riempimento in fondo) e "chiudi debbato" capiti.
  - **Mani:** una mano rilassata o mezza chiusa (nessun dito disteso ma non un pugno) non è più "pugno" (prendeva le finestre per sbaglio); la pressione per selezionare tollera più movimento (0,06) e sfarfallio (0,25 s); la rotellina con due dita è un joystick: mano poco sopra il punto di partenza = scorre piano, più su = più veloce, tenendola lì continua, a pezzetti di 1/12 di scatto (liscio). "Faccio così e si chiude" era il clic: ora basta piegare l'indice dal dito puntato (anche con le altre dita non chiuse del tutto) e tenere 0,25 s (prima 0,5); ~1 s = apri. Resta "gesto + tenere" come voluto il 25/11; se lo vuole davvero istantaneo, `SELECT_HOLD_S`.
- **Kestra OS Mobile: Launcher Android con l'estetica attuale (26/11/2026, APK 2.56 / vc 58, `sw.js` `v111`).** Alessio: "si può fare un sistema operativo per il telefono come Kestra OS? sì, ma con l'estetica attuale".
  - **Launcher Android nello stesso APK (`AndroidManifest.xml`, `AppLauncher.kt`, `WebShell.kt`):** pacchetto `com.jarvisfit.app` e firma invariati. `MainActivity` dichiara `CATEGORY_HOME` + `CATEGORY_DEFAULT` (`stateNotNeeded="true"`, `stateHidden`), così Kestra può essere scelta come **App Home predefinita** di Android (uscita di sicurezza sempre disponibile cambiando l'App Home nelle Impostazioni Android). `AppLauncher` espone `installedAppsJson` (app installate con icone reali PNG base64 64×64 in cache 5 min e categorie automatiche a zero token coerenti col PC), `openPackage`, `isDefaultLauncher`, `openHomeSettings`, `openDeviceSettings`, `batteryJson`. Il tasto Indietro chiude prima cartelle/cassetto App (`window.kestraBack()`) e, quando Kestra è il Launcher attivo, non chiude mai la Home.
  - **Interfaccia 100% estetica attuale (`web/os_mobile.js`, `web/app.js`):** mantiene intatti grafica cyberpunk (`#05020a`, `#39ff14`, `#a855f7`), sfera 3D e schede esistenti. Aggiunge il pulsante **`◆ App`** nel dock HUD sopra la sfera (cassetto App con ricerca istantanea, cartelle automatiche, sezione **★ Preferite** personalizzabile e comandi rapidi Impostazioni Android / Cambia Home), orologio + batteria nella testata quando è Launcher attivo, e il pulsante **"Attiva Kestra OS Home"** in *Altro › Impostazioni*. Test Kotlin in `AppLauncherTest.kt`.
- **Kestra OS Mobile "non funziona" (26/11/2026 sera, APK 2.57 / vc 59, `sw.js` `v112`).** Causa: due APK diversi si chiamavano entrambi 2.56 / vc 58: quello col Launcher (PR #123, release `apk-latest`, mai scaricato) e quello dei social (PR #122, consegnato nella chat e installato). Sul telefono c'era quindi il 2.56 senza i comandi nativi del Launcher: niente pulsante "◆ App", niente "Attiva Kestra OS Home". Il 2.57 unisce le due cose (PR #122 + #123). In più: l'elenco app con le icone si prepara in sottofondo all'avvio (prima il primo tocco su "◆ App" bloccava la pagina per secondi), e "◆ App" compare anche quando i dati di oggi non sono ancora arrivati (server lento o bloccato). Regola: ogni APK nuovo alza `versionCode`, anche se un'altra PR aperta ha già preso quel numero.
  - **Fila di app sulla Home (26/11 sera, solo web, `sw.js` `v113`).** Alessio: "Kestra OS è praticamente l'applicazione, come interagisco con le app, impostazioni?". Sotto la sfera ora c'è una fila fissa come il dock di una Home vera: le ★ Preferite (scelte nel cassetto), altrimenti Telefono, Messaggi, WhatsApp, browser, Fotocamera, Impostazioni se installate, e "◆ App" per tutte le cartelle. Si carica 1,2 s dopo l'avvio per non bloccare il primo disegno.
  - **Home Kestra OS vera (26/11 sera, solo web, `sw.js` `v114`).** Alessio: "come un sistema operativo normale di Android, le app a schermo in griglia, in alto uno spazio per il cervello e la rete neurale, una riga per scrivere, le informazioni (calorie…) posizionate in modo strategico; quando dico fammi vedere la scheda, i widget si sovrappongono e le app si spostano in modo dinamico; estetica di Kestra". Quando Kestra è l'App Home (o con la spunta in Impostazioni, `localStorage kestra_os_home`) la scheda Kestra diventa: sfera in alto con quattro angoli informativi (calorie con barra, sport, prossimo impegno, rete/progetto attivo; toccarli apre/chiude la scheda), riga per scrivere, pillole rimaste (Video, Analisi, Grafica…), poi la griglia 4 colonne: prima le schede aperte a tutta larghezza (le stesse finestre HUD, da voce o da tocco), poi le app preferite, le cartelle automatiche con 4 icone vere dentro e "◆ Tutte". Le app scivolano al loro nuovo posto (animazione FLIP per `data-kos-key`), le schede nuove entrano con una dissolvenza. Fuori dalla modalità Home resta la vista HUD di prima con la fila di preferite.
  - **Home dallo schizzo di Alessio (26/11 sera, APK 2.58 / vc 60, `sw.js` `v115`).** Alessio ha mandato un disegno: grafo al centro (anche più piccolo), sotto una barra Liquid Glass per scrivere; a sinistra cerchi di caricamento con la percentuale dentro (calorie fuori, proteine e carboidrati negli anelli interni; passi sopra e attività sotto in un emiciclo intorno al cerchio, barrette che crescono); a destra altre due sfere (scelte: prossimo impegno con conto alla rovescia, media kcal 7 giorni con barrette); app intorno senza coprire niente; pagine a destra/sinistra con animazione; tirando su la tendina con tutte le app e la ricerca che chiede anche a Kestra; barra in alto con ora, Wi-Fi, batteria; tutto si sposta. Fatto in `os_mobile.js` `home()`: barra di stato (nuovo `getNetwork` nativo + permesso `ACCESS_NETWORK_STATE`), pagine in `scroll-snap` con effetto cubo sul contenuto interno (`.kos-page-in`: la trasformazione sulla pagina stessa rompeva l'aggancio), pagina 1 = 4 slot in alto, cruscotto (2 cerchi · grafo · 2 cerchi), ultima risposta, barra Liquid Glass (solo invio e chat), schede aperte, 8 slot sotto; pagine seguenti = tutte le app sciolte (20 per pagina). Nella prima pagina le app sono in cartelle per logica, nella tendina libere (niente cartelle). Tenendo premuto 0,5 s si entra in modifica (tremolio), si trascina un'app su un'altra o un cerchio su un altro e si scambiano; disposizione in `localStorage kestra_os_layout_v2`. L'header dell'app sparisce in modalità Home. La finestra "prossimo impegno" non compare doppia.
  - **Più futuristico e in palette (26/11 23:05).** Alessio: "fammelo più futuristico e in palette" + "la barra per scrivere più piccola, lascia lo spazio ai lati". Cerchi ora solo verde neon / viola / lilla: anelli a segmenti staccati con punta luminosa, tacche esterne ogni 6°, arco scanner che gira (6 s), cerchio interno a puntini; niente più giallo/rosa/ciano. Barra Liquid Glass al 74% della larghezza, centrata, più bassa. `sw.js` `v116`, solo web.
  - **Numeri centrati (23:08).** Alessio: "stai attento a centrare e non far uscire i numeri". Il testo dei cerchi ora è disegnato nell'SVG (`txt()`, `text-anchor: middle`, `textLength` se è troppo lungo), quindi scala col cerchio e non esce mai; le etichette sotto vanno su una riga con i puntini. `sw.js` `v117`.

- **Debug con la webcam + file trascinati sulla Barra Start (26/11/2026 sera).** Alessio: "quando c'è il debug registra anche dalla webcam e quando trascino un file sopra alle icone della barra Start si deve aprire, così incollo il file lì dentro".
  - **Webcam nel debug** (`kestra_debug.Webcam`): una foto al secondo in `webcam/` dello zip, mostrata nell'angolo di `guarda.html` allo stesso secondo dello schermo. Windows di solito dà la webcam a un programma solo e Kestra OS la tiene per mani e volto, quindi il debug la chiede prima a Kestra OS (`GET 127.0.0.1:47840/os/webcam.jpg`, risponde solo col debug acceso, se no 403: nessun altro programma può prendersi le immagini); se Kestra OS non c'è la apre lui e ogni 5 s riguarda, così quando Kestra OS parte gliela lascia. Se la visione di Kestra OS era spenta la accende per il debug e la rispegne 15 s dopo l'ultima foto. Senza webcam (Ghideon) lo scrive una volta nella trascrizione e lo schermo si registra lo stesso. `"debug_webcam": false` la spegne.
  - **Trascina sopra l'icona** (`kestra_barra.DragHover`): durante il trascinamento di un file Tk non riceve eventi del mouse, quindi la barra guarda ogni 80 ms il tasto sinistro (`fin.left_button_down`) e il cursore. Se il tasto è giù ma non è stato premuto sulla barra e Windows non sta spostando una finestra (`fin.moving_window`, GUI_INMOVESIZE), 0,45 s fermo sulla stessa icona apre quella finestra (`drop_focus` → `fin.raise_for_drop`: ripristina senza attivare + in cima con TOPMOST/NOTOPMOST; niente Alt finto, che durante il trascinamento cambierebbe in "crea collegamento"). Vale per le icone delle finestre aperte, non per le app del menu Start.

## Debug del PC del 26/11 sera (zip 23:26, portatile MSI)

Il portatile girava ancora col codice di prima di PR #127 (nessuna foto della webcam nello zip): aggiornarlo con `git pull` prima del prossimo debug.

- **Kestra "si ammutoliva"**: "no non ho capito cosa stai facendo, però come ti senti ora?" a conversazione aperta veniva scartata dal filtro (frase lunga → modello → NO). `followupVerdict` ora dà via libera alle domande in seconda persona rivolte a lei (`SECOND_PERSON_RE`: "come ti senti", "stai facendo", "hai capito"...), sempre dopo i filtri di call.
- **Risposte inventate del modello locale**: il ponte verso la RTX 5070 manda solo la frase, senza data, diario né dispositivi. "Come va" → elenco di 40 programmi; "dammi informazioni su oggi" → "Giorno 2023-12-21". Ora le domande sui dati veri (oggi, agenda, allenamento, passi, PC/telefono, apri/cerca...) vanno al cloud (`LOCAL_NEEDS_DATA_RE`), e `localReplyLooksWrong` scarta una risposta locale con una data di un altro anno non chiesta o un elenco lunghissimo (anche quando il locale fa solo da "voce" all'esito del cloud).
- **Automatismo "apri su PC"**: era stato salvato col servizio "apri" (passi: Orologio + cronometro) e partiva a ogni "apri ...". `canonicalService` salta verbi e articoli, `isSaneSkill` rifiuta i servizi generici (`isGenericService`): gli automatismi così salvati restano ma non partono più.
- **"Aprimi Chrome su PC Gideon"** apriva Chrome sul portatile: `namedDesktop` riconosce anche il nome detto male (senza h e doppie, o una lettera di differenza nei nomi lunghi).
- **"Apri Prime Video" senza "Kestra"**: detto 4 volte, sempre "Comando non riconosciuto" (i video sono di Kestra, non del PC). Ora `kestra_ascolto.kestra_request` lo manda a Kestra anche senza nome (Prime Video, Netflix, YouTube, Disney+, Crunchyroll, Twitch, Spotify); "apri per invidio" = Prime Video.
- **Chrome chiedeva "Chi usa Chrome?" a ogni apertura**: Kestra OS lo apre col profilo (`chrome_profile` del config, se no l'ultimo usato, se no Default).
- **Mani**:
  - *Scorrimento*: il joystick ("sposta e tieni") era "scomodissimo". Di base ora la pagina scorre mentre muovi la mano con due dita alzate e si ferma quando ti fermi (mano giù = giù). Le due dita che "sfarfallano" con la mano inclinata non interrompono per 0,3 s. Il joystick resta con `os_calib.scorri = "joystick"`.
  - *Scatto = pulizia*: mano aperta che scatta veloce DI LATO sopra una finestra o una cartella la chiude (`flick` → `_flick_close`; `os_scatto`: "chiudi"/"riduci"; `os_calib.scatto = false` lo spegne). In giù non vale, così abbassare il braccio non chiude niente.
  - *Solo guardando lo schermo*: mentre ci sono mani, YuNet controlla ogni 0,25 s se il volto guarda la webcam (naso rispetto a occhi e bocca, `kestra_visione.facing`). Guardando altrove per più di 0,7 s le mani si fermano. Se la webcam non vede volti da un minuto il controllo si sospende. `os_mani_sguardo: false` lo spegne.

## 2026-11-27 · Modalità sonno con un pulsante, su telefono e PC

Alessio: "per fare dormire Kestra deve funzionare anche sul telefono e sul PC, serve un pulsante da schiacciare". Prima il sonno esisteva solo sul PC, a voce, e solo dentro l'ascolto del PC.
- **Lo stato sta sul server** (`server/src/sonno.js`, kv `sonno` = `{ on, at, by }`, scritto solo quando cambia). `GET/POST /api/sonno` (`{ on: true|false, by }`); lo stato è anche in `/api/state` e nella risposta del battito dei dispositivi. Il POST chiama `markActive`, così il PC chiede ogni 2 s e se ne accorge subito.
- **Telefono:** con Kestra addormentata `/api/voice/claim` risponde `granted: false, reason: 'dorme'` a tutti, quindi il telefono non risponde al nome **già con l'APK di adesso** (nessun APK nuovo). Il tocco diretto sul pulsante del microfono nell'app resta un gesto voluto e funziona.
- **Pulsante ☾ Dormi / ☀ Sveglia** nel dock sopra la sfera della web app (telefono e HUD del PC). Si aggiorna ogni 30 s ad app aperta (`GET /api/sonno`, zero scritture) per i cambi fatti dal PC.
- **Barra Start del PC** (`kestra_barra.py`): pillola ☾ DORMI / ☀ SVEGLIA accanto allo stato della voce; manda `sonno:on|off` al socket del demone (127.0.0.1:47621). Lo stato della voce mostra anche ☾ DORME.
- **Demone del PC** (`jarvis_desktop.py`, `sonno_*`): applica lo stato del server arrivato col battito (`Listener.set_sleep(..., notify=False)` o, ad ascolto spento, il file `kestra_dorme.flag`). I cambi fatti sul PC (voce, battimani + "Kestra, svegliati", Ctrl+Alt+K, pulsante della barra) vanno al server con `Listener(on_sleep=...)`; se il server non risponde si riprova al battito dopo, e intanto il battito non riporta lo stato vecchio.
- **In chat** (scritta o detta al telefono) "Kestra, vai a dormire" / "dormi" / "buonanotte" addormenta senza modello; "svegliati" / "torna al lavoro" sveglia solo se dorme (altrimenti "buongiorno" resta un saluto normale).
- **Cambia una regola del 25/11:** riavviare il programma del PC non sveglia più Kestra se dorme per tutti (il PC segue il server). Per svegliarla adesso c'è il pulsante ☀, oltre a battimani + "Kestra, svegliati" e Ctrl+Alt+K.
- Test: `server/test/sonno.test.js`, `desktop/test_ascolto.py` (`test_sonno_condiviso_avvisa_solo_i_cambi_fatti_qui`). `sw.js` `v118`.

## 2026-11-27 · Kestra OS Mobile: estetica Liquid Glass, sfera persistente, tendina da tutta la Home e ricerca app nella barra principale (`sw.js` `v119`)
Alessio: "nella kestra os per il telefono migliora l'estetica in generale, quando alzo su la tendina nella finestra principale si apre tutte le app non solo toccando in basso, la sfera di Kestra ci sia sempre a ogni scorrimento e posso cercare le app anche dalla barra di ricerca principale di Kestra". Solo web (`web/os_mobile.js`, `web/sw.js`), nessun APK nuovo.
- **Estetica Liquid Glass coerente con l'app:** barra di stato con pillole vitree e indicatore vocale pulsante; icone app e cartelle sulla Home con contenitori arrotondati vitrei e riflesso superiore; cerchi HUD più profondi con bordo luminoso; cassetto App (`#kos-drawer`) ridisegnato con vetro sfocato, animazione di salita fluida, maniglia superiore per tirare giù e chiudere, ricerca a capsula e tile arrotondati (via i vecchi `clip-path` spigolosi).
- **Sfera di Kestra sempre presente a ogni scorrimento (`.kos-orb-layer`):** la sfera 3D non sta più dentro la prima pagina ma in un livello persistente sopra le pagine. Su Pagina 1 si allinea al centro del cruscotto tra i 4 cerchi HUD (e si ferma in alto senza uscire dallo schermo se la pagina scorre in verticale); scorrendo verso Pagina 2+ scivola fluida nella corona superiore centrata (`scale 0.76`) con uno spaziatore dedicato sopra le icone così resta sempre visibile, viva e mai coperta.
- **Tendina Tutte le app da tutta la Home:** il gesto verso l'alto apre il cassetto da qualsiasi punto della finestra principale (fuori da finestre HUD aperte e campo di testo), con sollevamento visivo della maniglia durante il trascinamento; tirando giù in cima al cassetto si richiude.
- **Ricerca app nella barra principale Liquid Glass (`.kos-quick-apps`):** scrivendo nella barra `"Cerca app o chiedi a Kestra…"` compaiono subito sotto le app installate ordinate per pertinenza (tocco = apre l'app e svuota il campo) più il pulsante rapido per inviare la frase a Kestra (Invio/freccia continuano a mandare a Kestra).
- **Ottimizzazione fluidità anti-glitch su Android WebView (`sw.js` `v120`):** rimossi tutti i `backdrop-filter: blur(...)` e `filter: drop-shadow(...)` per-elemento (sostituiti da gradienti scuri vitrei e 2 soli `<path>`/`<circle>` tratteggiati per cerchio HUD → ~95% nodi SVG e filtri in meno), sostituito il `perspective/rotateY` 3D nello scroll con transizione 2D leggera + throttle `requestAnimationFrame`, `contain: layout style paint` su pagine/tile/cerchi, e sfera nascosta mentre è aperto il cassetto App.

## Debug del PC del 27/11 sera (zip 18:48, portatile MSI, con la webcam)

Le 423 foto della webcam sono state ripassate con MediaPipe e YuNet nel cloud per vedere cosa faceva davvero la mano.
- **"Vedete, lo prendo come pugno"** (selezione presa come presa): piegando l'indice il pollice ci si appoggia sopra e per un attimo sembrava un *pizzico*; dal pizzico al pugno la "forma di prima" non era più "punta" e la pressione diventava una presa. Ora con l'indice piegato non è mai un pizzico e il pizzico non cancella la forma di prima. La tenuta per selezionare torna a **0,5 s** ("devo stare fermo così sopra quello per mezzo secondo, un po' di più"), 1,2 s per aprire; si regola con `os_calib.tieni` (0,2-1,5 s).
- **"Chiude la roba, non fa la rotellina"**: la V era riconosciuta male (anulare e mignolo mezzi su = "altro") e la mano chiusa che scendeva prendeva la finestra e la lanciava fuori, chiudendola. Ora: V tollerante; partito lo scorrimento continua anche a mano aperta o con le dita che cambiano ("la mano può essere così o così"); niente scatto-chiudi per 0,8 s dopo lo scorrimento; una finestra lasciata andare si chiude solo se lanciata **di lato** (in giù/su si posa e scivola).
- **19 "Mani in pausa: non stai guardando lo schermo"** mentre guardava lo schermo (417 foto su 422 col volto verso lo schermo): il controllo dello sguardo partiva solo dopo il primo fotogramma con la mano. Ora si controlla sempre (ogni 0,25 s) e un'occhiata altrove è tollerata 1,5 s.
- **Voce**: "Ferma de bag" e "Chiudi i debugg" chiudono il debug; col debug acceso una frase corta col "debug" e il verbo storpiato lo chiude (se il verbo è di avvio dice che è già acceso). "Clicchiamo su crom" / "clicca su X" = apri X.
- **Account di Chrome** (Alessio: "cercando Google da Start non mi dà la selezione degli account, mi apre direttamente con l'accesso"): dal menu Start e dalle cartelle del desktop, se Chrome ha più account, Kestra OS mostra prima "Con quale account apro Chrome?" (l'ultimo usato in cima, Invio = quello) e apre Chrome con `--profile-directory` del scelto. Chrome non ha un comando per mostrare il suo "Chi usa Chrome?" quando è già aperto, quindi la scelta la fa Kestra. A voce ("apri Chrome") apre ancora l'ultimo usato, senza domande (la richiesta del 26/11).
- **"Mi risponde con quella, non con il server"**: le risposte erano di `gemini-flash-lite`, cioè il server locale (RTX) non rispondeva in quel momento (PC spento, brain_server fermo o in pausa per un errore). Non è un errore del codice del portatile.

## 2026-11-27 · Sfera 3D olografica con matrice di circuiti stampati PCB e piena KESTRA_PALETTE (`web/orb.js`, `sw.js` `v122`)
Alessio: "per la sfera fammi delle prove cercando di simulare questa estetica... invece che quelle scale mettici i circuiti stampati dei nodi... applicalo alla sfera già esistente la variante 2 con tutta la palette". Solo web, nessun APK nuovo.
- **Matrice PCB olografica 3D (`buildPcbMatrix`, `globalCompositeOperation = 'lighter'`):** 3 gusci concentrici di bus paralleli a 1–3 piste curve con gomiti a 45°/90°, salti di layer ("via"), piazzole luminose e impulsi elettrici in corsa, colorati con **tutta la `KESTRA_PALETTE`** (tutti i 10 colori del personaggio Kestra) usando sprite di bagliore pre-calcolati (`makeGlowSprite`, zero allocazioni per frame).
- **Anelli giroscopici e nucleo incandescente (`GYRO_RINGS`):** 4 anelli plasma inclinati in contro-rotazione attorno a un nucleo volumetrico bianco-tinto guidato dall'umore live (`tintAt(0)`), con iride ellittica orbitante, equalizzatore digitale (parla/ascolta) e onde d'urto olografiche su tocco/highlight/voce.
- **Nuvola di scintille volumetriche + interazione fluida:** 150 scintille in `KESTRA_PALETTE` + umore (scalate automaticamente in `compact` e azzerate in `KESTRA_CALM` a riposo per non pesare sulla GPU di Kestra OS), trascinamento col dito/mouse per ruotare liberamente la sfera 3D, tocco rapido per aprire i rami reali di `/api/graph` con zoom e tutte le piste PCB, sinapsi, scansioni e pannelli mantenuti.

## Livello grafico: Kestra sceglie da sola la grafica giusta (27/11/2026)

Alessio: "deve essere una cosa generale: se chiedo personaggi di una serie mi dai le foto con i link sotto, se chiedo come sono andato questo mese mi fai l'istogramma, se chiedo che problemi ha il robottino mi fai il disegnino con la parte che non va". Chat reale: cast inventato (John Doe, Jane Roe) e "scheda completa con foto" senza foto.

- **`server/src/grafica.js`**: `visualIntent(frase)` decide il tipo: `entity` (persone, serie, posti, gruppi, argomenti), `data` (i dati del diario: calorie, peso, passi, allenamenti, macro), `diagram` (com'è fatto, che problema ha, come funziona).
- **Argomenti → `page`**, costruita dal server SOLO da fonti vere: voce di Wikipedia (it, poi en; scartata se non parla del soggetto, `relevant`), dati da Wikidata (rete, date, stagioni, nascita, popolazione...), sezioni con foto e link sotto ogni voce (cast con il personaggio, componenti, autori, figli, opere...), cast anche dal testo "X, interpretato da Y". "foto di X" aggiunge una galleria da Wikimedia Commons. Il modello riceve la pagina come contesto (`pageBlock`): usa solo quei nomi e non aggiunge un altro `show`. Niente voce affidabile → nessuna pagina e regola "non dire di aver mostrato schede o foto".
- **Dati personali → `bars`/`line`/`pie`** calcolati dal diario (`dataVisual`), mai dal modello; oltre 14 giorni si raggruppa per settimana.
- **Schemi → `diagram`**: il modello manda le parti (x, y, stato ok/warn/bad/info, nota) e i collegamenti; `visual.js` lo disegna (sagoma robot/pc/auto/corpo, parte guasta che lampeggia, note ordinate per gravità).
- **Nuovi kind in `visual.js`**: `page`, `gallery`, `timeline`, `diagram` (le sezioni di una pagina riusano anche bars/line/pie). Le foto che non si caricano diventano iniziali, mai immagini finte. I link si aprono fuori (`window.kestraOpenLink`: browser del telefono, del PC dall'HUD). Funziona in app, finestra sopra le app (non toccabile: mostra l'inizio) e HUD del PC (finestrella 120 s).
- **Onestà**: `honestVisualReply` corregge "ecco la scheda/le foto" se a schermo non c'è niente o non ci sono foto. Con una grafica da costruire il tunnel del modello locale non risponde da solo (non sa fare grafiche).
- Anteprima con dati veri: `.github/workflows/anteprima-grafica.yml` (release `anteprima-grafica`), perché il server di sviluppo non raggiunge Wikipedia.

## Busto di Kestra: il disegno di Alessio con le luci del video (28/11/2026)
Alessio ha mandato un video di riferimento (busto fatto di linee di livello blu al neon, volto che brucia d'ambra da dentro, capelli di particelle, anelli quando parla) e ha chiesto lo stesso stile per Kestra. Prima prova (figura 3D inventata con le sue fattezze): bocciata. Ha precisato: "deve essere il mio disegno reso così", **mezzo busto frontale**, che non si gira (al massimo si sposta un poco).
- `web/kestra-busto-mappa.png` (359x396) viene dalla vista "front with cape" della scheda del personaggio (upload del 24/11, ritaglio 654x720 a 3x, scontornato con grabCut). Rosso = chiaroscuro, verde = tratto a china (blackhat), blu = zona x20 (1 pelle, 2 capelli petrolio, 3 capelli viola, 4 maglia, 5 mantello, 6 armatura, 7 bende, 8 cuoio/altro), alfa = sagoma. Per rifarla da un altro disegno basta lo stesso schema.
- `web/busto.js` (`createBusto()`, stesse funzioni della sfera): ogni zona diventa linee orizzontali al neon piegate dal chiaroscuro (pelle ambra, maglia blu, mantello viola, armatura acciaio); i tratti a china sono punti di luce (si riconosce il disegno); i capelli sono particelle coi colori delle ciocche e qualcuna si stacca e sale. Punti fissi (volto, bocca, occhi, collo) in pixel del ritaglio x0,55.
- Movimenti solo piccoli: respiro, palpebre, inclinazione lieve in ascolto, bocca e linee del volto che vibrano parlando, anelli verso di lei in ascolto e da lei quando parla, capelli agitati e scintille quando pensa; trascinarla la sposta di pochi pixel e torna; tocco = cenno di saluto. Umore = colore del volto e degli anelli.
- Bloom economico, qualità adattiva (`window.KESTRA_BUSTO_Q` la fissa per le prove).
- Scelta in Altro › Impostazioni › "Volto di Kestra" (localStorage `kestra_volto`: `busto` di base, `sfera`) e pulsante ◎ SFERA / ◇ KESTRA sulla scena. Sfera, overlay e HUD del PC non toccati. Sostituisce l'ologramma a corpo intero (PR #89, mai unita).
- **Ritocchi (28/11/2026, Alessio: "quasi perfetto")**: occhi vivi (l'iride si sposta dentro l'apertura degli occhi del disegno, `EYES`): su Kestra OS segue il volto dalla webcam (`kestra_visione.gaze_point`, ~5 volte al secondo solo posizione e niente riconoscimento → `KOS.gaze` → `postMessage({kestraOS:'gaze'})` all'app nell'iframe → `busto.look(x, y)`). Altrove segue mouse o dito, altrimenti fa occhiate a caso. Base tagliata a **sfera** (`SPHERE`) col bordo luminoso e testa intera (sopra la riga `SPHERE.from` non si taglia). **Rossetto verde** (`LIPS`). **Mantello più viola**. **Tolti gli anelli** "eco": quando parla si muovono solo la bocca e le linee del volto.

## Esecutore affidabile: quello che chiedi si fa, non si chiede scusa (28/11/2026)

Alessio, dopo la sera del 27/11: "se non lo fa non me lo deve dire, lo deve fare. Devo essere sicuro al 95% che quando gli dico una cosa la fa, senza ricontrollare". Quella sera il manzo (150 g) e la Milka risultavano "aggiunti" ma non erano nel diario, la Milka è finita nella lista della spesa, un pasto è stato letto come JSON grezzo, e le calorie rimaste erano sbagliate. Cause trovate:

- Con il PC acceso rispondeva **solo il modello locale** (regola del 26/11), anche per le azioni e anche per il secondo tentativo del controllo d'onestà: il locale risponde bene a parole ma non mette le azioni nel JSON.
- Il ponte `/api/core/chat` prendeva anche frasi sul cibo senza la parola "calorie" ("cioccolato", "150gr di manzo"): risposta senza diario e senza azioni.
- `CLAIM_WORDS` non vedeva "Aggiunta 150 g…" (participio a inizio frase) né "Inserisco…": nessun controllo.
- `{"add_meal":{...}}` senza `reply` non era capito come azione.
- 150 g di manzo a 120 kcal: valori del modello accettati perché coerenti con i suoi macro.

Scelte (`server/src/esecutore.js`, generale, non solo per i pasti):

1. **Intento senza modelli** (`intentOf`): verbi del fare (aggiungi, segna, registra, togli, correggi, ricalcola, crea, imposta, ricordami…), "ho mangiato", "150gr di X" detto da solo. Tipo: diario, sport, peso, spesa, agenda, nota, memoria, generico. "Fallo", "perché non lo fai", "non l'hai segnato", "no, al cibo di oggi", "Aggiungi al diario di oggi" riprendono la richiesta di prima. Le domande non sono azioni. Apri/chiama/manda/PC restano alle reti dei dispositivi.
2. **Le azioni vanno ai modelli cloud** (`cloudOnly`), mai al locale né al ponte; il locale resta per la conversazione. Anche le domande sulla dieta non passano dal ponte. La "voce" locale non riformula l'esito di un'azione verificata. Questo cambia la regola "solo locale" del 26/11 per le richieste di fare.
3. **Verifica dell'effetto** (`fulfilled`): conta solo l'azione del tipo giusto applicata davvero (il pasto nel diario, non nella spesa). Un pasto finito nella spesa viene tolto da lì.
4. **Si riprova da soli**: dopo il controllo d'onestà, fino a 2 tentativi con altri modelli cloud (`avoid`), tier smart, temperatura 0,2 e `EXEC_PROMPT` ("FALLO ADESSO", con lo schema dell'azione). Poi, per i pasti, il server segna da solo (`mealFallback`: grammi dalla frase, kcal da `foods.js` o dal "X kcal per 100" detto dal Capo).
5. **Solo se manca davvero un dato** una domanda precisa ("non l'ho ancora segnato: quante kcal ha per 100 g?"). La richiesta resta aperta (kv `intentoAperto`, 30 min): la risposta ("450 kcal per 100 g") o "fallo" la completano senza ripetere.
6. Dopo un pasto chiesto si dicono sempre i totali veri dal diario. Kcal lontane più del 50% dalla tabella per quei grammi vengono rifatte (`normalizeMealItem`). Aggiunta la Milka/cioccolato al latte a `foods.js`.

Test: `server/test/esecutore.test.js`, con le frasi vere del 27/11.

**Prossimo dominio: email e contratti.** Stesso schema: intento → modello affidabile → verifica leggendo lo stato (bozza creata, etichetta messa, contratto trovato) → riprova. Leggere, ordinare, riassumere e preparare bozze si fa da sola; **inviare** (mail, messaggi, pagamenti, firme) chiede sempre il sì, perché non si annulla. Serve prima il collegamento agli account (PR #36, non unita).

## Montaggio video con più agenti (28/11/2026)

Alessio: "il montaggio video, tipo vedo che tu oppure Gemini utilizza un qualsiasi editor e ci sono molti agenti che lavorano in contemporanea sull'editing, con visione dello schermo". Poi il video va pubblicato col flusso social, sempre dopo il suo sì.

**Scelta: un tavolo di montaggio di agenti sul PC (`desktop/kestra_montaggio.py`), con ffmpeg come "editor".** Il piano è una timeline vera (tagli, b-roll, testi, musica), ma la rende il codice invece di un editor comandato a clic: è veloce, ripetibile, usa la GPU NVIDIA (h264_nvenc, con riserva su CPU) e non si rompe quando un programma cambia schermata. La "vista" serve dove conta: un revisore guarda il video finito.

- **Fase 1, in parallelo:** VISTA (una per video: cambi di scena, tratti neri), ASCOLTO (una per video: parole con i tempi da Groq Whisper via `/api/montaggio/trascrivi`, a pezzi da 10 minuti; riserva faster-whisper se già installato, modelli in `<dati>\modelli`; riserva copione `video.txt` accanto al video), MUSICA (brani in `E:\kestra_data\musica`), B-ROLL (`E:\kestra_data\broll`).
- **Fase 2, REGISTA** (`/api/montaggio/agente` ruolo regista, modelli forti, solo cloud come in `esecutore.js`): tagli, gancio, musica, b-roll, sottotitoli, descrizione del post. Riceve anche la proposta automatica (via le pause). Il piano viene ripulito sul server (`cleanPiano`) e ricontrollato sul PC sui file veri (`controlla_piano`). Senza server: piano automatico.
- **Fase 3, in parallelo:** SOTTOTITOLI parola per parola (quella detta si accende di verde Kestra), GRAFICA (gancio in alto nei primi 2,6 s, box viola), MUSICA (volume, si abbassa da sola sotto la voce con `sidechaincompress`; se la cartella è vuota una base generata).
- **Fase 4, MONTATORE:** verticale 9:16 con sfondo sfocato per le riprese orizzontali (o "riempi" se il formato è simile), micro-dissolvenze audio a ogni taglio, loudness -14 LUFS da social.
- **Fase 5, in parallelo:** REVISORE TECNICO (durata, tratti neri, silenzi lunghi, LUFS) e REVISORE VISIVO (`/api/montaggio/agente` ruolo revisore, modello con la vista sul foglio dei fotogrammi: gancio + centro di ogni taglio). Le correzioni tornano al piano (vocabolario fisso: sottotitoli, gancio, inquadratura, rimuovi_clip, musica, taglia, copri) e il montatore rifà il render, al massimo 2 giri in più. Uno schermo nero **mentre si parla** non si taglia (si perderebbe la voce): si copre col b-roll.
- **Fase 6, consegna:** `finale.mp4`, `copertina.jpg`, `piano.json`, `rapporto.md`, `stato.json` (chi ha lavorato e quando) in `E:\kestra_data\montaggio\lavori\<data>`. Il PC apre il video; il server mette nella posta "è pronto, vuoi che lo pubblichi?".

**Mai su C:.** Cartella dati: `kestra_data` in `config.local.json`, altrimenti `E:\kestra_data`, poi `D:\kestra_data`; C: rifiutato. TMP/TEMP/HF_HOME dei programmi lanciati puntano lì. ffmpeg, se manca, si scarica una volta in `<dati>\strumenti\ffmpeg`.

**Da Kestra:** "montami un video per TikTok di 30 secondi" → riflesso a zero token (`montaggio.richiesta`) → comando `montaggio` al PC. Video da `<dati>\montaggio\da_montare`, da una cartella detta nella frase, o gli ultimi 3 della cartella Video (leggere da C: va bene). Il modello può usare anche `pc_action {kind:"montaggio"}`. Stato: `GET /api/montaggio` (kv `montaggio`, una scrittura per fase).

**Pubblicazione, sempre col sì:** "pubblicalo su TikTok" (o "pubblicalo" → "Dove?" → "su TikTok") entro 24 ore dal video pronto → comando `montaggio_pubblica` → l'agente del PC apre la pagina di caricamento nel browser, sceglie il file, incolla la descrizione dal piano e chiede conferma prima di Pubblica. Il flusso dal telefono (Monomythos, `SocialPoster`) resta per i post di Centro social.

Limiti noti: mai provato sul PC vero; il regista e il revisore visivo sono provati solo con modelli finti (test), l'anteprima del 28/11 è stata fatta senza server (piano automatico, copione al posto della trascrizione). Il caricamento dal browser dipende dalle pagine di TikTok/Instagram/YouTube. Prossimi passi possibili: esportare il piano come progetto per un editor vero (Shotcut/DaVinci) per ritoccarlo a mano, e i brani/b-roll scelti da internet solo con licenza libera.

Test: `server/test/montaggio.test.js`, `desktop/test_montaggio.py` (la prova completa monta davvero due video finti con ffmpeg).

## Modelli che si bloccavano: limiti veri di Gemini e catalogo pulito (28/11/2026)

Diagnosi dal PC del Capo (`/api/models`) e dalle schermate di AI Studio: oggi rispondevano solo Cerebras gpt-oss-120b, Cerebras Qwen e Groq Qwen.
- **Gemini Flash (3.8 e 3.6) gratis: 5 richieste al minuto e 20 al giorno**, non 10 e 250 come nel catalogo. Kestra li superava ogni giorno (23-32) e prendeva 429 a raffica. Ora il catalogo ha i numeri veri. Il router li lascia a 16 al giorno e poi passa ai Lite (15/min), a Cerebras e a Groq.
- Quota **del giorno** finita (429 con "PerDay"): il modello resta fermo fino all'azzeramento di Google (mezzanotte del Pacifico ≈ 08:00 UTC), non qualche minuto.
- Tolti (`RETIRED_MODELS`, spariscono anche da un elenco personalizzato salvato):
  - gli alias `gemini-flash-latest` e `flash-lite-latest`, che hanno la stessa quota del modello vero;
  - `gemini-3.1-pro-preview`, che il piano gratis non copre;
  - Groq muse-spark, che non c'è più per questo account;
  - SambaNova e DeepSeek, che chiedono un pagamento;
  - Mistral, che non ha più API gratis.
- I limiti del catalogo vincono anche sugli elenchi personalizzati salvati.
- Groq (6-7.500 token al minuto) con prompt da circa 5.000 token dava "Request too large": resta riserva, non prima scelta (penalità di rank, più forte sui ragionamenti).
- `/api/models` mostra 150 eventi (prima 40), per vedere giorni interi.
- Da fare dal Capo: nuovo `GITHUB_MODELS_TOKEN` (fine-grained, Account permissions › Models: Read-only).
- Da fare dopo: il prompt medio è di circa 4.800 token in entrata per 95 in uscita (17,9 M token in 28 giorni). Accorciarlo fa durare di più tutti i provider.

Test: `server/test/limiti_gemini.test.js`.

## Verso l'8: agente del PC, TV e cervello locale (28/11/2026)

Alessio ha chiesto un voto onesto (telefono 6, PC 4,5) e poi "almeno 8, puntando al 10". Primo passo, dalle chat vere:
- **Agente del PC**: "fammi vedere come lavora la gpu" finiva in "Non ho capito come proseguire su questa finestra". Ora `pc_agent.parseMove` capisce le mosse scritte con altre parole (`action`/`azione`, `press`, `apri`, `element`, JSON dentro ```json```), e prima di arrendersi riprova una volta con un modello più forte e il promemoria del formato; se ancora niente, prima guarda lo schermo (`look`). `ctrl+shift+esc` diventa "apri Gestione attività"; nel prompt c'è come vedere GPU/CPU (scheda Prestazioni). Le risposte illeggibili finiscono negli eventi (`pc.step mossa illeggibile`).
- **TV**: senza video sul telefono, una frase lunga (10+ parole) che non è una richiesta, detta subito dopo il nome, passa dal filtro TV del modello. Le frasi corte restano libere (decisione del 20/11). Saluti dei video ("grazie a tutti per avermi seguito", "iscriviti al canale") a conversazione aperta = non per Kestra.
- **Cervello locale**: durante l'addestramento LoRA il supervisore lo riaccendeva subito e si spegneva sulla GPU occupata (log 28/11 11:37). Ora c'è il lucchetto `E:\kestra_data\addestramento.lock` (lo scrivono i .bat e `lora_trainer`): il supervisore aspetta, poi lo riaccende lui; i .bat lo avviano solo se il supervisore non c'è.
## Posta, agende e documenti collegati (19/11/2026)
- Alessio vuole che Kestra acceda direttamente alle sue app: Outlook delle università di Udine e Klagenfurt, più
  account Gmail (gratuiti e privati), l'agenda Google condivisa con la famiglia, i documenti.
- **Scelta:** API ufficiali invece di far aprire Outlook/Google sul PC o sul telefono. Prima la richiesta
  "collegati alle mie email" faceva partire l'automatismo "google su PC" e non leggeva nulla. Le API ufficiali sono
  gratuite, veloci e restituiscono dati veri che si possono verificare.
- `server/src/accounts.js`: Google (Gmail, Calendar, Drive) e Microsoft Graph (Outlook, calendario, OneDrive) con
  OAuth; i refresh token stanno nella tabella `accounts`, cifrati con AES-GCM (`ACCOUNTS_KEY`). I token brevi
  restano in memoria: nessuna scrittura a ogni richiesta (regola del limite di scritture). Fanno eccezione i
  refresh token Microsoft, che cambiano a ogni rinnovo, quindi al massimo una scrittura all'ora.
- Ritorno dal login su `/oauth/<servizio>/callback`, senza token di Kestra: lo protegge uno `state` monouso valido
  15 minuti (kv `oauthStates`). Il login si apre nel browser esterno, perché Google blocca il login dentro le
  WebView.
- **Lettura**: azioni `mail_search`, `mail_read`, `calendar_list`, `docs_search`, `doc_read`, con un secondo
  giro del modello come per `web_search`. Se la domanda è chiaramente su posta o agenda, i dati vengono letti
  subito (`prefetch`), con un giro di modello in meno.
- **Scrittura**: `mail_send` e `event_add` non partono mai subito. Vanno in kv `accountPending` (10 minuti) e la
  risposta ripete i dettagli e chiede "Confermi?". Solo "sì" li esegue e la risposta riporta l'esito vero
  dell'API; "no" annulla. Kestra non elimina e non sposta mai le mail.
- Le domande su posta, agenda e documenti saltano Jarvis Core e gli automatismi del telefono e del PC, quando c'è
  almeno un account collegato o la frase chiede di collegarne uno.
- Dati minimi al modello: anteprime di 180 caratteri, testo intero solo su richiesta; codici di verifica, numeri
  di carta e IBAN mascherati (`scrub`).
- Gli account delle università possono richiedere l'approvazione dell'amministratore. Come ripiego c'è un
  calendario `.ics` pubblicato da Outlook, in sola lettura, con ripetizioni giornaliere e settimanali.
- Schermata: Impostazioni › Account (`viewAccounts` in `web/app.js`). Non serve un nuovo APK.

## Posta e messaggi gestiti da Kestra, avvisi imprevisti (28/11/2026)
Alessio: "mi legge, mi dà il riassunto, poi gli dico rispondi; se sono cose semplici e ha il mio contesto risponde da sola, ma bene. E si attiva da sola: battito troppo veloce, PC che smette di funzionare". Scelta sulle mail: **tutti e due** i modi.
- **Collegamento diretto** (PR #36 del 19/11, ora unito qui): `server/src/accounts.js`, Gmail/Calendar/Drive e Outlook/OneDrive via OAuth, invio e eventi solo dopo il "sì". Servono i segreti di `docs/ACCOUNT.md`. Le istruzioni delle azioni mail entrano nel prompt solo quando si parla di posta (il nucleo restava troppo lungo per i modelli piccoli).
- **Dal telefono** (`server/src/smistamento.js`): ogni messaggio/mail nuova di una persona (dalle notifiche, niente promo né codici) la smista un modello veloce in background. Importante (tirocinio, università, aziende, soldi, urgenze) → avviso subito con riassunto e risposta proposta (kv `rispostaProposta`, 3 ore); al "rispondi" il phone_task è già approvato (kv `risposteAutorizzate`, 30 min, letto da `phone.step`), il telefono non richiede conferma. Semplice (saluti, grazie, conferme) di una persona che ha già scritto almeno due volte → risponde da sola e lo dice. Mai da sola: mail, gruppi, sconosciuti, lavoro/tirocinio/università, soldi, orari, appuntamenti, dati (`NEVER_ALONE`). Impostazione in Iniziativa: "Rispondi da sola ai messaggi semplici" (`autoReplies`, default acceso).
- **Battito** (`server/src/salute.js`): ingresso unico `POST /api/salute {source, samples:[{at,bpm}], activity?}` per Health Connect, orologio Wear OS, sensore ESP32. Alto (≥120) o molto alto (≥150) da fermo per 10 minuti, o basso (<40) → avviso urgente anche di notte, con possibili cause e quando chiamare il 112, mai una diagnosi. Alessio non ha ancora un orologio: manca solo il lettore Health Connect nell'app Android (prossimo APK).
- **Salute del PC** (`desktop/kestra_salute_pc.py` + `server/src/pc_salute.js`): nel battito del PC disco libero su C:, temperatura GPU (nvidia-smi) e, una volta dopo l'avvio, il motivo dell'ultimo spegnimento dal Registro eventi (41 Kernel-Power, 6008, 1001 schermata blu; 1074 = normale, niente avviso). Avvisi: C: sotto 5 GB, GPU ≥87°, riacceso dopo uno spegnimento imprevisto, PC muto mentre Kestra ci stava lavorando. Spegnerlo dal menu Start non fa scattare niente.

## 2026-11-28 · Ristrutturazione layout telefono (`web/os_mobile.js`, `web/app.js`, `web/style.css`, `sw.js` `v129`)
Alessio (schizzo su carta): togliere la barra info generale in alto, spostare le sezioni (`Kestra`, `Oggi`, `Progetti`, `Altro`) in cima, aprire la ricerca app sopra la barra di scrittura quando si apre la tastiera e mostrare le prime 4 app più utilizzate sotto la barra di scrittura e in cima al cassetto `Tutte le app`. Solo web, nessun APK nuovo.
- **Testata pulita e tab in alto:** rimosse `header.top` (su telefono) e `kos-status` (in Home), spostata `nav.tabs` in cima allo schermo con indicatore di ascolto discreto sull'icona `Kestra`; `fit()` usa `window.visualViewport` e non sottrae più la barra quando è in alto.
- **Ricerca sopra la barra a tastiera aperta (`.kos-kbd-open`):** toccando la barra di scrittura la finestra di ricerca si apre immediatamente sopra la barra (con le 4 app più usate a campo vuoto e risultati live + "Chiedi a Kestra" digitando), la barra resta ancorata sopra la tastiera senza perdere il fuoco del `textarea` e la sfera `PRONTO` rimane visibile sopra la ricerca.
- **Prime 4 app più usate (`kestra_os_app_usage`):** conteggio locale in `localStorage` aggiornato a ogni apertura (anche da comando vocale `open_app`), mostrato come prima fila di 4 icone sotto la barra di scrittura in Home e nella sezione `⚡ Più usate` in cima al cassetto `Tutte le app` (con ripiego sulle preferite finché non ci sono ancora aperture).

## Una frase, una risposta (29/11/2026)
Il 28/11 alle 11:08 "i piani di oggi" ha avuto 4 risposte: la frase arrivava da telefono e PC insieme, e Alessio la ripeteva mentre Kestra pensava. Ora (server/src/doppioni.js, solo per la voce) le copie arrivate mentre la prima sta ancora rispondendo restano in silenzio, e anche la stessa frase sentita da un altro dispositivo nei 15 secondi dopo la risposta. Una frase con una parola in più ("aggiungi pasta" → "aggiungi pasta e pollo") passa sempre, e anche la stessa frase ripetuta allo stesso dispositivo dopo la risposta. In /api/sync un messaggio rimandato dal telefono che il server aveva già ricevuto (stesso testo, ±10 minuti) non si rifà più: prima compariva due volte, la seconda con "(Messaggio del Capo... scritto mentre il server non rispondeva)".

## Missioni a ciclo chiuso, Playbook vivo e Kestra Bridge Chrome (29/11/2026)
Alessio vuole un sistema autonomo *goal-driven* scalabile a qualsiasi progetto, partendo da **Monomythos** (leggere l'andamento reale dei video, capire cosa non rende e modificare i prossimi video di conseguenza), superando i blocchi di Meta Developers ("dispositivo non usato abbastanza") e il limite di sole bozze delle API TikTok.
- **Motore Missioni generico (`server/src/missioni.js`, kv `missioni`):**
  - *Passo 0:* prompt operativo snello (`<1.500` token) separato dalla chat generale.
  - *Strato 2:* contratto unico `normalizeToolResult` (`{ ok, effect, evidence, retryable }`), idempotenza via `runKey` e guardrail sulle azioni irreversibili (senza `confirmed: true` il nodo resta in `WAITING_USER`).
  - *Strato 3:* albero nodi (max 3 livelli), stati asincroni (`READY`, `RUNNING`, `WAITING_DEVICE`, `WAITING_USER`, `WAITING_EXTERNAL`, `DONE`, `FAILED`), **Playbook vivo** con ciclo *Osserva → Diagnostica → Adatta 1–2 variabili → Verifica su 3–5 cicli* (conferma automatica se delta ≥ +10%, rollback automatico in `scartate` altrimenti) e report esecutivo.
  - *API e backup (`server/src/api.js`):* `GET/POST /api/missioni`, `GET /api/missioni/:id(/report)`, `POST /api/missioni/:id/(metriche|adatta|stato|sync)`; incluso in `/api/export`.
  - *Sincronizzazione diretta da Centro social (`missioni.syncFromCentroSocial`, `POST /api/missioni/monomythos/sync`):* legge `statistiche.json` e `pubblicazioni.json` direttamente dal ramo `hub-dati` gestito dall'app **Centro social** sul telefono, così il ciclo adattivo di Monomythos funziona 24/7 anche a PC spento; `Kestra Bridge` su PC resta come arricchitore opzionale o per altri siti.
  - *Controllo diretto completo di Centro social / `AlexxCast/Monomytos` (`server/src/social.js`, `/api/social/centro/*`):* usando lo stesso Secret `MONOMYTOS_TOKEN`, Kestra legge panoramica (`in_uscita.json`, `risposte.json`, `statistiche.json`, issue `analisi-ai`), avvia workflow in allowlist (`promo-video.yml`, `social-statistiche.yml`, `social-commenti.yml`), scrive `decisioni.json`, commenta `analisi-ai` e pubblica `hub-dati/playbook.json` (con conferma obbligatoria `confirmed: true` su invii/pubblicazioni reali).
- **Auto-evoluzione 24/7 nel cloud (`server/src/evolvi.js`, `.github/workflows/kestra-evolvi.yml`, `/api/evolvi`):** anche a PC spento, Kestra avvia `kestra-evolvi.yml` su GitHub Actions con `anthropics/claude-code-action@v1` su branch dedicato, verifica `npm test`, apre la PR (mai merge automatico) e chiama `POST /api/evolvi/callback` per rispondere in app con riassunto e link PR. Richiede i Secrets GitHub `CLAUDE_CODE_OAUTH_TOKEN` (o `ANTHROPIC_API_KEY`), `KESTRA_SERVER_URL` e `JARVIS_TOKEN`.

## Riduzione richieste giornaliere Cloudflare Durable Objects (29/11/2026)
Con 2 PC accesi (fisso + portatile), l'HUD (`1,5 s` fissi = ~57.000 req/giorno) + l'heartbeat PC (`2–8 s` = ~35–43.000 req/giorno) superavano il tetto gratuito di **100.000 richieste/giorno** dei Durable Objects (`Exceeded allowed volume of requests`).
- **HUD adattivo (`server/src/hud.js`, `web/hud.js`, `sw.js` `v133`):** `8 s` a riposo (`HUD_IDLE_MS`), `1,5 s` solo quando ci sono eventi nuovi o attività recente (2 min), backoff `15 s` su errore, `ONLINE_MS` alzato a `45 s`.
- **Heartbeat PC (`server/src/devices.js`):** `20 s` a riposo (`IDLE_POLL_MS`), `2 s` per `3 min` (`ACTIVE_MS`) dopo un'azione o richiesta, `ONLINE_TTL_MS` alzato a `70 s`. Taglia circa l'80–85% delle richieste a vuoto. Test: `server/test/polling_quota.test.js`.
- **Collegamento al REGISTA (`server/src/montaggio.js`):** il ruolo `regista` riceve automaticamente `missioni.playbookForPrompt(...)`, applicando nei nuovi `piano.json` le regole confermate e l'esperimento in test.
- **Estensione Chrome `Kestra Bridge` (`desktop/kestra_bridge/`) + server PC (`desktop/kestra_bridge_server.py`, avviato dal demone `desktop/jarvis_desktop.py` su `127.0.0.1:47622`):**
  - Gira nel Chrome reale già autenticato, con allowlist stretta di domini e azioni tipizzate (`read_metrics`, `prepare_upload`, `publish_video`, `read_page_data`); estrae automaticamente ogni 6 ore in scheda silenziosa (`active: false`) e pubblica davvero su TikTok Studio / Meta Business Suite (iniettando `.mp4` da `/media/<id>` + didascalia + clic su Pubblica) **solo dopo conferma esplicita del Capo (`confirmed: true`)**, fermandosi su eventuali CAPTCHA.
  - Architettura a plug-in (`adapters/registry.js`, `tiktok_studio.js`, `meta_suite.js`): scalabile a qualunque sito/progetto aggiungendo un solo file adattatore.
- Piano completo in `docs/PIANO-MISSIONI.md`. Test: `server/test/missioni.test.js`, `desktop/test_kestra_bridge.py`.

## Ottimizzazione leggera di Kestra OS per PC fisso e portatile (29/11/2026)
Dopo la diagnostica completa di dischi, RAM e CPU su Windows, Kestra OS è stato alleggerito su tutti i punti di consumo in background (valido sia sul fisso sia sul portatile a batteria):
- **Barra Start (`desktop/kestra_barra.py`):** sostituito il busy-loop `time.sleep(0.005)` (200 sveglie/s) dell'hook tasto Windows con `MsgWaitForMultipleObjects(..., 150, QS_ALLINPUT)` (0 ms di latenza sui tasti, ~6 sveglie/s); `_tick_ui` portato a 800 ms con diff su orologio/data e `-topmost` ogni 3 s; `_tick_drag` adattivo (80 ms durante il trascinamento, 140 ms a riposo); `_poll_loop` a 1,0 s (`apps` ogni 120 s) e `_tray_loop` con `audio_master` ogni 5 s e `netsh` ogni 30 s.
- **Visione e webcam (`desktop/kestra_visione.py`):** unificate le due inferenze YuNet separate (`_look` a 640×360 + `on_gaze` a 320×180) in una sola `_look_and_gaze` a 320×180 (~70% CPU in meno sul portatile); callback `on_gaze` sospeso quando il desktop è coperto (`set_desktop_visible(False)`); frequenza adattiva profonda (`idle_frame_interval`: 20 fps con mani → 7 fps appena sparite → 4 fps dopo 40 fotogrammi a riposo).
- **Desktop OS (`desktop/kestra_os.py`, `desktop/os/os.js`):** `_keeper` a 0,65 s con `theme_all_windows` chiamato solo al cambio di finestra attiva o ogni 2,5 s; quando una finestra massimizzata copre il desktop (`KOS.visible(false)`), i timer di `os.js` (`tick`, `stats`, `info`, `refreshData`) e `on_gaze` vanno in pausa a costo zero e si aggiornano subito al ritorno sul desktop.
- **HUD PC (`desktop/kestra_hud.py`):** 10 fps a riposo (`WAITING`/`SLEEP`) invece di 25 fps, `-topmost` ogni 2 s invece di 25 volte al secondo, e loop a 1 s (controllo Kestra OS ogni 5 s) quando nascosto.
- Test: `desktop/test_kestra_os_perf.py`.

## Tema AetherOS / Kestra Bio-Sphere: Futuro-Organico & Solarpunk (30/11/2026)
Su specifica architetturale di Alessio, tutta l'estetica di Kestra (mantenendo invariate sfera, busto, loghi e tutte le logiche esistenti) è stata ristrutturata in stile **Futuro-Organico & Solarpunk / Bio-Sphere** (`sw.js` `v142`):
- **De-scatolamento su griglia 12 colonne (3 · 6 · 3):** in `desktop/os/viola.css` i widget laterali perdono i contenitori rettangolari rigidi (visibili solo in modalità modifica) e diventano nodi aperti attorno al nucleo centrale: doppio binario linfatico PCB a 45° con 2 colonne di sfere-categoria circolari + badge per le App, cluster circolare `OGGI` ancorato in basso a sinistra, Dial Audio radiale concentrico (`432 Hz`), capsule Finestre Aperte e Meteo a destra, con fascia inferiore riservata alla Bio-Taskbar.
- **Radial PCB Rings (`desktop/os/os.js`, `web/os_mobile.js`):** grafici circolari identici su PC e telefono con piste a 45°, 8 via-holes/pad discreti e arco continuo arrotondato.
- **Bilanciamento 65% violaceo / 35% verde bio-sintetico:** crepuscolo/ametista `#160B29`–`#34125C`, lavanda `#B88FF7`/`#9D8ABF` e verde bio-sintetico `#236B4D`/`#62F0C8` con velatura verde tenue applicati in modo coerente su Kestra OS PC (`lab.svg`, `viola.css`, `viola-app.css`), Kestra Desktop (`jarvis_desktop.py`), Bio-Taskbar (`kestra_barra.py`), HUD PC (`kestra_hud.py`, `web/hud.css`), Overlay (`web/overlay.html`), Web App (`web/style.css`) e Kestra OS Mobile (`web/os_mobile.js`).


### Ottimizzazione RAM, GPU, fluidità e batteria Android (29/11/2026)

Dalla diagnostica diretta via ADB sul moto g54 5G di Alessio (`dumpsys meminfo`, `gfxinfo`, `batterystats`, `power`) sono emersi tre colli di bottiglia reali: doppia istanza di `MainActivity`+`WebView` (~620 MB PSS totali, 262 MB GPU), 58,5% di frame scattosi (mediana 57 ms tentando 120 Hz), e ~660 mAh di consumo per wakelock/microfono permanenti.

- **Singola istanza `MainActivity` (`app/src/main/AndroidManifest.xml`):** `launchMode="singleTask"` al posto di `singleTop`, così `HOME` (launcher) e `LAUNCHER` (icona) condividono sempre una sola Activity e una sola WebView.
- **Ciclo di vita WebView e memoria (`app/src/main/java/com/jarvisfit/app/ui/WebShell.kt`):** `LifecycleEventObserver` mette in pausa `WebView` e invia `kestra-visible` (`false`/`true`) a `orb.js` su `ON_PAUSE`/`ON_RESUME`; `ComponentCallbacks2.onTrimMemory` svuota solo la cache RAM (`clearCache(false)`) su pressione memoria senza toccare dati o diario.
- **Sfera fluida su Android (`web/orb.js`):** su Android WebView DPR limitato a `1.25` e frame-rate limitato a ~28 fps in `idle` / ~50 fps attivo/trascinamento, evitando di saturare schermi 90/120 Hz.
- **Risparmio batteria a schermo spento (`Settings.batterySaver`, `JarvisService.kt`, `web/app.js`):** attivo di default e disattivabile da Impostazioni; su `ACTION_SCREEN_OFF` sospende il microfono/KWS e rilascia il `PARTIAL_WAKE_LOCK` (`JarvisFit::listen`) per permettere il Deep Sleep di Android, riprendendo subito su `ACTION_SCREEN_ON`.


### Inserimento manuale piano di oggi senza modelli AI + fluidità swipe launcher (29/11/2026)

- **Inserimento manuale nella scheda `Oggi` (`web/app.js`, `server/src/diet.js`):** aggiunti mini-form diretti per **Pasti di oggi** (`+ Aggiungi`), **Attività di oggi** (`+ Aggiungi`) e **Passi di oggi** (accanto al Peso) tramite `POST /api/actions` senza contattare alcun modello LLM. Se l'utente inserisce le calorie esatte (`manual: true`), `normalizeMealItem` rispetta i suoi numeri verbatim; se lascia kcal/macro vuote, il server le stima matematicamente a costo zero.
- **Scorrimento fluido delle pagine app (`web/os_mobile.js`):** aggiunto `content-visibility: auto` su `.kos-page` (evita di rasterizzare tutte le 15 pagine / 242 icone base64 insieme in GPU), rimosse le mutazioni JS di `scale`/`opacity` ad ogni pixel di scroll e aggiunta pausa automatica della sfera durante lo swipe orizzontale (riprende 140 ms dopo la fine dello scorrimento).

- **Persistenza immediata sul telefono anche offline (`web/app.js`):** `act()` ora salva sempre il nuovo `/state` in `localStorage` (`cacheSet('/state', store.state)`) e, quando il server è offline o a scritture bloccate, applica subito ottimisticamente le azioni manuali (`add_meal`, `delete_meal`, `add_activity`, `delete_activity`, `add_weight`, `set_steps`) allo stato locale e alla cache prima della sincronizzazione in coda.


### Schermata Google News a sinistra in Kestra OS Mobile (30/11/2026)

- **Feed Google News RSS nel server (`server/src/news.js`, `GET /api/news`):** legge i feed RSS ufficiali di Google News Italia (Principali, Italia, Mondo, Tech, Sport, Scienza, Economia, Spettacolo e ricerca) con cache in memoria da 10 minuti, senza chiavi API, senza modelli AI e senza scritture su SQLite.
- **Pagina `-1` tutta a sinistra (`web/os_mobile.js`):** scorrendo tutto a sinistra dalla Home di Kestra OS Mobile si apre la schermata Google (logo Google, barra di ricerca, pulsante rapido "Apri Google", categorie e schede notizie classiche di Google News). Le notizie vengono caricate in modo lazy solo quando si scorre sulla pagina sinistra e la sfera di Kestra scivola via dolcemente per lasciare campo libero.


### Schede statiche, sequenze cicliche (A/B/C) e storico carichi (01/12/2026)

- **Modulo dedicato (`server/src/schede.js`, `POST/GET /api/schede`, export in `/api/export`):** salva in SQLite (`kv` chiave `schede`) argomenti con schede pronte statiche o in sequenza ciclica (es. `Allenamento`: `Scheda A → Scheda B → Scheda C → Scheda A`), tenendo traccia del turno (`currentIndex`) e della data dell'ultimo completamento anche a distanza di giorni.
- **Zero rigenerazione dal modello (`tryLocalCommand` in `brain.js`):** richieste come *"che scheda tocca oggi?"*, *"apri scheda B"*, *"quanto devo caricare?"* (sull'esercizio corrente della scheda aperta o su un esercizio nominato), *"ho fatto 62,5 kg 4x8"* e *"ho completato la scheda"* vengono risolte in modo deterministico a zero token dai dati salvati.
- **Storico carichi e progressioni per esercizio:** ogni voce mantiene lo storico (`date`, `weightKg`, `sets`, `reps`, `note`) preservato anche quando si modifica o risalva la scheda con gli stessi nomi di esercizi, con calcolo automatico del delta in kg rispetto alla seduta precedente.
- **Finestra HUD e scheda `Oggi → 📑 Schede` (`web/app.js`, cache `kestra-shell-v144`):** quando una scheda è aperta appare subito come finestra HUD pronta con spunte, campi rapidi peso/serie×reps, storico progressioni espandibile e tasto "Completa → prossima".

## 2026-12-03 · Analisi del backup (chat dal 28/11 al 03/12)
Alessio ha mandato `jarvis-backup-2026-12-03.json` con "analizza". Errori trovati nelle chat vere e correzioni (test: `server/test/backup_03_12.test.js`):
- **Correzioni delle sole kcal** ("No sono 120 cal", "Le patatine sono 150 cal", "Calorie: ~120 kcal"): il modello aggiungeva un pasto nuovo o cambiava i grammi (30 g → 75 g) e il totale detto era sbagliato (135 invece di 175). Ora `diet.kcalCorrectionTarget/applyKcalCorrection` corregge a zero token il pasto segnato nelle ultime 4 ore (il cibo nominato, o l'ultimo), grammi invariati, e dice il totale vero. Non scatta con "non", "per 100", "altri/aggiungi" o domande.
- **JSON letto al Capo**: `{"mood": ...}` da solo e `{"action":"add_meal",...}}` (graffa in più). `parseReply` prende il primo oggetto intero, capisce la forma `action`, e un JSON senza frase diventa una domanda ("Dimmi pure, Capo: cosa ti serve?"). Un `add_meal` senza alimenti e senza kcal valide non crea più un pasto vuoto.
- **Cibi già segnati**: latiao 30 g stimato 40 kcal quando il giorno prima il Capo aveva detto 120. Se un cibo è già nel diario con lo stesso nome vale il suo valore (salvo kcal dette dal Capo nella frase); anche il calcolo certificato per il modello lo usa per i cibi fuori tabella.
- **Pasto e ora**: spuntini delle 23 segnati "colazione", patatine delle 19:47 "pranzo". Se il Capo non dice il pasto e quello del modello è impossibile a quell'ora, si usa quello dell'ora.
- **Grammi cambiati, kcal uguali** (Kaiserschmarrn 120 → 200 g sempre a 500 kcal): kcal e macro si riproporzionano.
- **Foto chiesta e mai arrivata**: teneva acceso il diario per ogni messaggio ("Chrome", "Mastodonte"). Ora scade dopo 3 ore (`pendingPhotoAt`).
- **Pensiero di fondo** (llama 3B): salvava frasi di Kestra come note ("Ci vediamo in cucina, Capo!"), lo scontrino nella spesa ("Doom Burger Big Box"), "[object Object]", e riscriveva la stessa domanda sulla lezione B2 ogni 15 minuti. Ora segna solo ciò che ha detto il Capo (`grounded`), non ripete Kestra (`parrots`), note spazzatura rifiutate in `memory.isJunkNote`, il registro dei pensieri si scrive solo se c'è qualcosa di nuovo.
- **"Ci penso io, Capo."** a "Quanto costa amazon prime?" e poi niente: ora è un annuncio che fa partire la ricerca.
- **Missione Monomythos**: le righe dei grafici di Meta Business Suite ("Primary\t0\t0…") erano salvate come video con numeri sbagliati. Scartate dal Bridge e dal server (`missioni.isJunkMetric`). I nodi della missione sono fermi a READY dal 30/11: non c'è ancora un giro che li esegue da solo (da fare).
- **Backup**: `/api/export` ora mette il modello che ha risposto a ogni messaggio, così il prossimo debug sa chi ha detto cosa.

### Modello locale: risposte fuori tema (03/12, stessa analisi)
Alessio: "anche come risponde il modello locale non va bene". Cause nel Worker:
- **Ponte `/api/core/chat`**: riceve solo la frase, senza gli scambi prima. Seguiti e risposte a una domanda ("Non e vero", "no avete", "è blinks… chi dovrebbe essere") diventavano "Dimmi pure come posso assisterti oggi!" o "Non capisco… signore". Ora `isFollowUp` o dopo una domanda di Kestra → cloud; risposte "non capisco / come posso assisterti / JSON" → cloud; `tidyReply` anche sul ponte (niente "signore").
- **Unica Voce** (il locale riformula l'esito del cloud): cambiava il senso ("Ogni passo fa parte dei nostri obietti", "30 minuti di lavoro intenso" per un pomodoro, "parto verso il centro sportivo"). Ora la riformulazione vale solo se tiene tutti i numeri, non ne inventa, è di lunghezza simile e mantiene le parole importanti (`voicedFaithful`); altrimenti resta l'esito del cloud.
- **Modello locale via router** (contesto 4.000): il CORE_PROMPT da ~4.100 token riempiva il budget e restavano fuori scambi, profilo e ricordi. Ora per `provider: 'local'` c'è `LOCAL_CORE_PROMPT` (~320 token, solo parlare, niente azioni dichiarate).
Lato PC resta da fare: passare gli ultimi scambi anche al ponte `/api/core/chat` (serve aggiornare brain_server su E:).

## 2026-12-21 · Analisi del backup del 21/12 (chat dal 03/12 al 21/12)
- **La PR #167 (analisi del 03/12) non era mai stata unita**: JSON letto ("{"mood": ...}" il 17/12), pensiero che ripete la lezione B2, frasi di Kestra salvate come note, pasti notturni in "colazione", export senza modello. Questa PR la contiene.
- **Contesto affamato**: Groq gratis (TPM 6.000 → budget 4.800) con il nucleo da ~4.300 token lasciava fuori diario, regole e tutti gli scambi ("history 0" nel contextReport). Ora le ultime 2 battute entrano sempre (`buildMessages`) e i modelli con budget sotto 9.000 token (`router.liveBudget`, `ROOMY_BUDGET`) sono l'ultima riserva.
- **Correzioni kcal**: "call" vale come "cal"; "il pranzo è più su 250" corregge tutto il pasto di quel tipo; "totale sono 1000" l'ultimo pasto. Il "da qui non ho eseguito nessuna azione" del cervello locale passa ai cloud. Test: `server/test/backup_21_12.test.js`.

## 2026-12-21 · Istruzioni a moduli
Scelta di Alessio come prima ottimizzazione dell'architettura. Il catalogo delle azioni (~2.700 token, due terzi del nucleo) è diviso in 7 gruppi (`context.js`: `ACTION_GROUPS`). Memoria, web e lavori lunghi ci sono sempre. Dieta, agenda, schermo e dispositivi entrano quando le loro parole compaiono nel messaggio o negli ultimi 2 scambi, o per i segnali del cervello (diario acceso, PC, scheda aperta, cucina, grafica). Gli altri gruppi restano solo come elenco di nomi. Il catalogo intero va quando il Capo ripete una richiesta non fatta, o chiede di fare qualcosa che nessun gruppo riconosce. Sulle 1.202 frasi vere dal 20/11 il nucleo medio scende da ~4.130 a ~2.610 token (-37%). Test: `server/test/istruzioni_moduli.test.js`.

## 2026-12-21 · Notizie: racconto del giorno e video brevi
Alessio: un'app che raccoglie le notizie su tecnologia, finanza, arte, moda, cinema, videogiochi, fumetti e i fatti del giorno, e gliele racconta quando lo chiede o quando entra; più video brevi stile TikTok/Reels con info utili sulla situazione mondiale.
- `server/src/notiziario.js`: Google News RSS per categoria (gratis, nessuna chiave), fatti raggruppati e ordinati per numero di fonti; racconto e copioni dei video scritti da un modello gratuito del router, solo dai titoli veri. Senza modelli resta una versione semplice dai titoli. Cache in memoria, zero scritture.
- API `/api/notiziario`, `/api/notiziario/racconto`, `/api/notiziario/shorts`. In chat "raccontami le notizie", "novità sulla moda", "cosa succede nel mondo" rispondono col racconto; "notizie su X" resta alla ricerca normale.
- Pagina `web/notizie.html` (da Oggi › 📰 Notizie): vista "Oggi" che racconta da sola all'apertura (si spegne con la spunta) e "Video brevi" verticali animati con voce, fonte e info utile finale. Nessun MP4: i video sono scene animate nella pagina, così costano zero.

## 2026-12-19 · Passi automatici e basale che segue il peso

- **Passi:** il contapassi viveva solo nel servizio di ascolto (`JarvisService`): con l'ascolto spento, dopo un riavvio o un aggiornamento dell'app non contava più. Ora la logica è in `device/StepCounter.kt` (+ `data/StepMath.kt`, testata): si legge anche a ogni apertura dell'app, si prendono i passi di oggi da Health Connect se ci sono, e se manca il permesso "Attività fisica" lo si richiede. Corretto anche il riavvio del telefono (base negativa scambiata per "nessuna base"). App 2.63.
- **Server `/api/steps`:** il contapassi non abbassa mai i passi del giorno; le correzioni a mano passano da `set_steps`.
- **Basale:** usa l'ultima pesata (non il "Peso iniziale" del profilo). `update_profile` col peso ora registra una pesata di oggi; nel profilo web c'è "Peso di oggi" e si vede su che peso è calcolato il basale; il contesto avvisa il modello se l'ultima pesata ha più di 14 giorni. Test `server/test/peso_passi.test.js`.

## 2026-12-21 · Notizie: fonti di riserva
Alessio: dal telefono Kestra diceva che non riusciva a raggiungere le notizie. Dal server Cloudflare Google News può rispondere con la pagina di consenso o bloccare troppe richieste insieme.
- `server/src/news.js` `readRss`: intestazioni da browser con cookie di consenso, timeout 6 s, una pagina che non è un feed diventa un errore chiaro. Nuova riserva `fetchBingNews` (RSS pubblico di Bing News).
- `server/src/notiziario.js`: per ogni categoria Google News → Bing News → ANSA; una fonte che fallisce resta in pausa 10 minuti; tre categorie alla volta. Il motivo dell'errore arriva al racconto e alla pagina.

## 2026-12-21 · "Token non valido" all'avvio del telefono, poi si entra lo stesso
Causa: all'avvio la web app manda più richieste insieme col token nativo vecchio (rimesso dal backup Android). La prima ripiegava sul token salvato, le altre trovavano `store.token` già cambiato e facevano logout con "Token non valido". Ora `api()` confronta il token con cui è partita la richiesta (`web/app.js`, test `server/test/token_avvio.test.js`). Dentro c'è anche la PR #168: il token che funziona passa all'app nativa (`setServerToken`, così anche la voce lo usa), spazi intorno al token ignorati. App 2.64 (vc 66), sw v151.

## 2026-11-27 · Chrome chiede il profilo a ogni apertura (PC)

Alessio: "voglio scegliere ogni volta se apro un nuovo Google Chrome". Nuova impostazione `os_chrome_scegli` (accesa di base, Kestra OS > Impostazioni). Accesa: aprendo Chrome a voce, dal menu o dalle cartelle senza un profilo scelto si lancia `chrome.exe` senza `--profile-directory` e Chrome mostra "Chi usa Chrome?". Il profilo scelto nel menu della Barra Start (`profile_dir`) o detto apposta ("apri Chrome con Ale") vale sempre; i link aperti da Kestra usano ancora `chrome_profile`. Unito il 21/12 con la scelta dell'account già presente su main.
File: `kestra_app_catalogo.chrome_cmd(choose=)`, `launch`/`launch_checked(choose_profile=)`, `kestra_os.Shell.launch`, `jarvis_desktop.open_in_chrome(choose=)`. Test: `test_chrome_scegli_profilo_ogni_volta`.

## 2026-12-21 · Barra Start: finestre raggruppate per app, Chrome per account
Alessio: "ogni finestra e scheda viene separata nella barra Start, poi è troppo lunga: deve raggruppare... l'unica distinzione è per account, ma deve essere visibile il logo di quale account è attivo".
- `kestra_finestre.window_app_info`: per ogni finestra programma (.exe), AppUserModelID e icona di rilancio letti dall'IPropertyStore della finestra, come fa la barra di Windows. Chrome dà un AppUserModelID per profilo ("Chrome", "Chrome.UserData.Profile1") e come icona l'avatar del profilo (`User Data\<profilo>\Google Profile.ico`).
- `kestra_os.Shell.bar_windows` (in cache per finestra) manda alla barra `app`, `exe`, `profile`, `badge`; nuova azione `focus_window`.
- `kestra_barra.group_windows`: un'icona per gruppo, con il numero di finestre e, per Chrome, il logo dell'account in basso a destra. Passando sopra a un gruppo compare l'elenco delle finestre (clic = apri, × = chiudi); una sola finestra = anteprima come prima.
Test: `test_finestre_raggruppate_per_app_e_account`, `test_chiave_gruppo_e_profilo_chrome`.

## 2026-12-21 · Notizie pronte in anticipo ogni 30 minuti
Alessio: notizie e animazioni devono aggiornarsi ogni mezz'ora ed essere già salvate, così aprendo o chiedendo non si aspetta.
- `notiziario.prepara` gira nel battito del server: se l'ultima preparazione ha più di 30 minuti raccoglie le notizie e scrive racconti (tutte + una per categoria, una sola richiesta al modello) e video brevi; salva tutto nel kv `notiziario` (una scrittura ogni 30 minuti). Se le fonti sono giù non cancella l'ultima versione buona e riprova dopo 5 minuti.
- API e voce ("raccontami le notizie") rispondono subito con la copia preparata; una copia vecchia si rifà dietro le quinte.
- `web/notizie.js`: mostra subito l'ultima copia salvata sul telefono (racconto, notizie, video), poi si aggiorna in silenzio; si riaggiorna ogni 30 minuti con la pagina aperta e prepara anche i racconti delle singole categorie.
- PC (stessa giornata): in Kestra OS sul desktop c'è il widget "Notizie" (`desktop/os/os.js` `renderNotizie`, catalogo in `kestra_abitudini.py`): i primi fatti per categoria e i pulsanti Racconto / Video brevi che aprono la pagina Notizie nella Kestra al centro. `notizie.html#v=shorts` cambia vista anche a pagina già aperta. Il widget si aggiunge da "Personalizza"; serve `git pull` sul PC.

## 2026-12-21 · Occhio di Kestra sullo XIAO ESP32S3 Sense
Alessio ha la XIAO ESP32S3 Sense (telecamera e microfono). Vuole che sia l'occhio di Kestra sul PC fisso (Ghideon, senza webcam): volto, registrazione, e poi la faccina del robottino. Il portatile usa la sua webcam per le mani, il telefono serve per le foto.
- Firmware `hardware/kestra_occhio/` (Arduino): MJPEG su `:81/stream`, `/foto`, `/stato`, nome `kestra-occhio.local`, chiave facoltativa `?k=` in `segreti.h` (fuori dal repo), lucina accesa solo mentre qualcuno guarda. Istruzioni in `LEGGIMI.md` (Arduino tutto su E:).
- PC `desktop/kestra_occhio.py`: `NetCamera` legge il flusso in un filo, tiene solo l'ultima foto, si ricollega da solo. `os_camera` = numero (webcam) o `"occhio"`; `os_occhio` = indirizzo. Con un numero e nessuna webcam, Kestra OS e il debug provano lo XIAO se risponde. "Mi vedi?" dice se l'occhio non risponde.
- Microfono (Alessio: "aggiungi anche il microfono"): PDM della Sense su `:82/audio`, PCM 16 bit 16 kHz mono, un PC alla volta, `GUADAGNO_MIC` 2. `kestra_occhio.NetMicStream` fa da `stream_factory` di `kestra_ascolto.Listener` (pezzi da 30 ms). `listen_device: "occhio"` = sempre lo XIAO; vuoto e PC senza microfono vero = XIAO se risponde. Indirizzo ricavato da `os_occhio` (stessa chiave).
- Limite: in Wi-Fi ~10-15 foto/s con un po' di ritardo, quindi i gesti restano alla webcam del portatile.
Test: `desktop/test_occhio.py`.

## 2026-12-24 — App classica verde: niente chiusura e ritorno a Kestra con un tocco (app 2.65)
Alessio è finito nella vecchia app verde (Profilo vuoto) e cambiando scheda l'app si chiudeva.
- Causa della chiusura: `Nutrition.weeklyAdaptive` col profilo vuoto ha tetto (mantenimento + 1200 ≈ 1000) sotto il minimo 1400 → `coerceIn` su intervallo vuoto → crash su "Oggi". Ora il tetto non scende mai sotto il minimo (test `profiloVuotoNonFaChiudereOggi`).
- "Torna all'app classica" cancellava il token: ora il token resta in `last_server_token` e l'app classica ha in alto "Torna a Kestra" che lo rimette con un tocco.
- Il bottone "Torna all'app classica" in Impostazioni chiede un secondo tocco di conferma.

## 2026-12-24 — Il login col token non deve più comparire se il token c'è già (app 2.66)
Alessio: "a volte mi chiede il token anche se c'è già, non deve apparire mai più".
- Su un 401 `api()` prova tutti i token che il telefono conosce (pagina `jarvis_token`, app `token`, app `lastToken`) prima del login; un 401 isolato si riprova una volta dopo 1,5 s.
- Alla prima risposta buona il token che ha funzionato si salva sia nella pagina sia nell'app: non restano più due token vecchi diversi (es. dopo il ripristino del backup Android).
- Il login resta solo se nessun token conosciuto funziona (token davvero cambiato sul server). Test in `server/test/token_avvio.test.js`.
