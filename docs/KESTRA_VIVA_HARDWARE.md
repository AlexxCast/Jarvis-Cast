# Progetto "Kestra Viva": Hardware Fisico (Kestra Bot + Kestra Pin)

Questo documento raccoglie l'architettura completa, la lista della spesa con link per l'Austria (**BerryBase.at** e **Amazon.de**) e la roadmap software per dare a **Kestra** due corpi fisici collegati allo stesso cervello:

1. **Kestra Bot** — Robottino autonomo da scrivania (si muove libero sul tavolo senza cadere, ha un display che fa da faccia espressiva, un sistema autonomo di esplorazione ed emozioni, fa da **microfono centrale** e all'occorrenza da **webcam del PC**).
2. **Kestra Pin** — Dispositivo indossabile elegante (spilla/ciondolo nero opaco con telecamera e microfono, da portare sempre con sé fuori casa).

> **Già pronto (21/12/2026):** l'occhio su XIAO ESP32S3 Sense per il PC fisso. Firmware e istruzioni in [`hardware/kestra_occhio/`](../hardware/kestra_occhio/LEGGIMI.md).

Obiettivo trasversale: rendere Kestra percepita come **viva, curiosa, intraprendente e "amica"**, mantenendo sempre come scopo primario quello di **assistente affidabile, veloce e onesta**.

---

## 1. Cosa hai già nel kit (0 € — riutilizzabile subito)

Dall'inventario del kit attuale, questi moduli vengono riutilizzati direttamente su **Kestra Bot** (o sul prototipo iniziale):

| Modulo già in possesso | Ruolo nel progetto |
|---|---|
| **Micro Servo SG90 (TowerPro 9g)** | Inclinazione su/giù della testa/telecamera del robottino (tilt per guardarti o fare da webcam). |
| **Laser Ranging Module (ToF)** | Sensore ostacoli frontali sul tavolo (es. tazza, tastiera, monitor) e rilevamento presenza alla scrivania. |
| **Touch Module (sensore tattile)** | Sensore "carezza" sulla testa del robottino (reazione emotiva / stop rapido / sveglia). |
| **Hall Switch Module (magnetico)** | Sensore per il dock magnetico (rileva quando Kestra Pin o Kestra Bot sono in base di ricarica). |
| **RGB LED Module** | Luce di stato viola/verde sulla base di ricarica da scrivania. |
| **DHT11 + Atmospheric Pressure + Gas** | *(Opzionali sulla base)* Temperatura, umidità e qualità dell'aria della stanza. |
| **ESP8266 + Breadboard + cavi jumper** | Ottimo per il prototipo immediato della base/dock, mentre il Bot vero usa Raspberry Pi Zero 2 W. |

> **Nota onesta:** il `Sound Module` del kit rileva solo rumori/battito di mani (non la voce parlata) e il kit non ha telecamere. Per questo servono i componenti mirati qui sotto.

---

## 2. Lista della Spesa (BOM) con Link (Spedizione Austria / Klagenfurt)

I link puntano a **BerryBase.at** (negozio ufficiale Raspberry Pi / maker per l'Austria, prezzi vicini al listino) e **Amazon.de** (spedizione rapida a Klagenfurt).

### A. Kestra Bot — Robottino da scrivania (stima totale: ~95–125 €)

| # | Componente | A cosa serve | Prezzo stimato | Link acquisto |
|---|---|---|---:|---|
| 1 | **Raspberry Pi Zero 2 WH** *(con header GPIO già saldati)* | Cervello del robottino (`65×30 mm`), Wi-Fi/BT, Python, webcam e controllo motori. | ~19–24 € | [BerryBase.at](https://www.berrybase.at/search?search=Raspberry+Pi+Zero+2+WH) · [Amazon.de](https://www.amazon.de/s?k=Raspberry+Pi+Zero+2+WH) |
| 2 | **MicroSD 32 GB o 64 GB (A1/A2)** | Sistema operativo Raspberry Pi OS + software Kestra Bot. | ~7–10 € | [BerryBase.at](https://www.berrybase.at/search?search=microSD+32GB+SanDisk) · [Amazon.de](https://www.amazon.de/s?k=SanDisk+Ultra+32GB+microSD+A1) |
| 3 | **Raspberry Pi Camera Module 3** *(oppure OV5647 economica)* | Occhi per Computer Vision + **Webcam HD per il PC** (Module 3 ha autofocus ottimo per scrivania). | ~28–32 € *(o ~10 € OV5647)* | [BerryBase.at](https://www.berrybase.at/search?search=Raspberry+Pi+Camera+Module+3) · [Amazon.de](https://www.amazon.de/s?k=Raspberry+Pi+Camera+Module+3) |
| 4 | **Cavo Flex Camera Pi Zero (22-pin → 15-pin, 15 cm)** | **INDISPENSABILE:** il Pi Zero 2 W ha connettore camera stretto a 22 pin, la camera è 15 pin. | ~3–5 € | [BerryBase.at](https://www.berrybase.at/search?search=Flexkabel+Raspberry+Pi+Zero+Kamera) · [Amazon.de](https://www.amazon.de/s?k=Raspberry+Pi+Zero+Camera+Cable+22+to+15) |
| 5 | **ReSpeaker 2-Mics Pi HAT (Seeed Studio)** | **Microfono centrale far-field (fino a 3 m)** + uscita speaker JST + 3 LED RGB, formato esatto Pi Zero. | ~12–15 € | [BerryBase.at](https://www.berrybase.at/search?search=ReSpeaker+2-Mics+Pi+HAT) · [Amazon.de](https://www.amazon.de/s?k=ReSpeaker+2-Mics+Pi+HAT) |
| 6 | **Mini Speaker 8Ω 1W/2W con connettore JST-PH 2.0** | Voce di Kestra Bot (si collega diretto al ReSpeaker HAT senza saldature). | ~3–5 € | [BerryBase.at](https://www.berrybase.at/search?search=Lautsprecher+JST+2.0+8+Ohm) · [Amazon.de](https://www.amazon.de/s?k=Mini+Speaker+8+Ohm+JST+PH+2.0) |
| 7 | **Display IPS a colori 1.54" SPI (`ST7789`, 240×240)** | **Faccia espressiva di Kestra** (occhi viola/verde animati, umore, notifiche). | ~9–12 € | [BerryBase.at](https://www.berrybase.at/search?search=Waveshare+1.54+LCD+ST7789) · [Amazon.de](https://www.amazon.de/s?k=Waveshare+1.54+LCD+ST7789) · [Wiki](https://www.waveshare.com/wiki/1.54inch_LCD_Module) |
| 8 | **Waveshare UPS HAT (C) per Raspberry Pi Zero** *(con LiPo 1000 mAh)* | Batteria + ricarica USB-C + lettura % carica via I2C (si aggancia sotto con Pogo-Pin, lasciando liberi i GPIO). | ~16–20 € | [BerryBase.at](https://www.berrybase.at/search?search=Waveshare+UPS+HAT+C+Zero) · [Amazon.de](https://www.amazon.de/s?k=Waveshare+UPS+HAT+C+Raspberry+Pi+Zero) |
| 9 | **Driver motori duale DRV8833** | Comanda i 2 motori delle ruote avanti/indietro/rotazione sul posto (basso consumo, sicuro). | ~3–5 € | [BerryBase.at](https://www.berrybase.at/search?search=DRV8833) · [Amazon.de](https://www.amazon.de/s?k=DRV8833+Motor+Driver) |
| 10 | **2× Micro-motori N20 (6V, 100–200 RPM) + ruote gommate N20 + mini ruota pivottante** | Movimento silenzioso e preciso sul tavolo (100–150 RPM ideale per non correre troppo sulla scrivania). | ~12–16 € | [BerryBase.at](https://www.berrybase.at/search?search=N20+Getriebemotor+Rad) · [Amazon.de](https://www.amazon.de/s?k=N20+Micro+Gear+Motor+6V+100RPM+Wheel) |
| 11 | **3× Moduli IR anti-caduta `TCRT5000`** *(kit da 5 pz)* | Puntati verso il basso sul davanti/lati: appena rilevano il bordo del tavolo, il Bot frena e gira. | ~5–7 € | [BerryBase.at](https://www.berrybase.at/search?search=TCRT5000) · [Amazon.de](https://www.amazon.de/s?k=TCRT5000+IR+Sensor+Modul) |
| 12 | *(Opzionale ma comodo)* **Mini Powerbank/Batteria separata o Step-Up 5V** per i motori | Evita che gli spunti dei motori riavviino il Raspberry Pi Zero. | ~4–6 € | [BerryBase.at](https://www.berrybase.at/search?search=MT3608+Step-Up) · [Amazon.de](https://www.amazon.de/s?k=MT3608+DC-DC+Step+Up) |

---

### B. Kestra Pin — Indossabile elegante sempre con te (stima totale: ~25–32 €)

| # | Componente | A cosa serve | Prezzo stimato | Link acquisto |
|---|---|---|---:|---|
| 1 | **Seeed Studio XIAO ESP32-S3 Sense** | Schedina minuscola (`21×17,5 mm`) con **telecamera + microfono digitale + Wi-Fi/BLE + ricarica LiPo** già integrati. | ~16–18 € | [BerryBase.at](https://www.berrybase.at/search?search=XIAO+ESP32S3+Sense) · [Amazon.de](https://www.amazon.de/s?k=Seeed+Studio+XIAO+ESP32S3+Sense) · [Seeed Official](https://www.seeedstudio.com/XIAO-ESP32S3-Sense-p-5639.html) |
| 2 | **Batteria LiPo piatta 3.7V 400–500 mAh** *(formato `502535` o `503035` con PCM)* | Alimentazione sottile da incastrare dietro la schedina (dura la giornata in modalità risveglio/sleep). | ~5–7 € | [BerryBase.at](https://www.berrybase.at/search?search=LiPo+3.7V+500mAh) · [Amazon.de](https://www.amazon.de/s?k=LiPo+3.7V+500mAh+503035) |
| 3 | **Magneti al neodimio piatti (`10×2 mm` o `12×2 mm`)** | Chiusura elegante a spilla magnetica (un magnete nella scocca, uno dietro la maglietta/giacca: non rovina i vestiti). | ~5–7 € | [Amazon.de](https://www.amazon.de/s?k=Neodym+Magnete+12x2mm) |
| 4 | **Micro-pulsante tattile + 1 micro-LED WS2812B** *(opzionale)* | Risveglio rapido al tocco + illuminazione discreta del logo Kestra. | ~2–4 € | [BerryBase.at](https://www.berrybase.at/search?search=WS2812B+Mini) · [Amazon.de](https://www.amazon.de/s?k=WS2812B+Mini+LED+PCB) |

> **Attenzione importante per Kestra Pin (batteria):** prima di saldare/collegare la LiPo ai pad `BAT+` / `BAT-` sul retro del XIAO ESP32-S3, **controllare sempre la polarità** (rosso `+`, nero `-`). Inoltre il Pin lavora in **Deep Sleep / risveglio al tocco o BLE** (non streaming video continuo 24/7, che scaricherebbe una 500 mAh in ~1 ora).

> **Scocca elegante (Bot + Pin):** se non hai una stampante 3D, possiamo disegnare insieme i file `.stl` minimal nero opaco (stile cyberpunk pulito con logo Kestra) e farli stampare online in resina nera opaca a ~10–15 € (es. JLCPCB / servizi stampa 3D EU).

---

## 3. Architettura del Sistema (Come lavorano insieme)

```mermaid
flowchart TD
    Cloud["Server Kestra (Cloudflare Worker + DO)<br/>Cervello · Memoria · Mood · Arbitro Microfoni"]

    Bot["Kestra Bot (Pi Zero 2 W)<br/>Microfono Master · Display Faccia · Motori · Anti-Caduta"]
    Pin["Kestra Pin (XIAO ESP32-S3)<br/>Camera + Mic Indossabile"]
    PC["PC Windows (Kestra Desktop)<br/>CV Live (OpenCV/MediaPipe) · Webcam Virtuale · HUD"]
    Phone["Smartphone Android (App Kestra)<br/>Ponte fuori casa · Controllo telefono · Auricolari"]

    Bot <-->|"Wi-Fi (Heartbeat, Stato, Comandi)"| Cloud
    Bot <-->|"LAN Wi-Fi (Stream MJPEG + Tracking)"| PC
    Pin <-->|"BLE / Hotspot Wi-Fi"| Phone
    Phone <-->|"HTTPS"| Cloud
    PC <-->|"HTTPS"| Cloud
```

---

## 4. I 4 Pilastri Software di "Kestra Viva"

### 1. Arbitro Microfoni Anti-Sovrapposizione (PC + Telefono + Bot + Pin)
Per eliminare definitivamente le risposte doppie tra PC e Telefono (e poi far comandare il Bot):
- **Priorità automatica:** `Kestra Bot` (quando online alla scrivania) > `Kestra Pin` (quando agganciato fuori casa) > arbitraggio rapido `PC vs Telefono`.
- **Meccanismo a 0 scritture DB:** endpoint leggero in memoria sul Durable Object (`POST /api/voice/claim`) con finestra di arbitraggio di ~250 ms. Se due dispositivi sentono `"Kestra"` nello stesso istante, uno solo riceve `proceed: true` e l'altro tace immediatamente.

### 2. Computer Vision a 2 Livelli + Modalità Webcam PC
- **Livello Locale (0 crediti, sul PC in LAN o sul Bot):**
  - Rilevamento volto/persona → il Bot muove ruote e Servo SG90 per **guardarti negli occhi** quando parli.
  - Controllo attenzione (*stai guardando Kestra o parlando con altri?*) → elimina i falsi risvegli.
  - Riconoscimento gesti rapidi (es. mano aperta = stop/muto).
  - **Modalità Webcam PC:** dicendo *"Kestra, fai da webcam"*, il Bot si ferma, centra il tuo viso col servo e il demone PC (`desktop/jarvis_desktop.py`) gira il flusso video su una webcam virtuale Windows (`pyvirtualcam` / OBS Virtual Camera) usabile in Meet, Zoom o Discord.
- **Livello Cloud (`vision` di Kestra già esistente):**
  - *"Kestra, quante calorie ha questo piatto?"*, *"leggi questo foglio"*, *"cos'ho davanti?"* → scatto HD inviato direttamente al cervello Kestra.

### 3. Sistema Emotivo, Esplorazione e "Senzienza Percepita" (a 0 crediti base)
Un piccolo stato vitale condiviso tra server (`mood.js` / `initiative.js`) e Bot:
- **Parametri vitali:**
  - `curiosità` (0–100): sale quando vede oggetti nuovi sul tavolo, quando esplora o quando apri un nuovo argomento/progetto.
  - `energia` (0–100): segue ora del giorno e livello batteria reale (letto dall'UPS HAT via I2C).
  - `umore`: già gestito da `mood.js`, tradotto in **espressioni animate sugli occhi** del display 1.54" (curiosa, divertita, concentrata, assonnata, fiera, sorpresa).
  - `focus_capo`: calcolato dall'attività del PC (tastiera/mouse/finestra attiva) → se sei immerso nel lavoro o in call, **Kestra non interrompe mai**, ti fa solo compagnia silenziosa.
- **Comportamento esplorativo autonomo sul tavolo:**
  - A riposo, ogni tanto si sveglia, fa brevi spostamenti lenti controllando continuamente i **3 sensori IR anti-caduta** e il **Laser frontale**, osserva un oggetto nuovo e può annotarlo nel suo **Taccuino delle Curiosità**.
- **Amica intraprendente, Assistente prima di tutto:**
  - Nei momenti liberi (max 2–4 spunti al giorno, mai nelle ore di silenzio) può proporre un'idea sui tuoi progetti, farti una domanda genuina o commentare qualcosa che ha visto.
  - Appena le dai un compito da assistente (dieta, palestra, PC, telefono, studio), passa immediatamente in modalità operativa rapida e onesta (nessuna azione inventata, conferme invariate).

---

## 5. Roadmap Operativa

1. **Fase 1 (Subito, software — 0 €):**
   - Implementare nel server e nei client l'**Arbitro Microfoni Anti-Sovrapposizione** (risolve subito PC + Telefono).
   - Aggiungere il supporto `kind: 'robot'` e `kind: 'wearable'` in `server/src/devices.js` e il nucleo **Kestra Viva** (stato vitale + taccuino curiosità + iniziative rispettose).
2. **Fase 2 (Subito, con il kit attuale — 0 €):**
   - Collegare **ESP8266 + Servo SG90 + Touch + Laser + LED RGB** su breadboard come primo prototipo collegato al PC.
3. **Fase 3 (Arrivo pezzi Kestra Bot):**
   - Montaggio **Pi Zero 2 W + ReSpeaker + Camera + Display IPS + UPS + Motori N20 + Anti-caduta**, firmware Python del Bot (faccia espressiva, esplorazione sicura, webcam PC).
4. **Fase 4 (Arrivo pezzi Kestra Pin):**
   - Montaggio **XIAO ESP32-S3 Sense + LiPo + magneti + scocca**, firmware sleep/risveglio e ponte con l'app Android Kestra.


---

## Aggiornamento: Configurazione 2-in-1 Budget (~55 €) riutilizzando il kit già posseduto

Dopo l'inventario del kit già in possesso di Alessio (OLED Screen, L9110S Motor Driver, 1× motore TT giallo, 1× IR Obstacle, Servo SG90, Laser Ranging, MPU6050, Passive Buzzer, Touch Module, Hall Switch, Vibration Module, PIR Motion, RGB LED), la spesa totale scende a **~55 €** adottando l'architettura **2-in-1 a testa magnetica staccabile**:

- **Testa staccabile (= Kestra Pin fuori casa / Testa del Bot sulla scrivania):** `Seeed XIAO ESP32-S3 Sense` (`SE-113991115`, BerryBase.at, 22,90 €) + LiPo 500 mAh (`LP-503035-J`) + magneti al neodimio (Amazon.de).
- **Corpo su ruote (scrivania):** `ESP32 DevKit` (~6–7 €, sostituisce l'ESP-01 del kit che ha troppi pochi pin) + 1× motore TT `ADA3777` (il 2° è già nel kit) + 2× ruote nere `ADA3757` + 1× `KY-033` IR anti-caduta (il 2° è già nel kit) + LiPo 1200 mAh (`LP-503562-J`) + caricatore USB-C `TP4056` (`CHB-C-LIT1A`), collegati ai moduli già presenti nel kit (OLED, L9110S, SG90, Laser, Touch, Buzzer, LED RGB).
