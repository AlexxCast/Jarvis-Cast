"""Prove della modalità debug (python -m unittest test_debug): schermo finto, cartella temporanea."""
import json
import tempfile
import time
import unittest
import zipfile
from pathlib import Path

import kestra_debug as kd
import kestra_os_comandi as kc


class ComandoDebug(unittest.TestCase):
    def test_a_voce(self):
        for t in ["Kestra, avvia debug", "attiva la modalità debug", "avvia il debug", "debug"]:
            self.assertEqual(kc.debug_command(t), "on", t)
        for t in ["ferma debug", "Kestra stop debug", "spegni il debug", "fine debug"]:
            self.assertEqual(kc.debug_command(t), "off", t)
        self.assertIsNone(kc.debug_command("debug", woke=False))  # senza "Kestra" la parola da sola non basta
        self.assertEqual(kc.debug_command("avvia debug", woke=False), "on")
        for t in ["apri steam", "che cos'è il debug di un programma"]:
            self.assertIsNone(kc.debug_command(t), t)


class Registrazione(unittest.TestCase):
    def test_schermo_e_trascrizione_in_uno_zip(self):
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            (base / "jarvis_bg.log").write_text("[vecchio] prima del debug\n", encoding="utf-8")
            rec = kd.Recorder(grab=lambda: b"\xff\xd8finto\xff\xd9", out_dir=base / "debug", base=base, fps=20)
            rec.start()
            with open(base / "jarvis_bg.log", "a", encoding="utf-8") as f:
                f.write("[ora] Tu (voce): apri steam\n")
            rec.note("Microfono ha sentito: 'kestra apri steam'")
            time.sleep(0.25)
            path = rec.stop()
            self.assertTrue(path.exists())
            with zipfile.ZipFile(path) as z:
                names = z.namelist()
                self.assertIn("guarda.html", names)
                self.assertTrue(any(n.startswith("schermo/") for n in names))
                txt = z.read("trascrizione.txt").decode("utf-8")
                info = json.loads(z.read("info.json"))
            self.assertIn("apri steam", txt)
            self.assertIn("Microfono ha sentito", txt)
            self.assertNotIn("prima del debug", txt)  # solo quello successo durante il debug
            self.assertGreater(info["schermate"], 1)
            self.assertTrue((path.parent / path.stem / "guarda.html").exists())

    def test_senza_pillow_registra_comunque_il_testo(self):
        def broken():
            raise ImportError("No module named PIL")
        with tempfile.TemporaryDirectory() as d:
            rec = kd.Recorder(grab=broken, out_dir=Path(d) / "debug", base=Path(d), fps=20)
            rec.start()
            time.sleep(0.1)
            path = rec.stop()
            with zipfile.ZipFile(path) as z:
                self.assertIn("Schermo non registrato", z.read("trascrizione.txt").decode("utf-8"))

    def test_note_solo_col_debug_acceso(self):
        kd.note("niente")  # spento: non fa nulla e non si rompe
        self.assertFalse(kd.active())


if __name__ == "__main__":
    unittest.main()
