#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Test unitari per desktop/kestra_bridge_server.py (allowlist, contratto Strato 2, HTTP locale)."""

import json
import unittest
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


if __name__ == "__main__":
    unittest.main()
