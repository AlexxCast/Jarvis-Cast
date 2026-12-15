#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Test unitari per desktop/kestra_bridge_server.py (allowlist, contratto Strato 2, HTTP locale)."""

import json
import unittest
import urllib.error
import urllib.request
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kestra_bridge_server as kb


class TestKestraBridge(unittest.TestCase):
    def test_allowlist_blocca_azioni_arbitrarie(self):
        st = kb.BridgeState(forward_fn=lambda m, s, auto_adapt=False: {"ok": True})
        bad = st.enqueue_task({"action": "run_powershell", "payload": {"cmd": "rm -rf"}})
        self.assertFalse(bad["ok"])
        good = st.enqueue_task({"action": "read_metrics", "missionId": "monomythos", "adapter": "tiktok_studio"})
        self.assertTrue(good["ok"])
        self.assertEqual(len(st.pending_tasks()), 1)

    def test_contratto_strato2_e_chiusura_task(self):
        st = kb.BridgeState(forward_fn=lambda m, s, auto_adapt=False: {"ok": True})
        t = st.enqueue_task({"action": "prepare_upload", "missionId": "monomythos"})["task"]
        res = st.record_result(t["id"], {"ok": True, "effect": "bozza compilata"})
        self.assertTrue(res["ok"])
        self.assertEqual(res["result"]["effect"], "bozza compilata")
        self.assertEqual(len(st.pending_tasks()), 0)

    def test_http_locale_metrics_e_health(self):
        ricevuti = []

        def fake_forward(mid, samples, auto_adapt=False):
            ricevuti.append((mid, samples, auto_adapt))
            return {"ok": True, "cloud": {"added": len(samples)}}

        st = kb.BridgeState(forward_fn=fake_forward)
        srv, _ = kb.start_bridge_thread(state=st, port=0)
        port = srv.server_address[1]
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=3) as r:
                health = json.loads(r.read().decode("utf-8"))
            self.assertTrue(health["ok"])
            self.assertEqual(health["service"], "kestra-bridge")

            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/metrics",
                data=json.dumps({
                    "missionId": "monomythos",
                    "autoAdapt": True,
                    "samples": [{"id": "v1", "piattaforma": "tiktok", "numeri": {"views": 1200}}],
                }).encode("utf-8"),
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=3) as r:
                out = json.loads(r.read().decode("utf-8"))
            self.assertTrue(out["ok"])
            self.assertEqual(len(ricevuti), 1)
            self.assertEqual(ricevuti[0][0], "monomythos")
            self.assertTrue(ricevuti[0][2])
        finally:
            srv.shutdown()
            srv.server_close()

    def test_publish_richiede_conferma_e_serve_media_locale(self):
        import tempfile

        st = kb.BridgeState(forward_fn=lambda m, s, auto_adapt=False: {"ok": True})
        srv, _ = kb.start_bridge_thread(state=st, port=0)
        port = srv.server_address[1]
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tf:
            tf.write(b"\x00\x00\x00\x18ftypmp42TESTVIDEO")
            video_path = tf.name
        try:
            # Senza confirmed=True deve bloccare (409).
            req_no = urllib.request.Request(
                f"http://127.0.0.1:{port}/publish",
                data=json.dumps({"videoPath": video_path, "descrizione": "Test", "piattaforme": ["tiktok"]}).encode("utf-8"),
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(req_no, timeout=3)
            self.assertEqual(ctx.exception.code, 409)

            # Con confirmed=True accoda il task e serve i byte del video su /media/<id>.
            req_ok = urllib.request.Request(
                f"http://127.0.0.1:{port}/publish",
                data=json.dumps({"videoPath": video_path, "descrizione": "Promo #monomythos", "piattaforme": ["tiktok"], "confirmed": True}).encode("utf-8"),
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req_ok, timeout=3) as r:
                out = json.loads(r.read().decode("utf-8"))
            self.assertTrue(out["ok"])
            tid = out["tasks"][0]["id"]
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/media/{tid}", timeout=3) as mr:
                self.assertEqual(mr.read(), b"\x00\x00\x00\x18ftypmp42TESTVIDEO")
        finally:
            srv.shutdown()
            srv.server_close()
            Path(video_path).unlink(missing_ok=True)


    def test_pubblica_post_aspetta_esito_vero_e_senza_chrome_non_parte(self):
        st = kb.BridgeState(forward_fn=lambda m, s, auto_adapt=False: {"ok": True}, opener=lambda url: None)
        # Chrome chiuso: niente pubblicazione, motivo chiaro.
        res = kb.publish_post_and_wait(st, "https://example.test/v.mp4", "Testo", "tiktok", timeout=1, sleep_fn=lambda s: None)
        self.assertFalse(res["ok"])
        self.assertIn("Chrome", res["note"])
        st.claim_pending_tasks()  # l'estensione si è fatta sentire
        self.assertTrue(st.extension_alive())

        def finisce(_s):
            tid = st.tasks[-1]["id"]
            st.record_result(tid, {"ok": True, "effect": "pubblicato", "evidence": 'Cliccato "Pubblica"'})
        res = kb.publish_post_and_wait(st, "https://example.test/v.mp4", "Testo", "tiktok", timeout=60, sleep_fn=finisce)
        self.assertTrue(res["ok"])
        self.assertTrue(res["clicked"])
        self.assertEqual(st.tasks[-1]["adapter"], "tiktok_studio")

        clock = iter(range(0, 10000, 100))
        res = kb.publish_post_and_wait(st, "https://example.test/v.mp4", "Testo", "instagram", timeout=300,
                                       sleep_fn=lambda s: None, clock=lambda: next(clock))
        self.assertFalse(res["ok"])
        self.assertIn("non ha risposto", res["note"])

    def test_video_scaricato_sul_disco_e_passi_nel_motivo(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            st = kb.BridgeState(forward_fn=lambda m, s, auto_adapt=False: {"ok": True}, media_dir=d,
                                opener=lambda url: b"\x00\x00\x00\x18ftypmp42VIDEO")
            out = st.enqueue_publish({"confirmed": True, "videoUrl": "https://example.test/promo/2026-12-02_tt_fonderia.mp4",
                                      "descrizione": "Testo", "piattaforme": ["tiktok"]})
            self.assertTrue(out["ok"])
            fp = out["tasks"][0]["payload"]["filePath"]
            self.assertTrue(fp.endswith("2026-12-02_tt_fonderia.mp4"))
            self.assertEqual(Path(fp).read_bytes(), b"\x00\x00\x00\x18ftypmp42VIDEO")
            # Senza rete il file non c'è: si ripiega sui byte serviti da /media.
            st2 = kb.BridgeState(forward_fn=lambda m, s, auto_adapt=False: {"ok": True}, media_dir=d, opener=lambda url: None)
            out2 = st2.enqueue_publish({"confirmed": True, "videoUrl": "https://example.test/x.mp4", "piattaforme": ["instagram"]})
            self.assertEqual(out2["tasks"][0]["payload"]["filePath"], "")

            # L'estensione si ferma dopo "Premo Pubblica": il motivo lo dice e conta come clic (mai doppioni).
            st.claim_pending_tasks()
            clock = iter(range(0, 100000, 100))

            def passo(_s):
                if st.tasks and not st.tasks[-1].get("steps"):
                    st.record_step(st.tasks[-1]["id"], "Premo Pubblica")
            res = kb.publish_post_and_wait(st, "https://example.test/promo/2026-12-02_tt_fonderia.mp4", "Testo", "tiktok",
                                           timeout=300, sleep_fn=passo, clock=lambda: next(clock))
            self.assertFalse(res["ok"])
            self.assertIn("Premo Pubblica", res["note"])
            self.assertTrue(res["clicked"])

    def test_primo_esito_vince_e_passi_nel_motivo(self):
        """15/12: la pagina manda l'esito da sé; la "nessuna risposta" del service worker non lo cancella."""
        st = kb.BridgeState(forward_fn=lambda m, s, auto_adapt=False: {"ok": True}, opener=lambda url: None)
        t = st.enqueue_publish({"confirmed": True, "videoUrl": "https://example.test/v.mp4", "descrizione": "x", "piattaforme": ["tiktok"]})["tasks"][0]
        self.assertFalse(t["payload"]["dryRun"])  # mai una prova se non chiesta
        st.record_result(t["id"], {"ok": True, "evidence": 'Cliccato "Pubblica"'})
        dup = st.record_result(t["id"], {"ok": False, "evidence": "Nessuna risposta dalla pagina"})
        self.assertTrue(dup.get("duplicate"))
        self.assertEqual(st.task_result(t["id"])["status"], "done")

        # Si ferma a metà: il motivo dice l'ultimo passo visto.
        st.claim_pending_tasks()
        clock = iter(range(0, 10000, 100))

        def passo(_s):
            tid = st.tasks[-1]["id"]
            st.record_step(tid, "TikTok: video inserito nel modulo di caricamento")
        res = kb.publish_post_and_wait(st, "https://example.test/v.mp4", "x", "tiktok", timeout=300,
                                       sleep_fn=passo, clock=lambda: next(clock))
        self.assertFalse(res["ok"])
        self.assertIn("video inserito", res["note"])
        self.assertTrue(any(x["step"] for x in st.recent()["tasks"]))

    def test_prova_senza_pubblicare_solo_se_chiesta(self):
        st = kb.BridgeState(forward_fn=lambda m, s, auto_adapt=False: {"ok": True}, opener=lambda url: None)
        out = st.enqueue_publish({"confirmed": True, "dryRun": True, "videoUrl": "https://example.test/v.mp4", "descrizione": "x", "piattaforme": ["instagram"]})
        self.assertTrue(out["tasks"][0]["payload"]["dryRun"])
        out = st.enqueue_publish({"confirmed": True, "dryRun": "true", "videoUrl": "https://example.test/v.mp4", "descrizione": "x", "piattaforme": ["instagram"]})
        self.assertFalse(out["tasks"][0]["payload"]["dryRun"])

    def test_storico_su_disco_per_ogni_passo(self):
        import tempfile, base64
        with tempfile.TemporaryDirectory() as d:
            st = kb.BridgeState(forward_fn=lambda m, s, auto_adapt=False: {"ok": True}, opener=lambda url: None)
            st.debug_dir = d
            t = st.enqueue_publish({"confirmed": True, "videoUrl": "https://example.test/v.mp4", "descrizione": "Ciao", "piattaforme": ["instagram"]})["tasks"][0]
            st.record_step(t["id"], "Pagina aperta", base64.b64encode(b"JPEGDATA").decode())
            st.record_step(t["id"], "Fine: NON riuscito", None, "Crea reel\nAggiungi video")
            st.record_result(t["id"], {"ok": False, "evidence": "Aggiungi video non trovato"})
            cartella = next(Path(d).glob("*/*"))
            storico = (cartella / "storico.txt").read_text(encoding="utf-8")
            self.assertIn("COMPITO: instagram", storico)
            self.assertIn("Pagina aperta  [01.jpg]", storico)
            self.assertIn("ESITO: NON riuscito", storico)
            self.assertEqual((cartella / "01.jpg").read_bytes(), b"JPEGDATA")
            self.assertIn("Aggiungi video", (cartella / "02_pagina.txt").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
