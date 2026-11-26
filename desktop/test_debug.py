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

    def test_parole_in_piu_davanti(self):
        # debug del portatile 26/11: "Ci hanno detto chiudi modalità debug" andava al modello ("Chiusa, Capo") e il
        # debug restava acceso
        self.assertEqual(kc.debug_command("Ci hanno detto chiudi modalità debug."), "off")
        self.assertEqual(kc.debug_command("Ci hanno detto chiudi modalità debug.", woke=False), "off")
        self.assertEqual(kc.debug_command("allora attiva il debug"), "on")
        self.assertEqual(kc.debug_command("Un po' di modalità debug."), "ask")  # verbo storpiato: mai al modello
        self.assertIsNone(kc.debug_command("Un po' di modalità debug.", woke=False))
        self.assertIsNone(kc.debug_command("ieri ho fatto il debug per tre ore e poi sono andato a cena con mio fratello"))

    def test_debug_del_pomeriggio(self):
        # debug del portatile 26/11 ore 17
        self.assertEqual(kc.debug_command("Il debug è attivo, giusto?"), "status")
        self.assertEqual(kc.debug_command("Il debug è attivo, giusto?", woke=False), "status")
        self.assertEqual(kc.debug_command("Apri il debug allora.", woke=False), "on")
        self.assertEqual(kc.debug_command("Chiudi debbato.", woke=False), "off")
        self.assertEqual(kc.debug_command("Chiudi modalità debug."), "off")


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
        self.assertEqual(kd.status(), {"active": False, "elapsed": 0})

    def test_comandi_demone_e_ponte_tcp(self):
        import socket
        import threading
        # Verifica handle_daemon_command e daemon_call su un socket locale finto (senza aprire Explorer)
        orig_open = kd.open_folder
        orig_out = kd.OUT_DIR
        spoken = []
        with tempfile.TemporaryDirectory() as d:
            kd.open_folder = lambda p: None
            kd.OUT_DIR = Path(d) / "debug"
            srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            srv.bind(("127.0.0.1", 0))
            port = srv.getsockname()[1]
            srv.listen(4)
            stop_srv = threading.Event()

            def serve():
                srv.settimeout(0.2)
                while not stop_srv.is_set():
                    try:
                        conn, _ = srv.accept()
                    except socket.timeout:
                        continue
                    except OSError:
                        break
                    with conn:
                        raw = conn.recv(128).decode("utf-8", errors="ignore").strip()
                        out = kd.handle_daemon_command(raw, log=lambda m: None, speak=spoken.append)
                        if out is not None:
                            conn.sendall(json.dumps(out).encode("utf-8"))

            t = threading.Thread(target=serve, daemon=True)
            t.start()
            try:
                st0 = kd.daemon_call("status", port=port)
                self.assertEqual(st0["active"], False)
                res_on = kd.daemon_call("toggle", port=port)
                self.assertTrue(res_on["active"])
                self.assertIn("Debug acceso", res_on["msg"])
                st1 = kd.daemon_call("status", port=port)
                self.assertTrue(st1["active"])
                res_off = kd.daemon_call("toggle", port=port)
                self.assertFalse(res_off["active"])
                self.assertIn("Debug salvato", res_off["msg"])
                self.assertEqual(len(spoken), 2)
            finally:
                stop_srv.set()
                srv.close()
                t.join(1.0)
                kd.open_folder = orig_open
                kd.OUT_DIR = orig_out


class Webcam(unittest.TestCase):
    """26/11/2026: "quando c'è il debug registra anche dalla webcam"."""

    def test_webcam_nello_zip_e_nella_pagina(self):
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            cam = lambda: (b"\xff\xd8cam\xff\xd9", "kestra-os")
            rec = kd.Recorder(grab=lambda: b"\xff\xd8finto\xff\xd9", out_dir=base / "debug", base=base, fps=20, cam=cam)
            rec.start()
            time.sleep(0.25)
            path = rec.stop()
            with zipfile.ZipFile(path) as z:
                names = z.namelist()
                info = json.loads(z.read("info.json"))
                page = z.read("guarda.html").decode("utf-8")
                txt = z.read("trascrizione.txt").decode("utf-8")
            self.assertTrue(any(n.startswith("webcam/") for n in names))
            self.assertGreater(info["webcam"], 1)
            self.assertIn("webcam/00000.jpg", page)
            self.assertIn("Webcam presa da Kestra OS", txt)
            self.assertTrue((path.parent / path.stem / "webcam" / "00000.jpg").exists())

    def test_senza_webcam_lo_scrive_e_registra_lo_schermo(self):
        def no_cam():
            raise RuntimeError("nessuna webcam su questo PC")
        with tempfile.TemporaryDirectory() as d:
            rec = kd.Recorder(grab=lambda: b"\xff\xd8s\xff\xd9", out_dir=Path(d) / "debug", base=Path(d), fps=20, cam=no_cam)
            rec.start()
            time.sleep(0.15)
            path = rec.stop()
            with zipfile.ZipFile(path) as z:
                info = json.loads(z.read("info.json"))
                txt = z.read("trascrizione.txt").decode("utf-8")
            self.assertEqual(info["webcam"], 0)
            self.assertGreater(info["schermate"], 0)
            self.assertIn("Webcam non registrata: nessuna webcam", txt)

    def test_prima_kestra_os_poi_diretta(self):
        opened = []

        class Cap:
            released = False

            def release(self):
                Cap.released = True

        os_frames = [None]  # Kestra OS spento
        w = kd.Webcam(fetch=lambda: os_frames[0], opener=lambda: opened.append(1) or Cap())
        w._read_direct = lambda: b"diretta"
        self.assertEqual(w(), (b"diretta", "diretta"))
        self.assertEqual(len(opened), 1)
        self.assertEqual(w(), (b"diretta", "diretta"))  # non riapre
        self.assertEqual(len(opened), 1)
        # parte Kestra OS: alla prossima verifica la webcam si lascia a lui (mani e volto)
        os_frames[0] = b"os"
        w._os_check = 0
        self.assertEqual(w(), (b"os", "kestra-os"))
        self.assertTrue(Cap.released)
        self.assertIsNone(w.cap)
        # Kestra OS acceso ma senza fotogramma: nessuna immagine, e non apre la webcam (la tiene lui)
        os_frames[0] = b""
        self.assertEqual(w(), (None, "kestra-os"))
        self.assertEqual(len(opened), 1)

    def test_si_spegne_dalla_config(self):
        orig = kd.DIR
        with tempfile.TemporaryDirectory() as d:
            kd.DIR = Path(d)
            try:
                self.assertTrue(kd._webcam_wanted())
                (Path(d) / "config.json").write_text('{"debug_webcam": false}', encoding="utf-8")
                self.assertFalse(kd._webcam_wanted())
            finally:
                kd.DIR = orig


if __name__ == "__main__":
    unittest.main()
