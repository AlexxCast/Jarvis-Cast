import time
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
        frames = [(i / 30, [hand(0.5 + (0.01 * i if i > 8 else 0), 0.5, "fist")]) for i in range(15)] + [(t, [hand(0.6, 0.5, "palm")]) for t in (0.6, 0.65, 0.7)]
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
        for i in range(20):  # mano aperta, poi pugno: è una presa (dal dito puntato sarebbe una selezione)
            xs.append([e for e in g.feed([hand(0.5, 0.5, "palm")], i / 30) if e["type"] == "cursor"])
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


class SelezioneVoluta(unittest.TestCase):
    """Alessio 25/11: selezionare con la mano = gesto E tenere (punta, piega l'indice, tieni), mai solo stare fermi."""

    def seq(self, shapes, g=None, x=0.5):
        g = g or kg.Gestures()
        ev, t = [], 0.0
        for shape, secs in shapes:
            for _ in range(int(secs * 30)):
                ev += [e for e in g.feed([hand(x, 0.5, shape)], t) if e["type"] != "cursor"]
                t += 1 / 30
        return [e["type"] if e["type"] != "click" else ("apri" if e.get("double") else "click") for e in ev]

    def test_punta_piega_e_tieni_seleziona(self):
        k = self.seq([("point", 0.8), ("fist", 0.7), ("point", 0.35)])
        self.assertEqual(k.count("click"), 1)
        self.assertNotIn("grab_start", k)
        self.assertEqual(k[-1], "press_end")

    def test_tenendo_di_piu_apre(self):
        k = self.seq([("point", 0.8), ("fist", 1.4), ("point", 0.2)])
        self.assertEqual((k.count("click"), k.count("apri")), (1, 1))

    def test_piegato_poco_non_fa_niente(self):
        k = self.seq([("point", 0.8), ("fist", 2 / 30), ("point", 0.4)])  # un tremolio di 2 fotogrammi
        self.assertNotIn("click", k)
        self.assertIn("press_cancel", k)

    def test_fermi_a_pensare_non_seleziona(self):
        k = self.seq([("point", 3.0)])
        self.assertEqual(k, [])

    def test_muoversi_mentre_premi_annulla(self):
        g = kg.Gestures()
        self.seq([("point", 0.8)], g=g)
        ev = []
        for i in range(25):
            ev += [e["type"] for e in g.feed([hand(0.5 + i * 0.08, 0.5, "fist")], 0.8 + i / 30)]
        self.assertIn("press_cancel", ev)
        self.assertNotIn("click", ev)
        self.assertNotIn("grab_start", ev)

    def test_da_mano_aperta_il_pugno_prende(self):
        k = self.seq([("palm", 0.8), ("fist", 0.7), ("palm", 0.3)])
        self.assertIn("grab_start", k)
        self.assertNotIn("click", k)
        self.assertIn("grab_end", k)

    def test_la_presa_non_cade_per_un_fotogramma(self):
        k = self.seq([("palm", 0.8), ("fist", 0.6), ("point", 2 / 30), ("fist", 0.3)])
        self.assertEqual(k.count("grab_start"), 1)
        self.assertNotIn("grab_end", k)

    def test_lascia_in_corsa_da_la_velocita(self):
        g = kg.Gestures()
        self.seq([("palm", 0.8), ("fist", 0.5)], g=g)
        t, end = 1.3, None
        for i in range(12):
            x = 0.5 + i * 0.03
            shape = "fist" if i < 8 else "palm"
            for e in g.feed([hand(x, 0.5, shape)], t):
                if e["type"] == "grab_end":
                    end = e
            t += 1 / 30
        self.assertIsNotNone(end)
        self.assertGreater(end["vx"], 0.3)


class DebugSera(unittest.TestCase):
    """Debug del portatile 25/11 sera: puntare fermo selezionava, il clic "non sempre va", non scorreva."""

    def test_dito_puntato_verso_la_webcam_non_e_piegato(self):
        h = hand(0.5, 0.5, "fist")  # nell'immagine l'indice sembra corto (piegato)...
        lm = [tuple(p) + (0.0,) for p in h["lm"]]
        lm[8] = lm[8][:2] + (-0.25,)  # ...ma in profondità la punta è molto più vicina alla webcam: è disteso
        lm[7] = lm[7][:2] + (-0.15,)
        self.assertFalse(kg.is_fist(lm))
        self.assertTrue(kg.is_fist([tuple(p) + (0.0,) for p in h["lm"]]))

    def test_pugno_che_sfarfalla_non_annulla_il_clic(self):
        g, ev, t = kg.Gestures(), [], 0.0
        for shape, n in (("point", 24), ("fist", 6), ("point", 2), ("fist", 14), ("point", 6)):
            for _ in range(n):
                ev += [e["type"] for e in g.feed([hand(0.5, 0.5, shape)], t)]
                t += 1 / 30
        self.assertEqual(ev.count("click"), 1)

    def test_due_dita_scorrono(self):
        def two(cx, cy, s=0.1):
            h = hand(cx, cy, "point", s)
            lm = [list(p) for p in h["lm"]]
            x = cx - s * 0.6 + s * 0.4
            lm[12] = [x, cy - s * 0.6]  # anche il medio disteso
            return {"lm": [tuple(p) for p in lm], "side": "Right"}
        g, ev, t = kg.Gestures(), [], 0.0
        for i in range(25):
            g.feed([two(0.5, 0.5)], t)
            t += 1 / 30
        for i in range(15):
            ev += [e for e in g.feed([two(0.5, 0.5 + i * 0.02)], t) if e["type"] == "scroll"]
            t += 1 / 30
        self.assertTrue(ev)
        self.assertLess(sum(e["notches"] for e in ev), -2)  # mano giù = rotellina giù, come la rotellina del mouse
        self.assertEqual(len({(e["x"], e["y"]) for e in ev}), 1)  # il puntatore resta fermo mentre scorri
        # mano ferma (solo tremolio): non scorre
        g2, ev2, t = kg.Gestures(), [], 0.0
        for i in range(60):
            ev2 += [e for e in g2.feed([two(0.5, 0.5 + (0.001 if i % 2 else 0))], t) if e["type"] == "scroll"]
            t += 1 / 30
        self.assertEqual(ev2, [])

    def test_app_storpiate(self):
        import kestra_os_comandi as kc
        apps = [{"name": "Claude", "id": "c"}, {"name": "Brave", "id": "b"}, {"name": "GitHub Desktop", "id": "g"}]
        for t, want in (("Apri Cloud.", "c"), ("ApriCloud.", "c"), ("Apply Cloud.", "c"), ("Apri breve.", "b"), ("Apri i tab.", "g")):
            self.assertEqual((kc.parse(t, apps, [], []) or {}).get("app", {}).get("id"), want, t)


class Fisica(unittest.TestCase):
    """Finestre lanciate, buttate via, agganciate ai bordi, accartocciate (idea di Iron Man 2, 25/11)."""

    def test_cosa_fa_quando_lasci(self):
        import kestra_fisica as f
        self.assertEqual(f.release_action(0.1, 0.0, (0.5, 0.5)), "drop")
        self.assertEqual(f.release_action(1.0, 0.2, (0.5, 0.5)), "fling")
        self.assertEqual(f.release_action(3.0, 0.0, (0.7, 0.5)), "out")
        self.assertEqual(f.release_action(0.0, 0.0, (0.01, 0.5)), "snap_left")
        self.assertEqual(f.release_action(0.0, 0.0, (0.99, 0.5)), "snap_right")
        self.assertEqual(f.release_action(0.0, 0.0, (0.5, 0.01)), "max")
        self.assertEqual(f.snap_rect("snap_right", (1920, 1080)), (960, 0, 960, 1080))

    def test_scivola_rallenta_e_resta_nello_schermo(self):
        import kestra_fisica as f
        fl = f.Fling((800, 300, 600, 400), 1.5, 0.0, (1920, 1080))
        xs, done = [], False
        for _ in range(120):
            x, y, done = fl.step(1 / 60)
            xs.append(x)
            if done:
                break
        self.assertTrue(done)
        self.assertGreater(max(xs), 800)
        self.assertLessEqual(max(xs), 1920 - 600)  # rimbalza sul bordo, non esce

    def test_buttata_via_esce(self):
        import kestra_fisica as f
        fl = f.Fling((800, 300, 600, 400), 3.0, 0.0, (1920, 1080), out=True)
        for _ in range(120):
            *_, done = fl.step(1 / 60)
            if done:
                break
        self.assertTrue(fl.offscreen())

    def test_accartoccia_e_video(self):
        import kestra_fisica as f
        fr = f.crumple_frames((0, 0, 800, 600))
        self.assertLess(fr[-1][2], 10)
        self.assertTrue(f.is_video("Helluva Boss - YouTube - Google Chrome"))
        self.assertFalse(f.is_video("Documento - Word"))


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

    def test_adri_croma(self):
        # debug del portatile 26/11: "Adri Croma" = apri Chrome; "Adri" da solo resta un nome
        self.assertEqual(kc_fix("Adri Croma"), "apri chrome")
        self.assertEqual(kc_fix("Adri, vieni qui"), "adri vieni qui")

    def test_frasi_normali_niente(self):
        for t in ("Grazie.", "aprile è bello", "Allora, come vedi qui, il pallino è lì", "Apre..."):
            self.assertIsNone(self.p(t), t)


def kc_fix(t):
    import kestra_os_comandi as kc
    return kc.fix_heard(kc.norm(t))


class ClicIstantaneo(unittest.TestCase):
    """Clic piegando l'indice. 26/11 sera tenuta 0,25 s; debug PC 27/11: "devo stare fermo così sopra quello per
    mezzo secondo, un po' di più" → 0,5 s, mai prima (niente clic per sbaglio)."""

    def test_clic_subito(self):
        g, t, clicks = kg.Gestures(), 0.0, []
        for _ in range(24):
            g.feed([hand(0.5, 0.5, "point")], t)
            t += 1 / 30
        for i in range(20):
            clicks += [round(t - 0.8, 3) for e in g.feed([hand(0.5, 0.5, "fist")], t) if e["type"] == "click"]
            t += 1 / 30
        self.assertEqual(len(clicks), 1)
        self.assertGreaterEqual(clicks[0], 0.45)  # dopo mezzo secondo di tenuta
        self.assertLessEqual(clicks[0], 0.6)

    def test_basta_piegare_l_indice(self):
        # medio/anulare/mignolo non chiusi del tutto: forma "other", ma l'indice è piegato → clic lo stesso
        def bent(cx=0.5, cy=0.5, s=0.1):
            h = hand(cx, cy, "fist", s)
            lm = [list(p) for p in h["lm"]]
            lm[20] = [cx - s * 0.6 + 3 * s * 0.4, cy + s * 0.25]  # mignolo a metà: né disteso né chiuso
            return {"lm": [tuple(p) for p in lm], "side": "Right"}
        g, t, ev = kg.Gestures(), 0.0, []
        for _ in range(24):
            g.feed([hand(0.5, 0.5, "point")], t)
            t += 1 / 30
        for _ in range(20):
            ev += [e["type"] for e in g.feed([bent()], t)]
            t += 1 / 30
        self.assertIn("click", ev)
        self.assertNotIn("grab_start", ev)


class RotellinaJoystick(unittest.TestCase):
    """26/11: "faccio così e scorre piano piano": la velocità dipende da quanto sposti la mano, e tenendola lì continua."""

    def test_velocita(self):
        self.assertEqual(kg.scroll_speed(0.01), 0.0)  # zona morta
        slow, fast = kg.scroll_speed(0.08), kg.scroll_speed(0.3)
        self.assertTrue(0 < slow < 4 and fast > 3 * slow)
        self.assertLess(kg.scroll_speed(-0.1), 0)
        self.assertEqual(kg.scroll_speed(5), kg.SCROLL_MAX)


class ManiWebcam(unittest.TestCase):
    def test_grandezza_per_mediapipe(self):
        # debug del portatile 26/11: a 320x180 una mano lontana o in controluce non veniva confermata
        import kestra_visione as kv
        self.assertEqual(kv.hands_size(True, 0), (640, 360))    # calibrazione: fotogramma intero
        self.assertEqual(kv.hands_size(False, 0), (320, 180))   # mano agganciata: leggero
        self.assertEqual(kv.hands_size(False, 10), (480, 270))
        self.assertEqual(kv.hands_size(False, 50), (640, 360))  # da un po' non la vede: si guarda meglio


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


class Sguardo(unittest.TestCase):
    def test_centro_del_volto_piu_grande(self):
        # occhi del busto di Kestra: seguono il volto più grande (il più vicino), coordinate 0..1
        import kestra_visione as kv
        faces = [[10, 10, 20, 20], [200, 60, 80, 100]]
        g = kv.gaze_point(faces, 320, 180)
        self.assertAlmostEqual(g["x"], 0.75, places=2)
        self.assertAlmostEqual(g["y"], (60 + 40) / 180, places=2)
        self.assertIsNone(kv.gaze_point([], 320, 180))
        self.assertIsNone(kv.gaze_point(None, 320, 180))


class Pagina(unittest.TestCase):
    def test_server_locale_non_esce_dalle_cartelle(self):
        import kestra_os as ko
        self.assertTrue((ko.OS_DIR / "os.html").exists())
        self.assertTrue((ko.OS_DIR / "os.js").exists())
        self.assertFalse(ko.DEFAULTS["os_taskbar"])  # di base barra Windows nascosta + Barra Start Kestra


class BarraStart(unittest.TestCase):
    def test_filtro_app_menu_start(self):
        import kestra_barra as kb
        folders = [
            {"name": "Internet", "icon": "🌐", "apps": [{"name": "Google Chrome", "id": "c"}, {"name": "Firefox", "id": "f"}]},
            {"name": "Giochi", "icon": "🎮", "apps": [{"name": "Steam", "id": "s"}, {"name": "Chromium Game", "id": "cg"}]},
        ]
        # Senza query, filtrato per cartella
        giochi = kb.filter_apps(folders, "", "Giochi")
        self.assertEqual([a["id"] for a in giochi], ["s", "cg"])
        # Con query "chr": inizia con "chr" viene prima di "Google Chrome"
        q = kb.filter_apps(folders, "chr")
        self.assertEqual([a["id"] for a in q], ["cg", "c"])
        # Query per nome cartella trova le app dentro
        net = kb.filter_apps(folders, "internet")
        self.assertEqual(len(net), 2)

    def test_finestre_raggruppate_per_app_e_account(self):
        # Alessio 21/12: una icona per app (non per finestra); Chrome diviso solo per account
        import kestra_barra as kb
        wins = [
            {"id": 1, "title": "Posta - Google Chrome", "app": "chrome", "exe": "chrome.exe", "profile": "Default"},
            {"id": 2, "title": "foto - Esplora file", "app": "explorer.exe", "exe": "explorer.exe"},
            {"id": 3, "title": "YouTube - Google Chrome", "app": "chrome", "exe": "chrome.exe", "profile": "Default"},
            {"id": 4, "title": "Uni - Google Chrome", "app": "chrome.userdata.profile1", "exe": "chrome.exe",
             "profile": "Profile 1", "badge": "x.ico"},
            {"id": 5, "title": "Download - Esplora file", "app": "explorer.exe", "exe": "explorer.exe"},
            {"id": 6, "title": "senza info"},
        ]
        g = kb.group_windows(wins, active=3)
        self.assertEqual([x["key"] for x in g], ["chrome", "explorer.exe", "chrome.userdata.profile1", "win:6"])
        self.assertEqual([len(x["wins"]) for x in g], [2, 2, 1, 1])
        self.assertTrue(g[0]["active"])
        self.assertEqual(g[0]["rep"], 3)  # cliccando si parte dalla finestra attiva del gruppo
        self.assertEqual(g[1]["rep"], 2)
        self.assertEqual((g[2]["profile"], g[2]["badge"]), ("Profile 1", "x.ico"))
        self.assertEqual(kb.group_windows([], 0), [])

    def test_chiave_gruppo_e_profilo_chrome(self):
        import kestra_finestre as fin
        self.assertEqual(fin.group_key("chrome.exe", "Chrome.UserData.Profile1"), "chrome.userdata.profile1")
        self.assertEqual(fin.group_key("Explorer.EXE", ""), "explorer.exe")
        self.assertEqual(fin.chrome_profile_dir(
            r"C:\Users\a\AppData\Local\Google\Chrome\User Data\Profile 1\Google Profile.ico,0"), "Profile 1")
        self.assertEqual(fin.chrome_profile_dir(
            r"C:\Users\a\AppData\Local\Google\Chrome\User Data\Default\Google Profile.ico,0"), "Default")
        self.assertEqual(fin.chrome_profile_dir(r"C:\Program Files\App\app.exe,0"), "")
        self.assertEqual(fin.chrome_profile_dir(""), "")

    def test_registrazione_barra_esclude_hwnd(self):
        import kestra_os as ko
        s = ko.Shell()
        s.bar_register([12345, 67890], height=48)
        self.assertIn(12345, s._mine())
        self.assertIn(67890, s._mine())
        self.assertEqual(s._bar_height, 48)

    def test_file_trascinato_sopra_icona_apre_la_finestra(self):
        # 26/11/2026: "quando trascino un file sopra alle icone della barra Start si deve aprire"
        import kestra_barra as kb
        d = kb.DragHover()
        top, icons = 1036, [(100, 138, 11), (143, 181, 22)]
        u = lambda t, x, down=True, here=False, move=False, y=1050: d.update(t, down, here, move, x, y, top, icons)
        self.assertIsNone(u(0.0, 120))
        self.assertIsNone(u(0.2, 121))
        self.assertEqual(u(0.5, 122), 11)          # fermo sull'icona: si apre
        self.assertIsNone(u(0.9, 122))             # una volta sola
        self.assertIsNone(u(1.0, 150))             # passa all'altra icona
        self.assertEqual(u(1.5, 150), 22)
        self.assertIsNone(u(1.6, 150, down=False))  # lasciato il tasto
        # click premuto sulla barra stessa, finestra spostata col mouse o cursore sopra la barra: niente
        for kw in ({"here": True}, {"move": True}, {"y": 900}):
            d.reset()
            self.assertIsNone(u(0.0, 120, **kw))
            self.assertIsNone(u(1.0, 120, **kw))
        # passaggio veloce sopra un'icona: non apre
        d.reset()
        self.assertIsNone(u(0.0, 120))
        self.assertIsNone(u(0.2, 160))
        self.assertIsNone(u(0.3, 300))
        self.assertIsNone(u(1.0, 300))

    def test_barra_azione_drop_focus(self):
        import kestra_os as ko
        seen = []
        orig = ko.fin.raise_for_drop
        ko.fin.raise_for_drop = seen.append
        try:
            self.assertEqual(ko.Shell().bar_action({"action": "drop_focus", "id": 777}), {"ok": True})
        finally:
            ko.fin.raise_for_drop = orig
        self.assertEqual(seen, [777])

    def test_webcam_del_debug_solo_col_debug_acceso(self):
        import kestra_os as ko
        s = ko.Shell()
        s._debug_cache = (time.time() + 60, {"active": False, "elapsed": 0})
        self.assertIsNone(s.debug_webcam())  # debug spento: nessuna immagine a nessuno

        class V:
            last_frame = "frame"
            status = "accesa"

            def is_alive(self):
                return True

            @staticmethod
            def jpeg(f, w, q):
                import base64
                return base64.b64encode(b"jpg").decode()
        s._vision = V()
        s._debug_cache = (time.time() + 60, {"active": True, "elapsed": 3})
        self.assertEqual(s.debug_webcam(), b"jpg")


if __name__ == "__main__":
    unittest.main()


class DebugSera2611(unittest.TestCase):
    """Debug del PC 26/11 sera (23:26): scatto = pulizia, scorrimento che segue la mano, mani solo guardando, Chrome."""

    def _engage(self, g, shape="palm", x=0.3, y=0.5, n=20):
        t = 0.0
        for _ in range(n):
            g.feed([hand(x, y, shape)], t)
            t += 1 / 30
        return t

    def test_scatto_di_lato_chiude(self):
        g = kg.Gestures()
        t = self._engage(g)
        ev = []
        for i in range(8):  # 0,4 schermi in ~0,13 s, di lato
            ev += g.feed([hand(0.3 + i * 0.06, 0.5, "palm")], t)
            t += 1 / 60
        fl = [e for e in ev if e["type"] == "flick"]
        self.assertEqual(len(fl), 1)
        self.assertAlmostEqual(fl[0]["x"], 0.3 / 1, delta=0.2)  # parte da dove era la mano (sopra la finestra)

    def test_abbassare_il_braccio_non_chiude(self):
        g = kg.Gestures()
        t = self._engage(g, y=0.3)
        ev = []
        for i in range(8):  # giù, veloce: il braccio che torna a riposo
            ev += g.feed([hand(0.3, 0.3 + i * 0.07, "palm")], t)
            t += 1 / 60
        self.assertFalse([e for e in ev if e["type"] == "flick"])

    def test_scatto_spento(self):
        g = kg.Gestures(kg.settings_from({"scatto": False}))
        t = self._engage(g)
        ev = []
        for i in range(8):
            ev += g.feed([hand(0.3 + i * 0.06, 0.5, "palm")], t)
            t += 1 / 60
        self.assertFalse([e for e in ev if e["type"] == "flick"])

    @staticmethod
    def two(cx, cy, s=0.1):
        h = hand(cx, cy, "point", s)
        lm = [list(p) for p in h["lm"]]
        lm[12] = [cx - s * 0.6 + s * 0.4, cy - s * 0.6]
        return {"lm": [tuple(p) for p in lm], "side": "Right"}

    def test_scorre_solo_mentre_muovi(self):
        g, t = kg.Gestures(), 0.0
        for _ in range(25):
            g.feed([self.two(0.5, 0.5)], t)
            t += 1 / 30
        moving = []
        for i in range(10):
            moving += [e for e in g.feed([self.two(0.5, 0.5 + i * 0.02)], t) if e["type"] == "scroll"]
            t += 1 / 30
        still = []
        for _ in range(40):  # mano ferma più giù: col joystick scorrerebbe ancora, ora si ferma
            still += [e for e in g.feed([self.two(0.5, 0.68)], t) if e["type"] == "scroll"]
            t += 1 / 30
        self.assertLess(sum(e["notches"] for e in moving), -1)
        self.assertGreater(sum(e["notches"] for e in still), -0.5)

    def test_due_dita_che_sfarfallano_non_interrompono(self):
        g, t = kg.Gestures(), 0.0
        for _ in range(25):
            g.feed([self.two(0.5, 0.5)], t)
            t += 1 / 30
        ev = []
        for i in range(12):
            shape = self.two(0.5, 0.5 + i * 0.02) if i % 4 else hand(0.5, 0.5 + i * 0.02, "point")
            ev += g.feed([shape], t)
            t += 1 / 30
        kinds = [e["type"] for e in ev]
        self.assertNotIn("press", kinds)
        self.assertNotIn("click", kinds)
        self.assertIn("scroll", kinds)

    def test_sguardo(self):
        import kestra_visione as kv
        dritto = [0, 0, 100, 100, 40, 40, 60, 40, 50, 55, 42, 70, 58, 70, 0.9]
        girato = [0, 0, 100, 100, 40, 40, 60, 40, 62, 55, 48, 70, 62, 70, 0.9]
        giu = [0, 0, 100, 100, 40, 40, 60, 40, 50, 68, 42, 70, 58, 70, 0.9]
        self.assertTrue(kv.facing(dritto))
        self.assertFalse(kv.facing(girato))
        self.assertFalse(kv.facing(giu))
        self.assertTrue(kv.attention_allows(100, 0, 0, 0))          # mai controllato: come prima
        self.assertTrue(kv.attention_allows(100, 99.9, 99.8, 99.9))  # guarda
        self.assertFalse(kv.attention_allows(100, 99.9, 98, 99.9))   # guarda altrove da 2 s
        self.assertTrue(kv.attention_allows(100, 99.9, 0, 10))       # webcam senza volti da 90 s: non blocca

    def test_chrome_col_profilo(self):
        self.assertTrue(cat.is_chrome("Chrome"))
        self.assertTrue(cat.is_chrome(r"C:\Program Files\Google\Chrome\Application\chrome.exe"))
        self.assertFalse(cat.is_chrome("Chrome._crx_abcdef"))
        state = {"profile": {"last_used": "Profile 2", "info_cache": {
            "Default": {"name": "Persona 1"}, "Profile 2": {"name": "Alessio", "gaia_name": "Alexx Cast"}}}}
        self.assertEqual(cat.chrome_profile(state), "Profile 2")
        self.assertEqual(cat.chrome_profile(state, "alexx cast"), "Profile 2")
        self.assertEqual(cat.chrome_profile(state, "persona 1"), "Default")
        self.assertEqual(cat.chrome_profile({}), "Default")

    def test_chrome_scegli_profilo_ogni_volta(self):
        from unittest import mock
        with mock.patch.object(cat, "chrome_exe", return_value="chrome.exe"):
            self.assertEqual(cat.chrome_cmd("", choose=True), ["chrome.exe"])  # "Chi usa Chrome?"
            self.assertEqual(cat.chrome_cmd("alexx cast", choose=True)[0], "chrome.exe")
            self.assertIn("--profile-directory=", " ".join(cat.chrome_cmd("alexx cast", choose=True)))  # chiesto apposta
            self.assertIn("--profile-directory=", " ".join(cat.chrome_cmd("")))  # opzione spenta: come prima

    def test_apriamo(self):
        import kestra_os_comandi as kc
        c = kc.parse("Apriamo Chrome.", [{"name": "Google Chrome", "id": "Chrome"}], [], [])
        self.assertEqual((c or {}).get("do"), "launch")


class DebugPC2711(unittest.TestCase):
    """Debug PC 27/11 sera: selezione presa come pugno, rotellina che chiudeva le finestre, account di Chrome."""

    @staticmethod
    def thumb_on_index(cx=0.5, cy=0.5, s=0.1):
        """Indice piegato col pollice appoggiato sopra (come nella webcam): sembrava un pizzico."""
        h = hand(cx, cy, "fist", s)
        lm = [list(p) for p in h["lm"]]
        lm[8] = [cx - s * 0.6, cy + s * 0.6]  # indice piegato a metà: non ancora un pugno
        lm[4] = [lm[8][0] + s * 0.02, lm[8][1] - s * 0.02]
        return {"lm": [tuple(p) for p in lm], "side": "Right"}

    def test_pollice_sull_indice_piegato_seleziona_non_prende(self):
        lm = self.thumb_on_index()["lm"]
        self.assertLess(kg.pinch_ratio(lm), 0.33)  # sembra un pizzico...
        self.assertFalse(kg.is_fist(lm))           # ...e non è ancora un pugno
        g, t, ev = kg.Gestures(), 0.0, []
        for _ in range(24):
            g.feed([hand(0.5, 0.5, "point")], t)
            t += 1 / 30
        # point → "pizzico" (pollice sull'indice) → pugno: prima diventava una presa
        for i in range(24):
            h = self.thumb_on_index() if i < 8 else hand(0.5, 0.5, "fist")
            ev += [e["type"] for e in g.feed([h], t)]
            t += 1 / 30
        self.assertIn("click", ev)
        self.assertNotIn("grab_start", ev)

    def test_v_con_anulare_mezzo_su(self):
        h = hand(0.5, 0.5, "palm")
        lm = [list(p) for p in h["lm"]]
        s, cx, cy = 0.1, 0.5, 0.5
        for i in (2, 3):  # anulare e mignolo a metà
            tip, pip = kg.FINGERS[i]
            lm[tip] = [cx - s * 0.6 + i * s * 0.4, cy + s * 0.25]
        self.assertTrue(kg.two_up([tuple(p) for p in lm]))
        self.assertFalse(kg.two_up(hand(0.5, 0.5, "palm")["lm"]))

    def test_scorrimento_continua_a_mano_aperta(self):
        def v(cy):
            h = hand(0.5, cy, "palm")
            lm = [list(p) for p in h["lm"]]
            s, cx = 0.1, 0.5
            for i in (2, 3):
                tip, pip = kg.FINGERS[i]
                lm[tip] = [cx - s * 0.6 + i * s * 0.4, cy + s * 0.9]
            return {"lm": [tuple(p) for p in lm], "side": "Right"}
        g, t, ev = kg.Gestures(), 0.0, []
        for _ in range(20):
            g.feed([v(0.4)], t)
            t += 1 / 30
        y = 0.4
        for i in range(20):  # la mano si apre mentre scende: continua a scorrere, niente scatto né presa
            y += 0.01
            ev += g.feed([hand(0.5, y, "palm") if i > 4 else v(y)], t)
            t += 1 / 30
        kinds = [e["type"] for e in ev]
        self.assertGreater(sum(1 for e in ev if e["type"] == "scroll" and e["notches"] < 0), 5)
        self.assertNotIn("flick", kinds)
        self.assertNotIn("grab_start", kinds)

    def test_lancio_in_giu_non_chiude(self):
        import kestra_fisica as f
        self.assertEqual(f.release_action(0.3, 3.0, (0.5, 0.5)), "fling")   # mano che scende veloce: non chiude
        self.assertEqual(f.release_action(3.0, 0.4, (0.5, 0.5)), "out")     # di lato e forte: chiude come prima

    def test_tenuta_regolabile(self):
        self.assertEqual(kg.settings_from({"tieni": 0.8})["select_hold"], 0.8)
        self.assertEqual(kg.settings_from({})["select_hold"], kg.SELECT_HOLD_S)

    def test_account_chrome(self):
        state = {"profile": {"last_used": "Profile 2", "info_cache": {
            "Default": {"name": "Persona 1", "user_name": "a@x.it"},
            "Profile 2": {"name": "Alexx", "gaia_given_name": "Alessio", "user_name": "b@x.it"},
            "Profile 3": {"name": "Ospite", "is_ephemeral": True}}}}
        ps = cat.chrome_profiles(state)
        self.assertEqual([p["dir"] for p in ps], ["Profile 2", "Default"])  # l'ultimo usato per primo
        self.assertEqual(ps[0]["name"], "Alessio")
        self.assertEqual(ps[0]["email"], "b@x.it")
        self.assertEqual(cat.chrome_profiles({}), [])

    def test_comandi_a_voce(self):
        import kestra_os_comandi as kc
        self.assertEqual(kc.debug_command("Ferma de bag."), "off")
        self.assertEqual(kc.debug_command("Chiudi i debugg."), "off")
        apps = [{"name": "Google Chrome", "id": "chrome"}]
        self.assertEqual(kc.parse("Clicchiamo su Crom.", apps)["do"], "launch")
        self.assertEqual(kc.parse("clicca su quello", apps)["do"], "click")
