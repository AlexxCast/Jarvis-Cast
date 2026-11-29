# Piano: Kestra a ciclo chiuso (Missioni)

Discussione del 29/11/2026 tra Alessio e Claude. **Stato: in discussione, niente codice ancora.** Alessio vuole prima un piano chiaro e operativo.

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

## Il piano in tre strati (dal basso)

### Strato 1: strumenti diretti, il "server interno" (idea di Alessio)
Kestra fa le cose senza schermo e senza HUD, più veloce e senza errori di clic.
- **PC:** comandi diretti eseguiti dal programma di Kestra sul PC: file, cartelle, programmi, impostazioni, PowerShell e Python, con un elenco di comandi permessi. Funziona anche con il cervello locale.
- **Telefono:** funzioni di Android dirette: SMS, chiamate, sveglie, calendario, contatti, musica, aprire una chat WhatsApp con il testo già scritto. Serve un nuovo APK.
- **Posta e agenda:** le interfacce ufficiali di Gmail e Outlook, già costruite (`accounts.js`).
- **Regola:** prima lo strumento diretto. Le mani sullo schermo solo dove non esiste altra via, per esempio il tasto Invia di WhatsApp.

### Strato 2: esecutore affidabile
Ogni azione ha una verifica dell'effetto. Se non è successa, Kestra prova un'altra strada, poi chiede. Una parte c'è già (PR #139): va estesa a tutti gli strumenti dello strato 1.

### Strato 3: Missioni, il ciclo chiuso
1. **Piano:** la direttiva diventa un albero di obiettivi (massimo 3 livelli), con azioni piccole e verificabili.
2. **Azione:** la prossima azione pronta parte con le mani giuste: lavoro in background, strumento diretto, telefono, PC, o domanda al Capo.
3. **Retroazione:** Kestra guarda l'esito vero (lavoro, telefono, PC, risposta del Capo, notifiche e mail che c'entrano).
4. **Correzione:** un'azione fallita viene ripianificata con strade diverse, al massimo 2. Poi Kestra si ferma e chiede. A piano finito, un controllo sul criterio decide se la missione è riuscita o servono altre azioni.
5. **Report:** periodico, e sempre alla fine.

Le azioni irreversibili passano sempre dal Capo: inviare, pagare, pubblicare.

**Ordine consigliato:** prima lo strato 1, perché senza mani affidabili le Missioni girano a vuoto. Poi lo strato 3, che usa gli strumenti dello strato 1.

## Domande aperte per Alessio

1. **Prima missione vera da provare:** tirocinio, inglese B2, Monomythos o altro?
2. **Autonomia:** cosa può fare Kestra da sola e cosa sempre con il sì del Capo? Proposta: cercare, scrivere bozze e organizzare da sola; inviare, pagare e pubblicare solo con il sì.
3. **Dove gira:** proposta: il ciclo delle Missioni sul server in cloud (sempre acceso), le azioni sul PC e sul telefono.
4. **Report:** ogni giorno a un'ora fissa, ogni settimana, o solo quando c'è qualcosa di importante?

## Il limite onesto

Una vera "AGI" non la costruisce nessuno. È invece raggiungibile un assistente personale che fa davvero quello che dice, su telefono, PC, posta, salute e giornata. Si ottiene con correzioni sui casi reali, misurate ogni settimana sulle chat vere.
