# Occhio di Kestra (XIAO ESP32S3 Sense)

La XIAO ESP32S3 Sense diventa la telecamera di Kestra in rete. Sul PC fisso (che non ha webcam) Kestra OS la usa
da sola per riconoscerti in volto, per "mi vedi?" e per la webcam del debug. Il portatile continua con la sua webcam
(mani), il telefono resta per le foto.

- Flusso: `http://kestra-occhio.local:81/stream`
- Una foto: `http://kestra-occhio.local/foto`
- Stato: `http://kestra-occhio.local/stato`
- La lucina arancione della scheda è accesa solo mentre qualcuno guarda il flusso.

Prima di accendere: aggancia l'antenna piccola alla scheda, senza il Wi-Fi è debolissimo.

## Caricare il programma (una volta)

Tutto su E:, niente su C:.

1. Installa **Arduino IDE 2** scegliendo la cartella `E:\Arduino\IDE`.
2. Aprilo e chiudilo una volta. Poi apri `%USERPROFILE%\.arduinoIDE\arduino-cli.yaml` col Blocco note e metti:
   ```yaml
   directories:
     data: E:\Arduino\data
     downloads: E:\Arduino\staging
     user: E:\Arduino\sketch
   ```
   Così il pacchetto ESP32 (più di 1 GB) finisce su E:.
3. File › Preferenze › "URL aggiuntive per il gestore schede":
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
4. Gestore schede: cerca **esp32** (di Espressif) e installalo.
5. Copia `segreti.esempio.h` come `segreti.h` (stessa cartella) e scrivi nome e password del Wi-Fi.
   La `CHIAVE` è facoltativa ma consigliata: senza, chiunque sia sulla tua rete può vedere la telecamera.
6. Apri `E:\Jarvis-Cast\hardware\kestra_occhio\kestra_occhio.ino`.
7. Strumenti › Scheda: **XIAO_ESP32S3**. Strumenti › PSRAM: **OPI PSRAM** (senza, l'immagine è piccola).
   Scegli la porta USB e premi Carica. Se non carica: tieni premuto il tasto **B** (boot), premi **R** (reset), lascia B, riprova.
8. Monitor seriale a 115200: scrive l'indirizzo, per esempio `http://192.168.1.50`. Apri nel browser
   `http://kestra-occhio.local:81/stream` (con la chiave: `...stream?k=CHIAVE`): devi vederti.

## Sul PC fisso

- Se il PC non ha webcam, Kestra OS prova da solo l'occhio quando parte. Non serve toccare niente.
- Per usarlo sempre (anche se un giorno attacchi una webcam), in `E:\Jarvis-Cast\desktop\config.local.json`:
  ```json
  "os_camera": "occhio"
  ```
- Con la chiave, o se `kestra-occhio.local` non si trova, scrivi l'indirizzo intero:
  ```json
  "os_occhio": "http://192.168.1.50:81/stream?k=CHIAVE"
  ```
  (meglio fissare l'indirizzo della scheda nel router, così non cambia).
- Se l'immagine è capovolta per come hai messo la scheda: in `kestra_occhio.ino` cambia `set_vflip` / `set_hmirror` da 0 a 1.

## Limiti onesti

- In Wi-Fi arrivano circa 10-15 foto al secondo a 640x480, con un piccolo ritardo. Bene per volto, presenza e foto;
  per i gesti delle mani la webcam del portatile resta migliore.
- Il microfono della scheda non è ancora usato: è il prossimo passo (il server accetta già il suo audio su `/api/transcribe`).
