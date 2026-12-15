# Istruzioni per assistenti AI (Claude, Antigravity, Gemini, Codex...)

Leggi **`docs/DECISIONI.md`** (corto). Lo storico `docs/decisioni/STORICO.md` è grande (260 KB): cercaci dentro con `grep`, non leggerlo intero.

Regole che non si discutono:

1. **Dati dell'utente:** mai perdere diario di dieta e sport né altri dati. Niente migrazioni distruttive.
2. **App Android:** pacchetto `com.jarvisfit.app` e firma invariati. L'APK si installa sempre sopra il vecchio.
3. **Branch e PR:** si unisce solo col via di Alessio. Unire su `main` pubblica tutto da solo.
4. **Test:** `npm test` deve passare. Non disattivare test. Aggiungi un test quando cambi la logica del server.
5. **Versioni:** se cambi `web/`, aumenta la cache in `web/sw.js`. Se cambi `app/`, aumenta `versionCode` e `versionName` in `app/build.gradle.kts`.
6. **Credenziali:** mai chiavi, token o keystore nel repo.
7. **Onestà:** non togliere il controllo di onestà sulle azioni né le conferme prima di azioni irreversibili.
8. **Lingua:** testi per l'utente, commenti e commit in italiano.
9. **Commit e PR come se li avesse fatti Alessio:** autore `AlexxCast <91246095+AlexxCast@users.noreply.github.com>`, niente Co-Authored-By, link di sessione o firme di assistenti.
10. **PC di Alessio:** niente su C: (pieno). Tutto su D: o E:.
11. **Decisioni nuove:** in fondo a `docs/decisioni/STORICO.md`, poche righe. `docs/DECISIONI.md` cambia solo se cambia una regola.

## Per non sprecare crediti

- **Cerca prima di leggere.** `grep -n` e poi solo le righe utili. Mai leggere interi `web/app.js`, `server/src/brain.js` o gli altri file oltre 60 KB elencati in `docs/DECISIONI.md`.
- **Test mirati.** Rilancia solo il file di test che fallisce; tutta la suite solo alla fine.
- **Log e zip di debug:** elenca il contenuto, poi leggi con `tail`/`grep` le parti con errori. Mai aprire interi i video o i log lunghi.
- **Niente rifare:** prima di un'analisi, controlla nello storico se la domanda è già stata chiusa.
- **Un lavoro, un thread/branch.** Lavori lunghi a fasi: una PR per fase.
