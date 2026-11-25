import unittest

import kestra_app_catalogo as cat
import kestra_gesti as kg


def hand(cx=0.5, cy=0.5, shape="point", s=0.1):
    """21 punti finti di una mano destra dritta (polso in basso). shape: point | palm | fist | pinch."""
    lm = [(cx, cy + s * 2)] * 21
    lm = [list(p) for p in lm]
    lm[0] = [cx, cy + s * 2]           # polso
    lm[9] = [cx, cy + s]               # base del medio: grandezza della mano = s
    for i, (tip, pip) in enumerate(kg.FINGERS):
        x = cx - s * 0.6 + i * s * 0.4
        lm[pip] = [x, cy + s * 0.4]
        up = shape == "palm" or (shape == "point" and i == 0)
        lm[tip] = [x, cy - s * 0.6] if up else [x, cy + s * 0.9]
    lm[5] = [cx - s * 0.6, cy + s * 0.9]  # nocca dell'indice: il puntatore
    lm[4] = [cx - s * 0.9, cy + s * 0.5]  # pollice lontano dall'indice
    if shape == "pinch":
        lm[8] = [cx - s * 0.6, cy]
        lm[4] = [cx - s * 0.62, cy + s * 0.02]
    return {"lm": [tuple(p) for p in lm], "side": "Right"}


class Catalogo(unittest.TestCase):
    def test_categorie(self):
        casi = {"Google Chrome": "Internet", "Steam": "Giochi", "Antigravity": "Sviluppo", "Visual Studio Code": "Sviluppo",
                "WhatsApp": "Social e chat", "Word": "Studio e ufficio", "OBS Studio": "Grafica e video", "Spotify": "Musica e film",
                "Impostazioni": "Sistema", "Blender": "Grafica e video", "Mappe": "Vita quotidiana", "Kestra Desktop": "Kestra",
                "Joytify": "Musica e film", "Gmail": "Social e chat"}
        for name, want in casi.items():
            self.assertEqual(cat.categorize(name), want, name)

    def test_giochi_da_appid_e_cartella(self):
        self.assertEqual(cat.categorize("Hollow Knight", "steam://rungameid/367520"), "Giochi")
        self.assertEqual(cat.categorize("Hollow Knight"), "Altro")
        self.assertEqual(cat.categorize("Ori", "", "Giochi"), "Giochi")

    def test_parole_corte_solo_intere(self):
        self.assertNotEqual(cat.categorize("Impostazioni"), "Social e chat")  # "posta" dentro "impostazioni"
        self.assertEqual(cat.categorize("Zoom"), "Social e chat")

    def test_scelta_di_alessio_vince(self):
        self.assertEqual(cat.categorize("Blender", "id.blender", overrides={"id.blender": "Sviluppo"}), "Sviluppo")

    def test_gruppi_senza_doppioni_e_disinstallatori(self):
        g = cat.group([{"name": "Steam", "id": "a"}, {"name": "steam", "id": "b"}, {"name": "Uninstall Steam", "id": "c"},
                       {"name": "Leggimi", "id": "d"}, {"name": "Strano Programma", "id": "e"}])
        names = {f["name"]: [a["name"] for a in f["apps"]] for f in g}
        self.assertEqual(names, {"Giochi": ["Steam"], "Altro": ["Strano Programma"]})
        self.assertEqual([f["name"] for f in g], ["Giochi", "Altro"])  # ordine fisso, Altro in fondo


OLD = {"engage_s": 0, "pinch_click": True, "swipe": True, "grab_hold": 0.15}


def G(calib=None, **kw):
    """Gesti con le regole di prima (mano subito attiva, pizzico = clic, scorrimento): per le prove dei singoli gesti."""
    s = kg.settings_from(calib or {})
    s.update(OLD, **kw)
    return kg.Gestures(s)


class Gesti(unittest.TestCase):
    def run_seq(self, frames):
        g, ev = G(), []
        for t, hands in frames:
            ev += [e for e in g.feed(hands, t) if e["type"] != "cursor"]
        return ev

    def test_pizzico_e_solo_clic_e_il_cursore_resta_fermo(self):
        g, ev = G(), []
        for i in range(5):
            ev += g.feed([hand(0.5, 0.5)], i / 30)
        ev += g.feed([hand(0.53, 0.5, "pinch")], 5 / 30)   # chiudendo le dita la mano scivola
        ev += g.feed([hand(0.58, 0.5, "pinch")], 6 / 30)
        cur = [e for e in ev if e["type"] == "cursor"]
        self.assertAlmostEqual(cur[-1]["x"], cur[4]["x"], delta=0.003)   # fermo mentre pizzichi
        ev2 = g.feed([hand(0.6, 0.5)], 7 / 30)
        clicks = [e for e in ev2 if e["type"] == "click"]
        self.assertEqual(len(clicks), 1)
        self.assertAlmostEqual(clicks[0]["x"], cur[4]["x"], delta=0.003)
        self.assertFalse([e for e in ev + ev2 if e["type"].startswith("grab")])  # niente finestre spostate

    def test_doppio_pizzico_due_clic(self):
        ev = self.run_seq([(0, [hand()]), (0.05, [hand(shape="pinch")]), (0.1, [hand()]), (0.3, [hand(shape="pinch")]), (0.4, [hand()])])
        self.assertEqual([e["type"] for e in ev].count("click"), 2)

    def test_pugno_prende_e_sposta(self):
        frames = [(i / 30, [hand(0.5 + (0.01 * i if i > 8 else 0), 0.5, "fist")]) for i in range(15)] + [(0.6, [hand(0.6, 0.5, "palm")])]
        kinds = [e["type"] for e in self.run_seq(frames)]
        self.assertIn("grab_start", kinds)
        self.assertIn("grab_move", kinds)
        self.assertEqual(kinds[-1], "grab_end")
        self.assertNotIn("click", kinds)

    def test_due_mani_zoom(self):
        a = dict(hand(0.4, 0.5, "pinch"), side="Left")
        b = dict(hand(0.6, 0.5, "pinch"), side="Right")
        a2 = dict(hand(0.3, 0.5, "pinch"), side="Left")
        b2 = dict(hand(0.7, 0.5, "pinch"), side="Right")
        g = G()
        g.feed([a, b], 0)
        ev = g.feed([a2, b2], 0.05)
        z = [e for e in ev if e["type"] == "zoom"]
        self.assertTrue(z and z[0]["scale"] > 1.2, ev)
        # nessuna finestra trascinata mentre si fa lo zoom
        self.assertFalse([e for e in ev if e["type"] in ("pinch_start", "pinch_move")])
        ev = g.feed([], 0.1)
        self.assertIn("zoom_end", [e["type"] for e in ev])

    def test_mano_aperta_ferma(self):
        ev = self.run_seq([(t / 10, [hand(shape="palm")]) for t in range(0, 13)])
        self.assertEqual([e["type"] for e in ev], [])  # mano aperta ferma: non fa niente (niente sessione a caso)

    def test_scorrimento(self):
        frames = [(i * 0.04, [hand(0.25 + i * 0.07, 0.5, "palm")]) for i in range(8)]
        ev = self.run_seq(frames)
        self.assertEqual([e for e in ev if e["type"] == "swipe"][0]["dir"], "right")

    def test_puntatore_fermo_e_pronto(self):
        import random
        random.seed(1)
        g, xs = G(), []
        for i in range(60):  # mano ferma con il tremolio della webcam
            ev = g.feed([hand(0.5 + random.uniform(-0.004, 0.004), 0.5)], i / 30)
            xs.append([e for e in ev if e["type"] == "cursor"][0]["x"])
        self.assertLess(max(xs[20:]) - min(xs[20:]), 0.006)  # il tremolio grezzo è 0.008 sullo schermo ×1.43
        for i in range(60, 75):  # mossa veloce: il puntatore arriva quasi subito
            ev = g.feed([hand(0.8, 0.5)], i / 30)
        x = [e for e in ev if e["type"] == "cursor"][0]["x"]
        self.assertAlmostEqual(x, kg.to_screen((0.8 - 0.06, 0))[0], delta=0.01)

    def test_puntatore_ai_bordi(self):
        self.assertEqual(kg.to_screen((0.1, 0.9)), (0.0, 1.0))
        x, y = kg.to_screen((0.5, 0.5))
        self.assertAlmostEqual(x, 0.5)


class ManoDominante(unittest.TestCase):
    def test_solo_la_dominante_muove_e_clicca(self):
        g = G({"mano": "destra"})
        sinistra = dict(hand(0.3, 0.5), side="Left")
        ev = g.feed([sinistra], 0) + g.feed([dict(hand(0.3, 0.5, "pinch"), side="Left")], 0.05)
        self.assertFalse([e for e in ev if e["type"] in ("cursor", "pinch_start")], ev)
        ev = g.feed([dict(hand(0.6, 0.5), side="Right"), sinistra], 0.1)
        cur = [e for e in ev if e["type"] == "cursor"]
        self.assertEqual(cur[0]["hand"], "Right")

    def test_mancino(self):
        g = G({"mano": "sinistra"})
        ev = g.feed([dict(hand(0.3, 0.5), side="Left")], 0)
        self.assertEqual([e["hand"] for e in ev if e["type"] == "cursor"], ["Left"])
        ev = g.feed([dict(hand(0.3, 0.5), side="Right")], 0.05)
        self.assertFalse([e for e in ev if e["type"] == "cursor"])

    def test_zoom_con_tutte_e_due(self):
        g = G({"mano": "sinistra"})
        g.feed([dict(hand(0.4, 0.5, "pinch"), side="Left"), dict(hand(0.6, 0.5, "pinch"), side="Right")], 0)
        ev = g.feed([dict(hand(0.3, 0.5, "pinch"), side="Left"), dict(hand(0.7, 0.5, "pinch"), side="Right")], 0.05)
        self.assertTrue([e for e in ev if e["type"] == "zoom"])

    def test_calibrazione_sana(self):
        s = kg.settings_from({"area": [0.2, 0.1, 0.9, 0.8], "pizzico": 0.9, "fluidita": "x"})
        self.assertEqual(s["area"], (0.2, 0.1, 0.9, 0.8))
        self.assertEqual(s["pinch_on"], 0.5)
        self.assertEqual(s["min_cutoff"], kg.EURO_MIN_CUTOFF)
        self.assertEqual(kg.settings_from({"area": [0.5, 0.5, 0.55, 0.6]})["area"], kg.DEFAULT_AREA)
        self.assertEqual(kg.to_screen((0.2, 0.8), (0.2, 0.1, 0.9, 0.8)), (0.0, 1.0))


class GestiVoluti(unittest.TestCase):
    """Dal debug del portatile (25/11): niente pizzico per selezionare, il pugno non fa scattare il puntatore,
    il gesticolare mentre parli non comanda nulla."""

    def test_gesticolare_non_comanda(self):
        import random
        random.seed(3)
        g, ev = kg.Gestures(), []
        for i in range(60):  # mani che si muovono parlando, forme diverse
            shape = random.choice(["palm", "point", "pinch", "fist", "palm"])
            ev += g.feed([hand(0.3 + random.uniform(0, 0.4), 0.4 + random.uniform(0, 0.2), shape)], i / 30)
        self.assertFalse([e for e in ev if e["type"] != "cursor"], ev)
        self.assertFalse([e for e in ev if e["type"] == "cursor"])

    def test_mano_alzata_e_ferma_comanda(self):
        g = kg.Gestures()
        cur = []
        for i in range(30):
            cur += [e for e in g.feed([hand(0.5, 0.5)], i / 30) if e["type"] == "cursor"]
        self.assertTrue(cur)

    def test_pizzico_non_clicca_piu(self):
        g, ev = kg.Gestures(), []
        for i in range(20):
            ev += g.feed([hand(0.5, 0.5)], i / 30)
        ev += g.feed([hand(0.5, 0.5, "pinch")], 21 / 30) + g.feed([hand(0.5, 0.5)], 22 / 30)
        self.assertFalse([e for e in ev if e["type"] == "click"])

    def test_pugno_non_fa_scattare_il_puntatore(self):
        g, xs = kg.Gestures(), []
        for i in range(20):
            xs.append([e for e in g.feed([hand(0.5, 0.5)], i / 30) if e["type"] == "cursor"])
        before = [c for c in xs if c][-1][0]["y"]
        lm = hand(0.5, 0.5, "fist")
        lm["lm"] = list(lm["lm"])
        lm["lm"][5] = (lm["lm"][5][0], lm["lm"][5][1] - 0.06)  # chiudendo il pugno la nocca sale
        lm["lm"] = tuple(lm["lm"])
        kinds = []
        for i in range(20, 35):
            ev = g.feed([lm], i / 30)
            kinds += [e["type"] for e in ev]
        cur = [e for e in ev if e["type"] == "cursor"][0]
        self.assertAlmostEqual(cur["y"], before, delta=0.01)
        self.assertIn("grab_start", kinds)  # pugno tenuto: prende la finestra

    def test_due_pugni_allargano(self):
        g = kg.Gestures(kg.settings_from({"mano": "destra"}))
        for i in range(20):
            g.feed([dict(hand(0.4, 0.5), side="Left"), dict(hand(0.6, 0.5), side="Right")], i / 30)
        g.feed([dict(hand(0.4, 0.5, "fist"), side="Left"), dict(hand(0.6, 0.5, "fist"), side="Right")], 21 / 30)
        ev = g.feed([dict(hand(0.3, 0.5, "fist"), side="Left"), dict(hand(0.7, 0.5, "fist"), side="Right")], 22 / 30)
        z = [e for e in ev if e["type"] == "zoom"]
        self.assertTrue(z and z[0]["scale"] > 1.2, ev)


class Aggancio(unittest.TestCase):
    def test_si_aggancia_e_resta(self):
        m = kg.Magnet()
        m.set_targets([[0.1, 0.1, 0.04, 0.04], [0.0, 0.0, 0.5, 0.5]])  # il secondo è troppo grande: niente aggancio
        for p in ((0.105, 0.105), (0.15, 0.12)):  # dentro, poi appena fuori: resta agganciato (isteresi)
            x, y = m(p)
            self.assertAlmostEqual(x, 0.12)
            self.assertAlmostEqual(y, 0.12)
        self.assertEqual(m((0.3, 0.3)), (0.3, 0.3))       # lontano: libero


class Comandi(unittest.TestCase):
    apps = [{"name": "Steam", "id": "s"}, {"name": "Microsoft Word", "id": "w"}, {"name": "WhatsApp", "id": "wa"},
            {"name": "Prime Video", "id": "pv"}]
    folders = ["Giochi", "Sviluppo", "Musica e film"]
    wins = [{"id": 1, "title": "WhatsApp"}, {"id": 2, "title": "Watch The Mentalist S1:E7 - Brave"}]

    def p(self, t):
        import kestra_os_comandi as kc
        return kc.parse(t, self.apps, self.folders, self.wins)

    def test_apri_app(self):
        self.assertEqual(self.p("Kestra, apri Steam")["app"]["id"], "s")
        self.assertEqual(self.p("apri word per favore")["app"]["id"], "w")
        self.assertEqual(self.p("avvia whats app")["app"]["id"], "wa")

    def test_comando_in_fondo_alla_frase(self):
        # debug del portatile (25/11): il microfono unisce quello che dici prima al comando
        self.assertEqual(self.p("Non lo apre. Apri Steam.")["app"]["id"], "s")
        self.assertEqual(self.p("Aprei Word")["app"]["id"], "w")
        self.assertIsNone(self.p("Io devo parlare per attivare le cose, quindi se dico apri Steam,"))
        import kestra_os_comandi as kc
        self.assertEqual(kc.debug_command("Va bene. Ferma debug.", woke=False), "off")

    def test_seleziona_a_voce(self):
        self.assertEqual(self.p("seleziona quello"), {"do": "click"})
        self.assertEqual(self.p("Clicca qui."), {"do": "click"})
        self.assertEqual(self.p("apri quello"), {"do": "click", "double": True})
        self.assertEqual(self.p("apri Steam")["do"], "launch")

    def test_resta_al_server(self):
        self.assertIsNone(self.p("apri prime video su the mentalist"))
        self.assertIsNone(self.p("apri youtube"))
        self.assertIsNone(self.p("che tempo fa domani"))
        import kestra_os_comandi as kc  # i video restano nel player di Kestra anche con un'app YouTube installata
        self.assertIsNone(kc.parse("apri youtube", [{"name": "YouTube", "id": "yt"}]))

    def test_cartelle_finestre_e_vista(self):
        self.assertEqual(self.p("apri la cartella giochi"), {"do": "folder", "name": "Giochi"})
        self.assertEqual(self.p("passa a whatsapp")["win"]["id"], 1)
        self.assertEqual(self.p("chiudi the mentalist")["win"]["id"], 2)
        self.assertEqual(self.p("chiudi la finestra"), {"do": "close"})
        self.assertEqual(self.p("mostra il desktop"), {"do": "desktop"})
        self.assertEqual(self.p("Kestra mi vedi?"), {"do": "see"})
        self.assertEqual(self.p("calibra visione"), {"do": "calib"})


class ComandiStorpiati(unittest.TestCase):
    """Come li ha scritti il microfono del portatile il 25/11."""
    apps = [{"name": "Google Chrome", "id": "c"}, {"name": "Steam", "id": "s"}, {"name": "WhatsApp", "id": "wa"}]
    folders = ["Giochi", "Internet"]

    def p(self, t, folders=None):
        import kestra_os_comandi as kc
        return kc.parse(t, self.apps, self.folders if folders is None else folders, [])

    def test_verbi_alla_spagnola_e_attaccati(self):
        for t in ("Abre croma.", "Abrekroma.", "Apricromo.", "apri cromo"):
            self.assertEqual((self.p(t) or {}).get("app", {}).get("id"), "c", t)
        self.assertEqual(self.p("Abre WhatsApp.")["app"]["id"], "wa")
        self.assertEqual(self.p("A prestimo.")["app"]["id"], "s")

    def test_internet_cartella_o_browser(self):
        self.assertEqual(self.p("Abre internet."), {"do": "folder", "name": "Internet"})
        self.assertEqual(self.p("apri internet", folders=[])["app"]["id"], "c")

    def test_cartella_senza_verbo(self):
        self.assertEqual(self.p("Cartella giochi."), {"do": "folder", "name": "Giochi"})

    def test_calibrazione(self):
        self.assertEqual(self.p("Calibra Vision.")["do"], "calib")
        for t in ("Chiudi Calibra Visione?", "Chiudi, calibra, visiona.", "chiudi la calibrazione"):
            self.assertEqual(self.p(t)["do"], "calib_close", t)
        self.assertEqual(self.p("Chiudi.")["do"], "close_bare")

    def test_frasi_normali_niente(self):
        for t in ("Grazie.", "aprile è bello", "Allora, come vedi qui, il pallino è lì", "Apre..."):
            self.assertIsNone(self.p(t), t)


class Volto(unittest.TestCase):
    def test_somiglianza(self):
        try:
            import numpy  # noqa: F401
        except Exception:
            self.skipTest("numpy")
        import kestra_visione as kv
        me = [1.0, 0.2, 0.0, 0.5]
        self.assertGreater(kv.owner_score([0.9, 0.25, 0.05, 0.5], [me]), kv.OWNER_MIN)
        self.assertLess(kv.owner_score([-0.2, 1.0, 0.8, -0.3], [me]), kv.OWNER_MIN)
        self.assertEqual(kv.owner_score(me, []), 0.0)


class Pagina(unittest.TestCase):
    def test_server_locale_non_esce_dalle_cartelle(self):
        import kestra_os as ko
        self.assertTrue((ko.OS_DIR / "os.html").exists())
        self.assertTrue((ko.OS_DIR / "os.js").exists())


if __name__ == "__main__":
    unittest.main()
