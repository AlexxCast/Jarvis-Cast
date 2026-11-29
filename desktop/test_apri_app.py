# -*- coding: utf-8 -*-
"""'Apri Claude' sul PC (28/11): si apre il collegamento vero, si controlla che la finestra arrivi, sennò il sito."""
import unittest

import kestra_app_catalogo as cat


class WindowFor(unittest.TestCase):
    def test_nuova_finestra_col_nome(self):
        wins = [(1, "Esplora file"), (7, "Nuova chat - Claude")]
        self.assertEqual(cat.window_for("Claude", {1}, wins), 7)

    def test_gia_aperta(self):
        self.assertEqual(cat.window_for("Claude", {5}, [(5, "Claude")]), 5)

    def test_parola_intera(self):
        self.assertEqual(cat.window_for("Claude", set(), [(3, "claudette.txt - Blocco note")]), 0)

    def test_nome_corto_o_numeri(self):
        self.assertEqual(cat.window_for("7", set(), [(3, "7-Zip")]), 0)


class Collegamento(unittest.TestCase):
    LINKS = [{"name": "Claude", "path": r"C:\x\Programs\Claude.lnk", "folder": ""},
             {"name": "Claude", "path": r"C:\x\Programs\Applicazioni Chrome\Claude.lnk", "folder": "Applicazioni Chrome"},
             {"name": "Sito", "path": r"C:\x\Sito.url", "folder": ""}]

    def test_web_app_chrome_preferisce_cartella_chrome(self):
        p = cat.shortcut_for("Claude", "Chrome._crx_fmpnlaolkdacoja.UserData.Profile2", self.LINKS)
        self.assertTrue(p.endswith(r"Applicazioni Chrome\Claude.lnk"))

    def test_niente_url_e_niente_nome(self):
        self.assertEqual(cat.shortcut_for("Sito", "", self.LINKS), "")
        self.assertEqual(cat.shortcut_for("", "", self.LINKS), "")

    def test_web_app(self):
        self.assertTrue(cat.is_chrome_web_app("Chrome._crx_fmpnlaolkdacoja.UserData.Profile2"))
        self.assertFalse(cat.is_chrome_web_app("Chrome"))


class Sito(unittest.TestCase):
    def test_claude(self):
        self.assertEqual(cat.web_fallback("Claude"), "https://claude.ai/new")
        self.assertEqual(cat.web_fallback("WhatsApp"), "https://web.whatsapp.com")
        self.assertEqual(cat.web_fallback("Blender 4.3"), "")


class LaunchChecked(unittest.TestCase):
    def setUp(self):  # le prove non toccano il file vero delle app rotte
        import tempfile, pathlib
        self.tmp = tempfile.TemporaryDirectory()
        self.old = cat.ROTTE
        cat.ROTTE = pathlib.Path(self.tmp.name) / "rotte.json"

    def tearDown(self):
        cat.ROTTE = self.old
        self.tmp.cleanup()

    def run_it(self, frames, name="Claude"):
        frames = list(frames)
        seen, focused, opened, said = [], [], [], []

        def windows():
            w = frames.pop(0) if len(frames) > 1 else frames[0]
            seen.append(w)
            return w
        res = cat.launch_checked({"name": name, "id": "Chrome._crx_x.UserData.Profile2"}, log=lambda s: None,
                                 say=said.append, wait_s=2, windows_fn=windows, focus_fn=focused.append,
                                 open_url=lambda u, *a: opened.append(u), sleep=lambda s: None)
        return res, focused, opened, said

    def test_finestra_arriva(self):
        res, focused, opened, said = self.run_it([[(1, "Esplora")], [(1, "Esplora")], [(1, "Esplora"), (9, "Claude")]])
        self.assertEqual((res, focused, opened, said), ("app", [9], [], []))

    def test_non_arriva_apre_il_sito(self):
        res, focused, opened, said = self.run_it([[(1, "Esplora")]])
        self.assertEqual((res, opened, said), ("sito", ["https://claude.ai/new"], []))

    def test_non_arriva_e_niente_sito_lo_dice(self):
        res, focused, opened, said = self.run_it([[(1, "Esplora")]], name="Blender")
        self.assertEqual(res, "niente")
        self.assertEqual(len(said), 1)
        self.assertIn("Blender", said[0])

    def test_gia_aperta_la_porta_davanti(self):
        res, focused, opened, said = self.run_it([[(4, "Progetto B2 - Claude")]])
        self.assertEqual((res, focused, opened), ("gia_aperta", [4], []))


class Ricorda(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.TemporaryDirectory()
        self.old = cat.ROTTE
        cat.ROTTE = pathlib.Path(self.tmp.name) / "rotte.json"

    def tearDown(self):
        cat.ROTTE = self.old
        self.tmp.cleanup()

    def go(self, calls):
        opened = []
        res = cat.launch_checked({"name": "Claude", "id": "Chrome._crx_x"}, log=lambda s: None, wait_s=1,
                                 windows_fn=lambda: (calls.append(1), [(1, "Esplora")])[1], focus_fn=lambda h: None,
                                 open_url=lambda u, *a: opened.append(u), sleep=lambda s: None)
        return res, opened

    def test_la_seconda_volta_va_diretta_al_sito(self):
        calls = []
        self.assertEqual(self.go(calls)[0], "sito")
        n = len(calls)
        res, opened = self.go(calls)
        self.assertEqual((res, opened, len(calls)), ("sito", ["https://claude.ai/new"], n))  # nessuna attesa


if __name__ == "__main__":
    unittest.main()
