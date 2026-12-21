// Occhio di Kestra: XIAO ESP32S3 Sense come telecamera in rete per Kestra OS (PC fisso).
//
// Cosa fa:
//   - si collega al Wi-Fi di casa e si fa trovare come  kestra-occhio.local
//   - http://kestra-occhio.local:81/stream  flusso MJPEG (lo legge desktop/kestra_occhio.py)
//   - http://kestra-occhio.local/foto       una foto JPEG
//   - http://kestra-occhio.local/stato      stato in JSON (Wi-Fi, memoria, chi guarda)
//   - la lucina arancione della scheda resta ACCESA finché qualcuno guarda il flusso: così sai sempre quando vede.
//   - se in segreti.h c'è una CHIAVE, ogni indirizzo vuole ?k=CHIAVE (chi è sulla tua rete senza chiave non vede niente).
//
// Come caricarlo: istruzioni in hardware/kestra_occhio/LEGGIMI.md (Arduino IDE, scheda "XIAO_ESP32S3", PSRAM "OPI PSRAM").

#include "esp_camera.h"
#include "esp_http_server.h"
#include <ESPmDNS.h>
#include <WiFi.h>

#include "segreti.h"  // copia segreti.esempio.h in segreti.h e scrivi lì nome e password del Wi-Fi (segreti.h non va nel repo)

#ifndef CHIAVE
#define CHIAVE ""
#endif

#define NOME_RETE "kestra-occhio"
#define LED_PIN 21  // lucina arancione sulla XIAO ESP32S3 (accesa con LOW)

// Piedini della telecamera della XIAO ESP32S3 Sense (scheda telecamera OV2640/OV3660 di Seeed)
#define PWDN_GPIO_NUM -1
#define RESET_GPIO_NUM -1
#define XCLK_GPIO_NUM 10
#define SIOD_GPIO_NUM 40
#define SIOC_GPIO_NUM 39
#define Y9_GPIO_NUM 48
#define Y8_GPIO_NUM 11
#define Y7_GPIO_NUM 12
#define Y6_GPIO_NUM 14
#define Y5_GPIO_NUM 16
#define Y4_GPIO_NUM 18
#define Y3_GPIO_NUM 17
#define Y2_GPIO_NUM 15
#define VSYNC_GPIO_NUM 38
#define HREF_GPIO_NUM 47
#define PCLK_GPIO_NUM 13

#define CONFINE "kestraframe"
static const char *TIPO_FLUSSO = "multipart/x-mixed-replace;boundary=" CONFINE;
static const char *SEPARATORE = "\r\n--" CONFINE "\r\n";
static const char *TESTA_FOTO = "Content-Type: image/jpeg\r\nContent-Length: %u\r\n\r\n";

static httpd_handle_t server_foto = NULL;
static httpd_handle_t server_flusso = NULL;
static volatile int spettatori = 0;
static unsigned long foto_inviate = 0;

// --- chiave: ?k=CHIAVE ---
static bool chiave_ok(httpd_req_t *req) {
  if (strlen(CHIAVE) == 0) return true;
  char query[96] = {0};
  char k[64] = {0};
  if (httpd_req_get_url_query_str(req, query, sizeof(query)) != ESP_OK) return false;
  if (httpd_query_key_value(query, "k", k, sizeof(k)) != ESP_OK) return false;
  return strcmp(k, CHIAVE) == 0;
}

static esp_err_t rifiuta(httpd_req_t *req) {
  httpd_resp_set_status(req, "403 Forbidden");
  httpd_resp_set_type(req, "text/plain");
  return httpd_resp_sendstr(req, "Chiave sbagliata o mancante (?k=...)");
}

static void luce() { digitalWrite(LED_PIN, spettatori > 0 ? LOW : HIGH); }

// --- /foto ---
static esp_err_t foto(httpd_req_t *req) {
  if (!chiave_ok(req)) return rifiuta(req);
  camera_fb_t *fb = esp_camera_fb_get();
  if (!fb) {
    httpd_resp_send_500(req);
    return ESP_FAIL;
  }
  httpd_resp_set_type(req, "image/jpeg");
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  esp_err_t r = httpd_resp_send(req, (const char *)fb->buf, fb->len);
  esp_camera_fb_return(fb);
  return r;
}

// --- /stato ---
static esp_err_t stato(httpd_req_t *req) {
  if (!chiave_ok(req)) return rifiuta(req);
  char json[256];
  snprintf(json, sizeof(json),
           "{\"nome\":\"%s\",\"ip\":\"%s\",\"wifi_dbm\":%d,\"spettatori\":%d,\"foto\":%lu,\"psram_libera\":%u,\"acceso_da_s\":%lu}",
           NOME_RETE, WiFi.localIP().toString().c_str(), (int)WiFi.RSSI(), (int)spettatori, foto_inviate,
           (unsigned)ESP.getFreePsram(), (unsigned long)(millis() / 1000));
  httpd_resp_set_type(req, "application/json");
  return httpd_resp_sendstr(req, json);
}

// --- /stream (porta 81) ---
static esp_err_t flusso(httpd_req_t *req) {
  if (!chiave_ok(req)) return rifiuta(req);
  esp_err_t r = httpd_resp_set_type(req, TIPO_FLUSSO);
  if (r != ESP_OK) return r;
  httpd_resp_set_hdr(req, "Cache-Control", "no-store");
  spettatori++;
  luce();
  char testa[64];
  while (true) {
    camera_fb_t *fb = esp_camera_fb_get();
    if (!fb) {
      r = ESP_FAIL;
      break;
    }
    size_t n = snprintf(testa, sizeof(testa), TESTA_FOTO, (unsigned)fb->len);
    r = httpd_resp_send_chunk(req, SEPARATORE, strlen(SEPARATORE));
    if (r == ESP_OK) r = httpd_resp_send_chunk(req, testa, n);
    if (r == ESP_OK) r = httpd_resp_send_chunk(req, (const char *)fb->buf, fb->len);
    esp_camera_fb_return(fb);
    if (r != ESP_OK) break;  // il PC ha chiuso: smetto
    foto_inviate++;
  }
  spettatori--;
  luce();
  return r;
}

static void registra(httpd_handle_t h, const char *uri, esp_err_t (*fn)(httpd_req_t *)) {
  httpd_uri_t u = {};
  u.uri = uri;
  u.method = HTTP_GET;
  u.handler = fn;
  httpd_register_uri_handler(h, &u);
}

static void avvia_server() {
  httpd_config_t cfg = HTTPD_DEFAULT_CONFIG();
  cfg.server_port = 80;
  cfg.ctrl_port = 32768;
  if (httpd_start(&server_foto, &cfg) == ESP_OK) {
    registra(server_foto, "/foto", foto);
    registra(server_foto, "/stato", stato);
    registra(server_foto, "/", stato);
  }
  // Il flusso ha un server suo, così /foto e /stato rispondono anche mentre il PC guarda.
  cfg.server_port = 81;
  cfg.ctrl_port = 32769;
  if (httpd_start(&server_flusso, &cfg) == ESP_OK) {
    registra(server_flusso, "/stream", flusso);
  }
}

static bool avvia_telecamera() {
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
  c.pin_d0 = Y2_GPIO_NUM;
  c.pin_d1 = Y3_GPIO_NUM;
  c.pin_d2 = Y4_GPIO_NUM;
  c.pin_d3 = Y5_GPIO_NUM;
  c.pin_d4 = Y6_GPIO_NUM;
  c.pin_d5 = Y7_GPIO_NUM;
  c.pin_d6 = Y8_GPIO_NUM;
  c.pin_d7 = Y9_GPIO_NUM;
  c.pin_xclk = XCLK_GPIO_NUM;
  c.pin_pclk = PCLK_GPIO_NUM;
  c.pin_vsync = VSYNC_GPIO_NUM;
  c.pin_href = HREF_GPIO_NUM;
  c.pin_sccb_sda = SIOD_GPIO_NUM;
  c.pin_sccb_scl = SIOC_GPIO_NUM;
  c.pin_pwdn = PWDN_GPIO_NUM;
  c.pin_reset = RESET_GPIO_NUM;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_JPEG;
  // 640x480: basta per volto e mani (Kestra OS lavora a 640x360) e regge ~15 foto al secondo in Wi-Fi.
  c.frame_size = FRAMESIZE_VGA;
  c.jpeg_quality = 12;  // 10 = più bella e pesante, 15 = più leggera
  c.fb_count = 2;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  c.grab_mode = CAMERA_GRAB_LATEST;  // sempre la foto di adesso, mai una in coda
  if (!psramFound()) {               // senza PSRAM (opzione sbagliata in Arduino): più piccola, ma parte
    c.frame_size = FRAMESIZE_QVGA;
    c.fb_count = 1;
    c.fb_location = CAMERA_FB_IN_DRAM;
    Serial.println("ATTENZIONE: PSRAM spenta. In Arduino: Strumenti > PSRAM > OPI PSRAM.");
  }
  if (esp_camera_init(&c) != ESP_OK) return false;
  sensor_t *s = esp_camera_sensor_get();
  if (s) {
    // Se l'immagine arriva capovolta o specchiata per come hai montato la scheda, cambia qui (0/1).
    s->set_vflip(s, 0);
    s->set_hmirror(s, 0);
  }
  return true;
}

static void collega_wifi() {
  WiFi.mode(WIFI_STA);
  WiFi.setHostname(NOME_RETE);
  WiFi.setSleep(false);  // meno ritardo nelle immagini
  WiFi.begin(WIFI_NOME, WIFI_PASSWORD);
  Serial.print("Wi-Fi");
  unsigned long t = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t < 20000) {
    digitalWrite(LED_PIN, !digitalRead(LED_PIN));  // lampeggia mentre si collega
    delay(250);
    Serial.print(".");
  }
  digitalWrite(LED_PIN, HIGH);
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("Collegato. Indirizzo: http://%s  (oppure http://%s.local)\n", WiFi.localIP().toString().c_str(), NOME_RETE);
    Serial.printf("Flusso per Kestra: http://%s:81/stream%s%s\n", WiFi.localIP().toString().c_str(),
                  strlen(CHIAVE) ? "?k=" : "", CHIAVE);
    MDNS.end();
    if (MDNS.begin(NOME_RETE)) MDNS.addService("http", "tcp", 80);
  } else {
    Serial.println("Wi-Fi non trovato: controlla nome e password in segreti.h. Riprovo.");
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH);
  delay(300);
  Serial.println("\nOcchio di Kestra (XIAO ESP32S3 Sense)");
  if (!avvia_telecamera()) {
    Serial.println("Telecamera non trovata: la schedina con la telecamera è agganciata bene? Riavvio tra 5 s.");
    delay(5000);
    ESP.restart();
  }
  collega_wifi();
  avvia_server();
}

void loop() {
  static unsigned long ultimo = 0;
  if (millis() - ultimo > 10000) {  // ogni 10 s: se il Wi-Fi è caduto mi ricollego
    ultimo = millis();
    if (WiFi.status() != WL_CONNECTED) {
      WiFi.disconnect();
      collega_wifi();
    }
  }
  delay(100);
}
