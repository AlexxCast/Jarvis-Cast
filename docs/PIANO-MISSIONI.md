# Piano: Kestra a ciclo chiuso (Missioni)

Discussione del 29/11/2026 tra Alessio, Claude e Antigravity. **Stato: MVP implementato** (`server/src/missioni.js`, integrazione in `montaggio.js` e `api.js`, `desktop/kestra_bridge_server.py`, estensione Chrome `desktop/kestra_bridge/`).

## L'obiettivo finale (parole di Alessio)

> Un sistema autonomo goal-driven a ciclo chiuso capace di recepire una macro-direttiva di alto livello, pianificare ed eseguire ricorsivamente le azioni operative, correggersi in tempo reale tramite retroazione ambientale e sintetizzare periodicamente i risultati in un report esecutivo.

Lo ha chiamato anche "Sistema Proto-AGI Personale, completo e funzionante a 360° su ogni ambito".

## A che punto siamo (29/11)

Quasi ogni ambito ha già un pezzo. Come affidabilità siamo a metà strada. I voti del 28/11, presi dalle chat vere, sono 6/10 sul telefono e 4,5/10 sul PC. Il traguardo è almeno 8 ovunque.

**Funziona bene**
- Diario di dieta e allenamento
- Promemoria e agenda
- Meteo e ricerca sul web
- Memoria e chat
- Player video

**C'è, ma sbaglia troppo (circa 5/10)**
- Agire dentro le app del telefono e sul PC: a volte dice di aver fatto cose che non ha fatto.
- La parola "Kestra" e i comandi brevi capiti male.
- Le mani sul PC.
- Il cervello locale, 3/10: il prompt è troppo grande per il suo spazio.

**Costruito ma mai provato sul serio**
- Posta Gmail/Outlook: mancano le chiavi su Cloudflare, vedi `docs/ACCOUNT.md`.
- Risposte da sola ai messaggi.
- Avvisi del PC.
- Battito: manca l'orologio.
- Modalità Claude.
- Social.

**Assente**
- Casa (il dispositivo per la stanza è solo progettato).
- Soldi e conti.
- Corpo robot.
- Imparare dai propri errori in automatico.

## Cosa c'è già del ciclo chiuso

- **Lavori in background** (`server/src/jobs.js`): un compito diviso in passi (massimo 14). Ogni passo ha un controllo che lo rifà fino a 3 volte. Il lavoro gira da solo nel battito del server, senza limiti di durata.
- **Verifica dell'effetto** (`server/src/esecutore.js`, PR #139): dopo un'azione controlla se è successa davvero e, se no, riprova.
- **Agenti di telefono e PC** (`phone.js`, `pc_agent.js`): una mossa alla volta guardando lo schermo. Una prima forma di retroazione dall'ambiente.
- **Iniziativa** (`initiative.js`): Kestra scrive da sola, con limiti e ore di silenzio.

## Cosa manca

1. **Missione:** una direttiva che resta viva per settimane, con un criterio di riuscita. Oggi un lavoro finisce quando finiscono i suoi passi.
2. **Piano ricorsivo:** un albero di obiettivi che si dividono finché restano azioni concrete. Oggi è una lista piatta.
3. **Mani dentro il piano:** i passi oggi cercano e salvano. Non mandano compiti a telefono o PC, e non aspettano l'esito.
4. **Ripianificazione:** quando un ramo fallisce, o arriva qualcosa di nuovo (mail, notifica, rifiuto), si rifà quella parte del piano invece di fermarsi.
5. **Report esecutivo periodico:** fatto, in corso, bloccato, prossimi passi, cosa serve dal Capo.
6. **Ciclo adattivo (imparare dai risultati):** distinguere la retroazione *operativa* ("il video è uscito?") da quella *di risultato* ("perché ha reso poco e cosa cambio nei prossimi video?"), salvando regole operative che si aggiornano e si verificano nel tempo.

## Prerequisito (Passo 0): prompt leggero e quote

Prima di far girare missioni ricorsive, va risolto il collo di bottiglia emerso il 28/11: il prompt medio è ~4.800 token, Gemini Flash gratuito ha 20 richieste/giorno e il cervello locale è a 3/10 per contesto troppo lungo.
- I passi delle Missioni devono usare un **prompt operativo snello (<1.500 token)** separato dalla chat generale: solo obiettivo, nodo corrente, Playbook attivo e ultimi esiti pertinenti.
- Completare la rotazione/attivazione dei provider gratuiti disponibili (es. `GITHUB_MODELS_TOKEN`).

## Il piano in tre strati (dal basso)

### Strato 1: strumenti diretti, il "server interno" (idea di Alessio)
Kestra fa le cose senza schermo e senza HUD, più veloce e senza errori di clic.
- **PC:** comandi diretti eseguiti dal programma di Kestra sul PC: file, cartelle, programmi, impostazioni e script dedicati. **Regola di sicurezza:** esporre solo **azioni tipizzate e parametrizzate** (es. `fs.find`, `fs.read`, `app.launch`, `montaggio.run`), mai esecuzione libera di script PowerShell/Python scritti dal modello (rischio di danni o prompt injection da contenuti esterni). Funziona anche con il cervello locale.
- **Browser reale sul PC (Estensione Chrome "Kestra Bridge" a plug-in):** per i siti che bloccano o limitano le API ufficiali (es. Meta Business Suite, TikTok Studio, portali web/lavoro), una **singola estensione Chrome** collegata al demone PC (`localhost`) lavora dentro il tuo Chrome già autenticato. È scalabile a qualsiasi progetto perché il nucleo è generico e ogni sito ha il suo piccolo **adattatore isolato** (solo su domini in allowlist, 0 token per estrarre dati, sempre ferma prima del clic finale irreversibile).
- **Telefono:** funzioni di Android dirette: SMS, chiamate, sveglie, calendario, contatti, musica, aprire una chat WhatsApp con il testo già scritto. Serve un nuovo APK.
- **Posta e agenda:** le interfacce ufficiali di Gmail e Outlook, già costruite (`accounts.js`).
- **Regola:** prima l'API o lo strumento diretto; poi l'Estensione Chrome sui siti senza API utili; le mani sullo schermo (clic/Accessibilità) solo come ultima risorsa, per esempio il tasto Invia di WhatsApp.

### Strato 2: esecutore affidabile
Ogni azione ha una verifica dell'effetto e un **contratto unico di ritorno** (`{ ok, effect, evidence, retryable }`). Se non è successa, Kestra prova un'altra strada, poi chiede. Una parte c'è già (PR #139): va estesa a tutti gli strumenti dello strato 1.

### Strato 3: Missioni, il ciclo chiuso
1. **Piano e milestone:** la direttiva diventa un albero di obiettivi (massimo 3 livelli), con azioni piccole e **milestone verificabili** (non solo un "riuscito sì/no" vago).
2. **Stati asincroni e idempotenza:** PC e telefono possono essere spenti, bloccati o in modalità sonno. Ogni nodo ha uno stato esplicito (`READY`, `RUNNING`, `WAITING_DEVICE`, `WAITING_USER`, `WAITING_EXTERNAL`, `DONE`, `FAILED`) e un identificativo univoco, così il battito ogni 15 minuti non lancia mai due volte lo stesso passo e riprende appena arriva l'heartbeat o l'evento atteso.
3. **Azione:** la prossima azione pronta parte con le mani giuste: lavoro in background, strumento diretto, telefono, PC, o domanda al Capo.
4. **Retroazione operativa:** Kestra guarda l'esito vero (lavoro, telefono, PC, risposta del Capo, notifiche e mail che c'entrano). Un'azione fallita viene ripianificata con strade diverse, al massimo 2. Poi Kestra si ferma e chiede.
5. **Retroazione adattiva (Playbook vivo):** per missioni continuative, ogni missione mantiene un piccolo **Playbook** strutturato (massimo 5–8 regole attive + esperimento in corso + errori già scartati):
   - **Osserva** i risultati reali su una finestra di **3–5 cicli** (non reagisce in modo impulsivo al singolo caso).
   - **Diagnostica** formulando un'ipotesi concreta e falsificabile (non consigli generici).
   - **Adatta** cambiando **1–2 variabili per volta** nel Playbook passato ai passi successivi.
   - **Verifica** dopo 3–5 cicli: se la metrica migliora la regola diventa stabile; se peggiora o resta uguale viene scartata e annotata per non riproporla.
6. **Report:** digest periodico + avviso immediato solo su `WAITING_USER` o `FAILED`.

Le azioni irreversibili passano sempre dal Capo: inviare, pagare, pubblicare.

## Prima missione pilota proposta: Monomythos

Monomythos è il candidato migliore per provare subito il ciclo chiuso completo (anche adattivo) senza dipendere da un nuovo APK né dalle chiavi Meta/TikTok (bloccate su Meta per dispositivo nuovo e limitate a sole bozze su TikTok):
- **Estrazione dati e pubblicazione da PC (`Kestra Bridge`):** l'estensione sul Chrome reale del PC legge una volta al giorno le statistiche vere da **TikTok Studio** e **Meta Business Suite / Instagram** (inclusi *watch time* e *% di completamento*, integrando `pubblicazioni.json`/`statistiche.json` già letti da `server/src/social.js`) e prepara il caricamento di `finale.mp4` + didascalia fermandosi prima di "Pubblica" per il sì del Capo.
- **Leva di modifica già presente:** il flusso di montaggio (`server/src/montaggio.js` + `desktop/kestra_montaggio.py`, ruolo REGISTA) lavora già su un `piano.json` strutturato (gancio iniziale, durata, tagli, sottotitoli, musica, descrizione).
- **Come si chiude il ciclo:**
  1. Per ogni video pubblicato, la Missione salva i parametri usati (`durata`, `tipo_gancio`, `tema`, `ritmo`, `orario`).
  2. A 24h e 72h riceve i numeri reali da `Kestra Bridge` / `statistiche.json` e li confronta con la media degli ultimi 10–15 post.
  3. Su finestre di 3–5 video, aggiorna il **Playbook di Monomythos** (es. durata target, stile del gancio, temi forti, orari) testando 1–2 variabili alla volta.
  4. Il REGISTA del montaggio riceve il Playbook attivo quando prepara il `piano.json` dei video successivi.
  5. Dopo 3–5 video, la Missione verifica se l'esperimento ha alzato i risultati (conferma o rollback della regola) e invia il report al Capo.

**Scalabilità ad altri progetti:** lo stesso motore (Playbook vivo + stati asincroni) e la stessa estensione `Kestra Bridge` funzionano identici su qualsiasi ambito cambiando solo il piccolo adattatore del sito: **Tirocinio** (adattatore LinkedIn/portali + email → adatta CV/messaggi sul tasso di risposta), **Inglese B2** (dati da `project_log` → adatta esercizi sugli errori ricorrenti), portali universitari o monitoraggi web.

**Ordine consigliato (taglio verticale):**
1. Passo 0 (prompt snello per le missioni).
2. Strato 1 + Strato 2 **solo per gli strumenti che servono alla missione pilota** (non tutto il PC + nuovo APK subito).
3. Strato 3 MVP (albero + stati asincroni + Playbook vivo + report) provato per 2 settimane reali su una sola missione, poi esteso agli altri ambiti.

## Domande aperte per Alessio

1. **Prima missione vera da provare:** partiamo da **Monomythos** (ciclo adattivo su dati + montaggio, già quasi tutto collegato), oppure preferisci tirocinio o inglese B2?
2. **Autonomia:** cosa può fare Kestra da sola e cosa sempre con il sì del Capo? Proposta: leggere metriche, aggiornare il Playbook, cercare, montare bozze e organizzare da sola; inviare, pagare e pubblicare solo con il sì.
3. **Dove gira:** proposta: il ciclo delle Missioni sul server in cloud (sempre acceso), le azioni sul PC e sul telefono.
4. **Report:** digest breve giornaliero/settimanale + notifica immediata solo quando serve il Capo (`WAITING_USER` o `FAILED`)?

## Il limite onesto

Una vera "AGI" non la costruisce nessuno. È invece raggiungibile un assistente personale che fa davvero quello che dice, su telefono, PC, posta, salute e giornata. Si ottiene con correzioni sui casi reali, misurate ogni settimana sulle chat vere.
