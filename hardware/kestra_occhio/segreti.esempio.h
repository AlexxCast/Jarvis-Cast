// Copia questo file come  segreti.h  (nella stessa cartella) e scrivi i tuoi dati.
// segreti.h è in .gitignore: password e chiave non finiscono nel repo.

#define WIFI_NOME "nome-del-wifi"
#define WIFI_PASSWORD "password-del-wifi"

// Facoltativa ma consigliata: senza questa chiave nessuno sulla tua rete vede la telecamera.
// Lettere e numeri, senza spazi. Poi in desktop/config.local.json:
//   "os_occhio": "http://kestra-occhio.local:81/stream?k=LA-TUA-CHIAVE"
#define CHIAVE ""
