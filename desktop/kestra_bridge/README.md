# Kestra Bridge (Estensione Chrome a plug-in)

Ponte sicuro tra il **tuo Chrome reale** (già autenticato, senza blocchi Meta Developers e senza limite bozze TikTok) e il server locale di Kestra (`127.0.0.1:47622`).

## Installazione in 30 secondi
1. Apri `chrome://extensions` nel tuo Chrome.
2. Attiva in alto a destra **Modalità sviluppatore**.
3. Clicca **Carica estensione non pacchettizzata** e seleziona la cartella `desktop/kestra_bridge`.
4. Assicurati che Kestra Desktop sia acceso (avvia automaticamente il bridge su `127.0.0.1:47622`, oppure esegui `python desktop/kestra_bridge_server.py`).

## Come si usa su Monomythos
1. Apri **TikTok Studio** (Contenuti o Analytics) oppure **Meta Business Suite / Instagram**.
2. Clicca l'icona **Kestra Bridge** → **Estrai metriche ora** (oppure **Estrai + aggiorna Playbook**).
3. Le metriche arrivano sul Worker Cloudflare (`/api/missioni/monomythos/metriche`), aggiornano il **Playbook vivo** e il **REGISTA** di `montaggio.js` le applica automaticamente nei prossimi video.

## Regole di sicurezza
- Allowlist stretta di domini nel `manifest.json`.
- Parla solo con `127.0.0.1:47622` (mai verso internet direttamente).
- **Non clicca mai su Pubblica / Invia / Paga:** prepara i campi ed evidenzia il pulsante per la conferma del Capo.

## Come aggiungere un nuovo progetto (es. LinkedIn / Tirocinio)
1. Crea un file `adapters/<progetto>.js` che chiama `window.KestraAdapters.register({ id, missionId, label, match, readMetrics, prepareUpload })`.
2. Aggiungi il dominio e il file in `manifest.json`.
3. Il motore Missioni + Playbook vivo sul server funziona già senza modifiche.
