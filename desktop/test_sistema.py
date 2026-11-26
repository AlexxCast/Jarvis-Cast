"""Prove dei controlli di sistema (kestra_sistema), delle abitudini dei widget (kestra_abitudini) e della barra."""
import time
import unittest

import kestra_abitudini as ab
import kestra_sistema as sis

IF_IT = """
Nel sistema è presente 1 interfaccia:

    Nome                   : Wi-Fi
    Descrizione            : Intel(R) Wi-Fi 6 AX201 160MHz
    Stato                  : connesso
    SSID                   : Casa-5G
    BSSID                  : aa:bb:cc:dd:ee:ff
    Tipo di rete           : Infrastruttura
    Tipo frequenza radio   : 802.11ax
    Autenticazione         : WPA2-Personal
    Canale                 : 36
    Velocità ricezione (Mbps)  : 1201
    Segnale                : 92%
    Profilo                : Casa-5G
"""

IF_EN_OFF = """
    Name                   : Wi-Fi
    State                  : disconnected
    Radio status           : Hardware On
"""

NETS_IT = """
Interfaccia nome : Wi-Fi
Al momento sono visibili 3 reti.

SSID 1 : Casa-5G
    Tipo di rete            : Infrastruttura
    Autenticazione          : WPA2-Personal
    Crittografia            : CCMP
    BSSID 1                 : aa:bb:cc:dd:ee:ff
         Segnale            : 92%
         Utilizzo canale    : 22 (8 %)
         Canale             : 36
    BSSID 2                 : aa:bb:cc:dd:ee:00
         Segnale            : 40%

SSID 2 : Bar-Gratis
    Tipo di rete            : Infrastruttura
    Autenticazione          : Aperta
    Crittografia            : Nessuna
    BSSID 1                 : 11:22:33:44:55:66
         Segnale            : 61%

SSID 3 :
    Tipo di rete            : Infrastruttura
    Autenticazione          : WPA2-Personal
    BSSID 1                 : 99:22:33:44:55:66
         Segnale            : 30%
"""

PROFILES_IT = """
Profili nell'interfaccia Wi-Fi:

Profili Criteri di gruppo (sola lettura)
---------------------------------
    <Nessuno>

Profili utente
-------------
    Tutti i profili utente    : Casa-5G
    Tutti i profili utente    : Hotspot di Alessio
"""


class Netsh(unittest.TestCase):
    def test_interfaccia_italiano(self):
        i = sis.parse_interfaces(IF_IT)
        self.assertEqual(i["ssid"], "Casa-5G")
        self.assertTrue(i["connected"])
        self.assertEqual(i["signal"], 92)
        self.assertEqual(i["name"], "Wi-Fi")

    def test_interfaccia_scollegata(self):
        i = sis.parse_interfaces(IF_EN_OFF)
        self.assertFalse(i["connected"])
        self.assertEqual(i["ssid"], "")

    def test_reti(self):
        n = sis.parse_networks(NETS_IT)
        self.assertEqual([x["ssid"] for x in n], ["Casa-5G", "Bar-Gratis"])  # le reti senza nome non si mostrano
        self.assertEqual(n[0]["signal"], 92)   # non l'utilizzo del canale, non il BSSID più debole
        self.assertTrue(n[0]["secure"])
        self.assertFalse(n[1]["secure"])

    def test_profili(self):
        self.assertEqual(sis.parse_profiles(PROFILES_IT), {"Casa-5G", "Hotspot di Alessio"})

    def test_profilo_xml(self):
        x = sis.wifi_profile_xml("Lab & Uni", "p<w>")
        self.assertIn("<name>Lab &amp; Uni</name>", x)
        self.assertIn("<keyMaterial>p&lt;w&gt;</keyMaterial>", x)
        self.assertIn("4C6162202620556E69", x)  # nome in esadecimale
        self.assertIn("<authentication>open</authentication>", sis.wifi_profile_xml("Bar"))

    def test_bluetooth(self):
        out = '[{"name":"WH-1000XM4","connected":false},{"name":"WH-1000XM4","connected":true},{"name":"Microsoft Bluetooth Enumerator","connected":false},{"name":"MX Master 3","connected":false}]'
        self.assertEqual(sis.parse_bt_json(out), [{"name": "WH-1000XM4", "connected": True}, {"name": "MX Master 3", "connected": False}])
        self.assertEqual(sis.parse_bt_json('{"name":"Watch","connected":true}'), [{"name": "Watch", "connected": True}])
        self.assertEqual(sis.parse_bt_json("niente"), [])

    def test_nomi_mixer(self):
        self.assertEqual(sis.app_label("chrome.exe"), "Chrome")
        self.assertEqual(sis.app_label("Joytify.exe"), "Joytify")


DAY = 86400


def at(day, hour, minute=0):
    """Un istante locale: oggi - day giorni, all'ora data."""
    t = time.localtime()
    base = time.mktime((t.tm_year, t.tm_mon, t.tm_mday, hour, minute, 0, 0, 0, -1))
    return base - day * DAY


class Abitudini(unittest.TestCase):
    def test_propone_widget_per_abitudine_a_quest_ora(self):
        now = at(0, 17, 40)
        data = {"events": [{"t": at(d, 17, 30), "k": "app", "v": "Joytify", "f": "Musica e film"} for d in (1, 2, 4)]}
        p = ab.suggest(data, {"L": ["app", "oggi"], "R": ["agenda"]}, now)
        self.assertEqual((p["op"], p["widget"]), ("add", "musica"))
        self.assertIn("Joytify", p["text"])
        self.assertEqual(p["col"], "R")  # nella colonna con meno widget

    def test_niente_se_poche_volte_o_altra_ora(self):
        now = at(0, 9, 0)
        data = {"events": [{"t": at(d, 17, 30), "k": "app", "v": "Joytify"} for d in (1, 2, 4)]}
        self.assertIsNone(ab.suggest(data, ab.DEFAULT_LAYOUT, now))
        data = {"events": [{"t": at(d, 9, 10), "k": "app", "v": "Joytify"} for d in (1, 1, 2)]}  # 2 giorni soli
        self.assertIsNone(ab.suggest(data, ab.DEFAULT_LAYOUT, now))

    def test_un_no_vale_un_mese(self):
        now = at(0, 17, 40)
        data = {"events": [{"t": at(d, 17, 30), "k": "app", "v": "Spotify"} for d in (1, 2, 3)], "no": {"add:musica": now - 5 * DAY}}
        self.assertIsNone(ab.suggest(data, ab.DEFAULT_LAYOUT, now))

    def test_propone_di_togliere_widget_mai_usato(self):
        now = time.time()
        layout = {"L": ["app"], "R": ["gesti", "agenda"]}
        data = {"since": {"gesti": now - 20 * DAY, "agenda": now - 20 * DAY, "app": now - 20 * DAY},
                "events": [{"t": now - DAY, "k": "widget", "v": "agenda"}]}
        p = ab.suggest(data, layout, now)
        self.assertEqual((p["op"], p["widget"]), ("remove", "gesti"))
        # l'App non si toglie mai, e un widget appena messo nemmeno
        data["since"]["gesti"] = now - 2 * DAY
        self.assertIsNone(ab.suggest(data, layout, now))

    def test_applica_e_normalizza(self):
        l = ab.apply({"L": ["app"], "R": ["agenda", "gesti"]}, {"op": "add", "widget": "musica", "col": "R"})
        self.assertEqual(l["R"][0], "musica")
        l = ab.apply(l, {"op": "remove", "widget": "gesti"})
        self.assertNotIn("gesti", l["R"])
        self.assertEqual(ab.normalize({"L": ["app", "app", "boh"], "R": []}), {"L": ["app"], "R": []})
        self.assertEqual(ab.normalize(None), ab.DEFAULT_LAYOUT)

    def test_da_quando_e_sullo_schermo(self):
        d = ab.track_since({"since": {"meteo": 1.0}}, {"L": ["app"], "R": ["agenda"]}, 50.0)
        self.assertEqual(d["since"], {"app": 50.0, "agenda": 50.0})


class Barra(unittest.TestCase):
    def test_tacche(self):
        import kestra_barra as kb
        self.assertEqual(kb.signal_bars(20), "▂")
        self.assertEqual(kb.signal_bars(70), "▂▄▆")
        self.assertEqual(kb.signal_bars(95), "▂▄▆█")


if __name__ == "__main__":
    unittest.main()
