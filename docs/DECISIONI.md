# Kestra (ex Jarvis): decisioni in breve

Versione corta, da leggere per intero (circa 3.000 parole in meno di prima). Lo storico completo, con il perché di ogni scelta dal 12/11 al 30/11/2026, è in `docs/decisioni/STORICO.md`: **non leggerlo tutto**, cercaci dentro solo l'area che ti serve (vedi "Dove cercare" in fondo).

## 1. Cosa vuole Alessio (non si tradisce)

- **I dati non si perdono.** Diario di dieta e sport (dal 10/10/2026), pesi, attività, chat. Niente migrazioni distruttive; `/api/export` include tutto.
- **Un APK solo quando cambia la parte nativa**, installato sempre SOPRA il vecchio: pacchetto `com.jarvisfit.app`, firma v2 SHA-256 `CBE33F52DF0FCE8EF19F5A16A1475D8E4854D23AE0A01047F5AFEA624C2F0E07`. Tutto il resto (web, server) si aggiorna da `main`.
- **Dal vivo, senza attese.** Modelli lenti solo per compiti pesanti. Modelli gratuiti con cambio automatico prima che finiscano i crediti, senza perdere la sessione.
- **Onestà sulle azioni:** mai dire "fatto" se non è fatto (`server/src/brain.js`, `server/src/esecutore.js`). Conferma prima di azioni irreversibili.
- **Italiano**, risposte brevi. Alessio vive a Klagenfurt, fuso Europa/Roma.
- **PC di Alessio:** il disco C: è pieno. Cartelle, download, modelli, cache e build vanno su D: o E: (repo locale in `E:\Jarvis-Cast`, dati in `E:\kestra_data`).
- **Obiettivo finale:** sistema "Missioni" a ciclo chiuso, vedi `docs/PIANO-MISSIONI.md`.

## 2. Architettura

```
web/          interfaccia senza build (moduli ES): sfera, chat, oggi, Kestra OS Mobile, overlay, HUD
server/       Cloudflare Worker "jarvis-cast" + Durable Object SQLite: API, cervello, router modelli, memoria, diario
app/          Android (Kotlin): guscio WebView + servizio vocale + accessibilità; wear/ = orologio
desktop/      Kestra per Windows (Python): ascolto, HUD, Kestra OS, agente PC, debug, montaggio
kestra_core/  cervello locale (RTX 5070, brain_server) usato quando è acceso
scripts/      strumenti (apk_cert.py, git_sync.py, kestra_ww/ parola chiave)
```

File principali del server (`server/src/`): `index.js` ingresso e token, `api.js` rotte, `brain.js` un messaggio dall'inizio alla fine, `context.js` prompt a moduli (le azioni sono in gruppi `ACTION_GROUPS`: un'azione nuova va in un gruppo e, se serve, nelle parole di `ACTION_GROUP_RE`), `router.js` + `models.js` scelta modello, `esecutore.js` azioni verificate, `passi.js` più passi, `memory.js` argomenti e sfera, `phone.js` agente telefono, `pc_agent.js` agente PC, `social.js` post, `missioni.js` missioni. Android: `voice/JarvisService.kt` (ascolto), `voice/KestraKws.kt` (parola "Kestra"), `device/PhoneAgent.kt`, `ui/WebShell.kt`.

**File enormi, non leggerli interi:** `web/app.js` (240 KB), `server/src/brain.js` (130 KB), `desktop/jarvis_desktop.py`, `server/src/jarvis_core.js`, `voice/JarvisService.kt`, `desktop/kestra_barra.py`, `web/os_mobile.js`, `desktop/kestra_os.py`, `server/src/api.js`, `web/orb.js` (65-95 KB ciascuno). Cerca con `grep -n` e apri solo le righe che servono.

## 3. Come si cambia qualcosa

1. Branch, mai `main`. Si parte da `main` aggiornato.
2. Test: `npm test` (server). Mentre correggi, rilancia solo il file che fallisce: `node --test server/test/<nome>.test.js`. PC: `cd desktop && python -m unittest test_<nome>`. Android si compila solo in CI.
3. Se cambi logica del server, aggiungi un test. Mai disattivare test.
4. Se cambi `web/`, aumenta `CACHE` in `web/sw.js` (`kestra-shell-vNNN`). Se cambi `app/`, aumenta `versionCode` e `versionName` in `app/build.gradle.kts`.
5. PR. Commit e PR **come se li avesse fatti Alessio da solo**: autore `AlexxCast <91246095+AlexxCast@users.noreply.github.com>`, niente Co-Authored-By, link di sessione o firme di assistenti.
6. Si unisce (squash) solo quando Alessio dice "unisci" / "fai l'APK" e la CI è verde.
7. Unire su `main` pubblica da solo: Cloudflare Workers Builds (server + web; il controllo sui branch di anteprima fallisce sempre, è normale; se smette di costruire: scollega e ricollega il repo in Cloudflare › Impostazioni › Build) e GitHub Actions "Build APK" → release `apk-latest`, solo se la firma coincide: https://github.com/AlexxCast/Jarvis-Cast/releases/download/apk-latest/Jarvis.apk
8. Mai nel repo: keystore, chiavi, token. Le chiavi sono Secrets del Worker (`JARVIS_TOKEN`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `NVIDIA_API_KEY`, `OPENROUTER_API_KEY`, `GITHUB_MODELS_TOKEN`, `GITHUB_TOKEN`, `ACCOUNTS_KEY`, ...; elenco completo nello storico, "Secrets del Worker").

## 4. Stato attuale

Non scriverlo qui: invecchia. Guarda `git log --oneline -15` e le PR aperte. Ultima APK e versione: `app/build.gradle.kts`; ultima cache web: `web/sw.js`.

## 5. Dove cercare nello storico

`grep -n '^## \|^### ' docs/decisioni/STORICO.md` dà l'elenco dei capitoli con il numero di riga; poi `sed -n 'A,Bp'` solo su quello che serve. Parole utili per area:

| Area | Cerca |
|---|---|
| Modelli, router, crediti | `Modelli`, `router`, `Gemini`, `locale` |
| Voce, parola "Kestra", bip, TV | `parola`, `Kestra"`, `bip`, `TV`, `microfono` |
| Telefono, accessibilità, chiamate | `telefono`, `Accessibilità`, `Conferma` |
| PC, Kestra OS, mani, HUD, debug | `PC`, `Kestra OS`, `mani`, `HUD`, `Debug` |
| Sfera, grafica, busto | `Sfera`, `grafica`, `Busto`, `cyberpunk` |
| Dieta, ricette, palestra | `Ricette`, `pasto`, `palestra`, `kcal` |
| Progetti, Claude, studio | `Progetti`, `Claude`, `studio` |
| Social Monomythos | `Monomythos`, `social` |
| Scritture Cloudflare, offline | `scritture`, `bloccato`, `Durable` |
| Missioni, esecutore | `Missioni`, `Esecutore` |

## 6. Aggiungere una decisione

Aggiungi in fondo a `docs/decisioni/STORICO.md` un capitolo `## AAAA-MM-GG · titolo` di 3-8 righe (cosa, perché, file). Modifica questo file solo se cambia una regola o l'architettura, e tienilo corto.
