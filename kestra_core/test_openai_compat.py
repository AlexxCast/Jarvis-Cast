"""Test dell'endpoint OpenAI-compatibile del Cervello Unico (regola 'solo locale', 26/11/2026)."""

from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

from kestra_core import openai_compat
from kestra_core.brain_server import UnifiedBrainRuntime, create_brain_http_server


def _post(url: str, body: dict, token: str = "") -> tuple:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST")
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def _get(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=10) as r:
        return json.loads(r.read())


class TestNormalize(unittest.TestCase):
    def test_unisce_sistema_e_turni_e_raccoglie_immagini(self) -> None:
        msgs, imgs = openai_compat.normalize_messages([
            {"role": "system", "content": "regole"},
            {"role": "system", "content": "memoria"},
            {"role": "user", "content": [{"type": "text", "text": "guarda"}, {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,AAA"}}]},
            {"role": "user", "content": "ancora"},
        ])
        self.assertEqual(msgs[0], {"role": "system", "content": "regole\n\nmemoria"})
        self.assertEqual(msgs[1], {"role": "user", "content": "guarda\n\nancora"})
        self.assertEqual(imgs, ["data:image/jpeg;base64,AAA"])

    def test_ultimo_turno_sempre_utente(self) -> None:
        msgs, _ = openai_compat.normalize_messages([{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"}])
        self.assertEqual(msgs[-1]["role"], "user")


class _FakeOllama(BaseHTTPRequestHandler):
    seen: list = []

    def log_message(self, *a) -> None:
        return

    def _send(self, payload: dict) -> None:
        raw = json.dumps(payload).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        self._send({"data": [{"id": "qwen2.5:14b"}]})

    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        _FakeOllama.seen.append(body)
        self._send(openai_compat.completion_payload("ciao da ollama", body["model"]))


class TestBrainServerV1(unittest.TestCase):
    def _serve(self, runtime: UnifiedBrainRuntime):
        server = create_brain_http_server(runtime, host="127.0.0.1", port=0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server, f"http://127.0.0.1:{server.server_address[1]}"

    def test_mock_non_conta_come_modello_acceso(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            rt = UnifiedBrainRuntime(mode="mock", models_dir=Path(tmp) / "m", data_dir=Path(tmp) / "d", auth_token="s")
            server, base = self._serve(rt)
            try:
                health = _get(base + "/health")
                self.assertFalse(health["llm_ready"])
                code, payload = _post(base + "/v1/chat/completions", {"messages": [{"role": "user", "content": "ciao"}]}, "s")
                self.assertEqual(code, 503)
                code, _ = _post(base + "/v1/chat/completions", {"messages": [{"role": "user", "content": "ciao"}]}, "sbagliato")
                self.assertEqual(code, 401)
            finally:
                server.shutdown(); server.server_close(); rt.close()

    def test_inoltro_a_ollama(self) -> None:
        fake = ThreadingHTTPServer(("127.0.0.1", 0), _FakeOllama)
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        with tempfile.TemporaryDirectory() as tmp:
            rt = UnifiedBrainRuntime(
                mode="mock", models_dir=Path(tmp) / "m", data_dir=Path(tmp) / "d", auth_token="s",
                openai_backend=f"http://127.0.0.1:{fake.server_address[1]}/v1",
            )
            server, base = self._serve(rt)
            try:
                health = _get(base + "/health")
                self.assertTrue(health["llm_ready"])
                self.assertEqual(health["mode"], "openai-proxy")
                code, payload = _post(base + "/v1/chat/completions", {"model": "kestra-local", "messages": [{"role": "user", "content": "ciao"}]}, "s")
                self.assertEqual(code, 200)
                self.assertEqual(payload["choices"][0]["message"]["content"], "ciao da ollama")
                self.assertEqual(_FakeOllama.seen[-1]["model"], "qwen2.5:14b")
            finally:
                server.shutdown(); server.server_close(); rt.close()
                fake.shutdown(); fake.server_close()

    def test_modello_caricato_genera_con_i_messaggi_di_kestra(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            rt = UnifiedBrainRuntime(mode="mock", models_dir=Path(tmp) / "m", data_dir=Path(tmp) / "d", auth_token="")
            rt.mode = "gpu"
            rt.backend._model = object()  # finge un modello caricato
            got = {}

            def fake_gen(backend, messages, max_tokens, temperature):
                got.update(messages=messages, max_tokens=max_tokens)
                return '{"reply":"Fatto, Capo.","actions":[]}', 100, 12

            orig = openai_compat.generate_with_backend
            openai_compat.generate_with_backend = fake_gen
            server, base = self._serve(rt)
            try:
                code, payload = _post(base + "/v1/chat/completions", {"messages": [{"role": "system", "content": "s"}, {"role": "user", "content": "segna pranzo"}], "max_tokens": 2000})
                self.assertEqual(code, 200)
                self.assertIn("Fatto, Capo.", payload["choices"][0]["message"]["content"])
                self.assertEqual(payload["usage"]["total_tokens"], 112)
                self.assertEqual(got["max_tokens"], 2000)
                self.assertEqual(_get(base + "/v1/models")["data"][0]["id"], rt.model_id)
            finally:
                openai_compat.generate_with_backend = orig
                server.shutdown(); server.server_close(); rt.close()


class TestTunnel(unittest.TestCase):
    def test_legge_indirizzo_dal_log_di_cloudflared(self) -> None:
        from kestra_core.tunnel_kestra import find_tunnel_url

        line = "2026-11-26T15:00:00Z INF |  https://grape-river-tall-moon.trycloudflare.com                    |"
        self.assertEqual(find_tunnel_url(line), "https://grape-river-tall-moon.trycloudflare.com")
        self.assertIsNone(find_tunnel_url("failed to request quick Tunnel: https://api.trycloudflare.com/tunnel"))
        self.assertIsNone(find_tunnel_url("INF Starting tunnel"))


if __name__ == "__main__":
    unittest.main()


class TestPromptCorto(unittest.TestCase):
    """Diagnosi 27/11: prompt del Worker da ~9.500 token → CUDA out of memory sulla RTX 5070."""

    def test_prompt_lungo_accorciato_sotto_la_soglia(self) -> None:
        count = lambda t: len(t) // 4
        msgs = [
            {"role": "system", "content": "INIZIO identità e JSON. " + "x" * 60000 + " FINE regole del momento."},
            {"role": "user", "content": "vecchio " * 400},
            {"role": "assistant", "content": "risposta vecchia " * 400},
            {"role": "user", "content": "Come stai?"},
        ]
        out = openai_compat.fit_messages(msgs, count, limit=6000)
        self.assertLessEqual(sum(count(m["content"]) + 8 for m in out), 6000)
        self.assertEqual(out[-1]["content"], "Come stai?")
        self.assertTrue(out[0]["content"].startswith("INIZIO"))
        self.assertTrue(out[0]["content"].endswith("FINE regole del momento."))

    def test_prompt_corto_intatto(self) -> None:
        msgs = [{"role": "system", "content": "Sei KESTRA."}, {"role": "user", "content": "ciao"}]
        self.assertEqual(openai_compat.fit_messages(msgs, len, limit=6000), msgs)
