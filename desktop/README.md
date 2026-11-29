# Jarvis Desktop (App e System Manager per PC Windows)

Questa cartella contiene l'applicazione **Jarvis Desktop** per collegare il tuo PC Windows allo stesso cervello di Jarvis che usi sullo smartphone.

## Come avviarla sul PC

1. Fai doppio clic su **`Avvia_Jarvis_PC.bat`** (oppure esegui `python jarvis_desktop.py`).
2. Al primo avvio incolla l'**Indirizzo Server** (es. `jarvis.tuonome.workers.dev`) e il **Token (`JARVIS_TOKEN`)** e premi **Salva e Connetti**.
3. Premi **Apri Sfera 3D / Web App** per aprire l'interfaccia completa di Jarvis in una finestra dedicata sul desktop.

## Cosa può fare Jarvis sul PC (anche comandato dal telefono!)

Finché `Jarvis Desktop` è aperto sul computer, il PC compare **Online** nella scheda **Altro → Dispositivi** e puoi dire a Jarvis (dal telefono o dal PC):

- *"Jarvis apri Chrome sul PC"* / *"apri VS Code sul computer"* / *"apri Esplora File sul PC"*
- *"Jarvis cerca musica rock su YouTube sul PC"*
- *"Jarvis metti in pausa sul PC"* / *"alza il volume sul PC"* / *"blocca il PC"*
- *"Jarvis qual è lo stato del PC?"* (ti legge l'uso della RAM e la finestra attiva sul computer)

## Parlare con Kestra dal PC (microfono)

Utile quando il telefono è lontano (per esempio sul comodino) e tu sei alla scrivania.

1. Una volta sola: doppio clic su **`Installa_Ascolto.bat`** (installa `faster-whisper`, `sounddevice`, `numpy`).
2. Apri Kestra Desktop e attiva **Ascolta "Kestra" dal microfono del PC**. La prima volta scarica il modello vocale (circa 500 MB).
3. Di' *"Kestra, che ore sono?"* oppure solo *"Kestra"*, aspetta il bip e poi la richiesta. Risponde dalle casse del PC.

- Il riconoscimento è offline sul PC e conosce già il nome "Kestra"; lavora solo quando qualcuno parla.
- Si attiva solo se il nome è detto per chiamarla (all'inizio, o alla fine di una frase breve), non a ogni parola simile.
- Se ti fa una domanda, puoi rispondere per qualche secondo senza ripetere il nome.
- Va bene il microfono della webcam; da 2-3 metri è meglio un microfono USB da conferenza.
- Opzioni in `config.local.json`: `"listen_model"` (`"small"` predefinito, `"base"` per PC lenti, `"medium"` per PC potenti) e `"listen_device"` (numero del microfono, se non è quello predefinito).
- I messaggi dell'ascolto finiscono in `jarvis_bg.log`.

## Kestra usa il PC passo passo

Kestra può fare cose dentro i programmi del PC come fa sul telefono: legge la finestra in primo piano (pulsanti, campi, link, menu), sceglie una mossa alla volta e la esegue.

1. Una volta sola: doppio clic su **`Installa_Agente_PC.bat`** (installa `uiautomation` e `psutil`).
2. Riavvia Kestra Desktop.
3. Di' per esempio *"Kestra, sul PC scrivi in Word una lista della spesa"*, *"Kestra, sul PC leggimi lo schermo"*, *"Kestra, sul PC manda una mail a Marco su Outlook"*.

- Prima di inviare, pubblicare, pagare o cancellare si ferma e chiede: rispondi "sì, procedi" o "no".
- Non scrive mai nei campi password.
- Si ferma da sola dopo 20 passi o se la finestra non risponde come previsto.

## Kestra sempre sopra lo schermo (HUD)

1. Una volta sola: doppio clic su **`Installa_HUD.bat`** (installa `pywebview` e `keyboard`).
2. Riavvia Kestra Desktop: il logo di Kestra compare in alto a destra, sopra tutte le finestre.
3. Quando chiedi qualcosa dal PC (a voce o con un clic sul logo / Ctrl+Spazio) la risposta compare in una finestrella con fonti, immagini e grafici, e sparisce da sola.
4. "Kestra, metti musica lo-fi" la fa partire in sottofondo nel mini-lettore (⏸ pausa, ▣ mostra il video, ✕ chiudi).

Per spegnerlo: in `config.local.json` metti `"hud": false`.

## Più PC (fisso, portatile…)

Puoi installare Kestra Desktop su quanti PC vuoi, con lo stesso indirizzo e lo stesso token: ognuno compare come dispositivo a sé in **Altro → Dispositivi**.

1. Sull'altro PC: installa Python 3 (spunta *Add python.exe to PATH*), copia questa cartella e avvia **`Avvia_Jarvis_PC.bat`**.
2. Poi, una volta sola: `Installa_HUD.bat`, `Installa_Agente_PC.bat` (e `Installa_Ascolto.bat` se vuoi il microfono), infine `Installa_Avvio_Automatico.bat`.

Come sceglie Kestra il PC:
- se lo nomini: *"apri Chrome **sul portatile**"*, *"metti musica **sul fisso**"* o il nome del PC (Kestra capisce da sola se un PC è portatile: ha la batteria);
- se chiedi dal PC, i comandi restano su quel PC;
- altrimenti va al PC acceso che hai toccato per ultimo (tastiera o mouse).

Finestrelle e musica dell'HUD compaiono solo sul PC scelto. Per dare un nome tuo al PC metti in `config.local.json` per esempio `"pc_name": "portatile camera"`.

## Kestra OS: Kestra al posto del desktop di Windows
Avvia una volta **`Installa_Kestra_OS.bat`**: installa i componenti, accende Kestra OS e lo fa partire con Windows.

**Viola Lab (26/11/2026):** vetro viola e verde per ciò che è attivo (Impostazioni › "Tema Viola Lab" per tornare al nero e verde di prima). Wi-Fi, Bluetooth, volume con mixer e impostazioni rapide sono piccole icone a destra nella Barra Start: un clic apre la finestrella sopra. I lati del desktop sono widget: "✎ Personalizza" per toglierli (✕), spostarli (trascina) o aggiungerne (+). Kestra impara cosa usi e a che ora e propone come cambiarli; con "Sempre da sola" lo fa lei e te lo dice.
- Al posto del desktop c'è Kestra: al centro l'app vera di Kestra (grafo, chat, Oggi, Progetti, tutto), a sinistra le app raggruppate da sole in cartelle, a destra le finestre aperte. Kestra ascolta sempre dal microfono del PC ("Kestra…").
- Trascina un'app su un'altra cartella per spostarla: la scelta resta.
- Con la webcam: mano dominante = puntatore, pizzica e lascia = clic (il puntatore resta fermo), pugno e muovi = sposta la finestra, due pizzichi = doppio clic, due mani = ingrandisci/rimpicciolisci, mano che scorre = cambia finestra; riduci la finestra a voce ("riduci").
- Impostazioni (ingranaggio): registra il tuo volto (resta solo su questo PC), gesti solo quando vede te, blocco del PC se vai via, modalità totale (senza barra delle applicazioni).
- Windows resta sotto: programmi, file e driver non cambiano. Uscita di sicurezza **Ctrl+Alt+Fine**; per toglierlo del tutto **`Disinstalla_Kestra_OS.bat`**.

## Montaggio video (più agenti)

Di' a Kestra "montami un video per TikTok di 30 secondi" (o "con i video in E:\Riprese\Gita"). Il PC monta con un team di
agenti (vista, ascolto, regista, sottotitoli, grafica, musica, montatore, revisore tecnico e visivo), apre il video finito e
Kestra ti chiede se pubblicarlo. Tutto sta in `E:\kestra_data` (o `D:\kestra_data`), mai su C:.

- `montaggio\da_montare`: i video da montare se non dici una cartella
- `musica`: i tuoi brani (se è vuota usa una base generata); `broll`: clip di copertura
- `montaggio\lavori\<data>`: `finale.mp4`, `copertina.jpg`, `rapporto.md`, `piano.json`

A mano: `python kestra_montaggio.py --brief "reel 45 secondi, tono energico" E:\Riprese\clip1.mp4 E:\Riprese\clip2.mp4`

## Debug (registra schermo e trascrizione)

Di' "Kestra, avvia debug" (o premi Ctrl+Alt+D): Kestra registra lo schermo (una foto al secondo) e scrive tutto quello che succede, cioè le frasi sentite dal microfono, le risposte, i comandi e gli errori di Kestra Desktop, Kestra OS e HUD. Per finire di' "ferma debug" (o ripremi Ctrl+Alt+D); si ferma da sola dopo 15 minuti. Il risultato va in `desktop/debug/`: uno zip da mandare e una cartella con `guarda.html`, dove si scorrono le schermate con il testo dello stesso momento. Resta sul PC finché non lo mandi tu. Registra anche la webcam (una foto al secondo, nell'angolo di `guarda.html`; clic per ingrandirla): se Kestra OS è aperto la prende da lui, se no la apre il debug e la chiude alla fine. Per spegnerla: `"debug_webcam": false` in `config.json`.

Barra Start di Kestra OS: trascina un file sopra l'icona di una finestra aperta e tienilo fermo un attimo: quella finestra si apre davanti (anche se era ridotta), così lasci il file lì dentro, come con la barra di Windows.
