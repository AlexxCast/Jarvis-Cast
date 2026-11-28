import tempfile
import unittest
from pathlib import Path

import numpy as np

import kestra_ascolto as ka
import kestra_vocabolario as kv


class Vocabolario(unittest.TestCase):
    """Alessio 25/11: gli errori frequenti ("Abre croma", "Apricromo") si imparano da soli."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "v.json"
        self.sent = []
        self.v = kv.Vocab(self.path, push=None, log=lambda m: None)

    def tearDown(self):
        self.dir.cleanup()

    def test_coppie_come_sul_server(self):
        self.assertEqual(kv.learn_pairs("Abre croma.", "apri chrome"), [("abre", "apri"), ("croma", "chrome")])
        self.assertEqual(kv.learn_pairs("Apricromo.", "apri chrome"), [("apricromo", "apri chrome")])
        self.assertEqual(kv.learn_pairs("apri spotify", "apri chrome"), [])

    def test_fallito_poi_riuscito_impara_e_salva(self):
        self.v.note_local("abre croma", False, True, now=100)
        self.v.note_local("apri chrome", True, True, now=110)
        self.assertEqual(self.v.fix("Abre croma."), "apri chrome.")
        self.assertEqual(kv.Vocab(self.path).fix("abre croma"), "apri chrome")  # resta dopo il riavvio

    def test_troppo_tardi_o_domande_niente(self):
        self.v.note_local("abre croma", False, True, now=100)
        self.v.note_local("apri chrome", True, True, now=200)
        self.v.note_local("che ore sono", False, False, now=300)
        self.assertEqual(self.v.vocab, {})

    def test_dal_telefono(self):
        self.v.merge({"uotsap": {"to": "whatsapp", "n": 1}})
        self.assertEqual(self.v.fix("apri uotsap"), "apri whatsapp")

    def test_il_microfono_usa_il_vocabolario(self):
        done = []
        lst = ka.Listener(send=lambda t, f: {"reply": ""}, speak=lambda t: None, log=lambda m: None,
                          transcriber=lambda a: "Abre croma.", stream_factory=lambda cb: None,
                          claim=lambda: True, release=lambda: None,
                          local=lambda t, woke=True: done.append(t) or {"reply": ""},
                          fix=lambda t: kv.fix_text(t, {"abre": {"to": "apri"}, "croma": {"to": "chrome"}}))
        lst._beep = lambda: None
        lst.handle(np.zeros(16000, dtype=np.float32))
        self.assertEqual(done, ["apri chrome."])


class InsegnareAMano(unittest.TestCase):
    """Alessio 25/11 sera: "implementa un'opzione per inserire a mano se non capisce"."""

    def test_frasi_per_insegnare(self):
        self.assertEqual(kv.parse_teach("Kestra, quando dico cloud intendo Claude"), ("cloud", "claude"))
        self.assertEqual(kv.parse_teach("se dico i tab intendo GitHub Desktop"), ("i tab", "github desktop"))
        self.assertEqual(kv.parse_teach("quando dico apri cloud intendo apri Claude"), ("cloud", "claude"))
        self.assertIsNone(kv.parse_teach("ricorda che Marco è mio cugino"))
        self.assertIsNone(kv.parse_teach("cosa vuol dire resilienza"))
        self.assertIsNone(kv.parse_teach("la vita vuol dire amore"))

    def test_aggiungi_togli_e_rilettura(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "v.json"
            a, b = kv.Vocab(path), kv.Vocab(path)  # Kestra OS e il demone: due processi, un file
            a.add([("cloud", "Claude")])
            self.assertEqual(b.fix("apri cloud"), "apri claude")  # l'altro lo rilegge da solo
            self.assertEqual(a.items()[0]["right"], "claude")
            a.remove("cloud")
            self.assertEqual(b.fix("apri cloud"), "apri cloud")


class Suono(unittest.TestCase):
    """Le storpiature dei nomi delle app si riconoscono dal suono, per tutte le app (non solo una lista)."""

    def test_nomi_storpiati(self):
        import kestra_os_comandi as kc
        names = ["Claude", "Brave", "GitHub Desktop", "Google Chrome", "Steam", "WhatsApp", "Discord", "Microsoft Word",
                 "Spotify", "Telegram", "Antigravity", "Blender 4.3"]
        apps = [{"name": n, "id": n} for n in names]
        for heard, want in (("clod", "Claude"), ("brev", "Brave"), ("gitab", "GitHub Desktop"), ("kroma", "Google Chrome"),
                            ("uotsap", "WhatsApp"), ("discorde", "Discord"), ("uord", "Microsoft Word"),
                            ("spotifai", "Spotify"), ("telegramma", "Telegram"), ("antigraviti", "Antigravity")):
            got = (kc.parse("apri " + heard, apps, [], []) or {}).get("app", {}).get("name")
            self.assertEqual(got, want, heard)
        for heard in ("la porta", "il treno", "una mela", "scrivania", "cloudflare"):
            self.assertIsNone(kc.parse("apri " + heard, apps, [], []), heard)


if __name__ == "__main__":
    unittest.main()
