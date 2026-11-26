"""Prove della ricerca file di Kestra OS (python -m unittest test_file): niente Windows, cartella temporanea."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import kestra_file as kf
import kestra_os_comandi as kc


class Comandi(unittest.TestCase):
    def p(self, t):
        return kc.parse(t, [{"name": "Google Chrome", "id": "c"}], ["Giochi"], [])

    def test_a_voce(self):
        self.assertEqual(self.p("Apri il file tesi."), {"do": "file_open", "q": "tesi", "ext": None})
        self.assertEqual(self.p("apri il pdf di analisi 2")["ext"], (".pdf",))
        self.assertEqual(self.p("apri la foto del mare")["q"], "mare")
        self.assertEqual(self.p("cerca il documento preventivo")["do"], "file_find")
        self.assertEqual(self.p("trova tesi nei file"), {"do": "file_find", "q": "tesi", "ext": None})

    def test_restano_come_prima(self):
        self.assertEqual(self.p("apri chrome")["do"], "launch")
        self.assertEqual(self.p("apri la cartella giochi")["do"], "folder")
        self.assertIsNone(self.p("apri il video di prova"))  # i video restano nel player di Kestra
        self.assertIsNone(self.p("cerca su google il meteo"))


class Ricerca(unittest.TestCase):
    def test_punteggio(self):
        self.assertEqual(kf.score("tesi", "Tesi.docx"), 1.0)
        self.assertGreater(kf.score("tesi", "tesi_magistrale_v3.pdf"), 0.85)
        self.assertGreater(kf.score("analisi 2", "Appunti Analisi 2.pdf"), 0.7)
        self.assertLess(kf.score("tesi", "fattura.pdf"), 0.5)
        self.assertEqual(kf.rank("tesi", ["a/fattura.pdf", "b/tesi_v2.docx", "c/Tesi.docx"]), ["c/Tesi.docx", "b/tesi_v2.docx"])
        self.assertEqual(kf.rank("tesi", ["Tesi.pdf", "Tesi.docx"], ext=(".pdf",)), ["Tesi.pdf"])

    def test_giro_nelle_cartelle(self):
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            (base / "Uni" / "Fisica").mkdir(parents=True)
            (base / "Uni" / "Fisica" / "Relazione Fisica.pdf").write_text("x")
            (base / "node_modules").mkdir()
            (base / "node_modules" / "relazione fisica.js").write_text("x")
            (base / "spesa.txt").write_text("x")
            with mock.patch.object(kf, "roots", lambda: [base]):
                hits = kf.walk_search("relazione fisica")
            self.assertEqual([Path(h).name for h in hits], ["Relazione Fisica.pdf"])

    def test_esplora_file(self):
        uri = kf.explorer_search_uri("tesi magistrale")
        self.assertTrue(uri.startswith("search-ms:"))
        self.assertIn("query=tesi%20magistrale", uri)
        self.assertIn("crumb=location:", uri)

    def test_apre_solo_se_sicuro(self):
        opened = []
        with mock.patch.object(kf, "search", lambda q, ext=None, limit=20: ["C:/x/Tesi.docx", "C:/x/Tesi vecchia.docx"]), \
                mock.patch.object(kf, "open_file", opened.append), mock.patch.object(kf, "open_explorer_search", lambda q: opened.append("cerca:" + q)):
            self.assertIn("Apro Tesi.docx", kf.do({"do": "file_open", "q": "tesi"})["reply"])
            self.assertEqual(kf.strict_open("tes"), None)
        self.assertEqual(opened, ["C:/x/Tesi.docx"])


if __name__ == "__main__":
    unittest.main()
