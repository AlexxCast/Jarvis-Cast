"""Test del ragionamento interno continuo (inner_monologue.py), senza GPU."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import tempfile
import unittest

os.environ["KESTRA_NO_CLOUD"] = "1"

from kestra_core import inner_monologue as im
from kestra_core.conversation_store import ConversationStore
from kestra_core.neurochemistry import NeurochemicalEngine


class TestMisure(unittest.TestCase):
    def test_errore_di_previsione(self) -> None:
        self.assertIsNone(im.prediction_error("", "qualcosa"))
        self.assertEqual(im.prediction_error("Aprirà Visual Studio Code", "Finestra attiva: Visual Studio Code"), 0.0)
        self.assertEqual(im.prediction_error("Guarderà YouTube", "Finestra attiva: Visual Studio Code"), 1.0)
        mezzo = im.prediction_error("Programmerà Python dentro Visual", "Visual Studio Code aperto")
        self.assertTrue(0 < mezzo < 1)

    def test_novita_e_salienza(self) -> None:
        self.assertEqual(im.novelty("Mi sento curiosa oggi", ["Mi sento curiosa oggi"]), 0.0)
        self.assertEqual(im.novelty("Penso alla palestra", ["Riordino i ricordi"]), 1.0)
        self.assertGreater(im.salience(0.3, 1.0, 1.0), im.salience(0.0, 0.0, 0.0))
        self.assertLessEqual(im.salience(9.0, 1.0, 1.0), 1.0)

    def test_niente_frasi_ricopiate(self) -> None:
        self.assertTrue(im.is_echo("Attenzione Capo: da qui non ho eseguito nessuna azione", ""))
        self.assertTrue(im.is_echo("Il pranzo con riso basmati", "Capo: pranzo con riso basmati / Tu: ok"))
        self.assertFalse(im.is_echo("Mi sento curiosa, il Capo programma", "Capo: pranzo con riso basmati"))

    def test_pensieri_inventati(self) -> None:
        ctx = "Finestra attiva sul PC: Visual Studio Code. Il Capo è attivo e sta usando il PC."
        self.assertFalse(im.grounded("Stasera ho programmato la cena: pollo al forno, patate e verdure.", ctx))
        self.assertTrue(im.grounded("Il Capo è attivo su Visual Studio Code, lo seguo con curiosità.", ctx))
        self.assertTrue(im.grounded("Mi sento serena.", ctx))

    def test_lettura_delle_tre_righe(self) -> None:
        p = im.parse_monologue("PENSIERO: Mi sento tranquilla.\nPREVISIONE: Il Capo programmerà in Python.\nDOMANDA: nessuna")
        self.assertEqual(p, {"pensiero": "Mi sento tranquilla.", "previsione": "Il Capo programmerà in Python.", "domanda": ""})
        self.assertEqual(im.parse_monologue("solo un pensiero libero")["pensiero"], "solo un pensiero libero")

    def test_agenda(self) -> None:
        now = 1_800_000_000_000
        export = {
            "calendar": [{"title": "Lezione B2", "date": __import__("time").strftime("%Y-%m-%d", __import__("time").localtime(now / 1000)), "time": "14:05"}],
            "reminders": [
                {"text": "Palestra", "due": now + 3600_000, "done": 0},
                {"text": "Vecchio", "due": now - 3600_000, "done": 0},
                {"text": "Fatto", "due": now + 3600_000, "done": 1},
            ],
        }
        txt = im.agenda_text(export, now_ms=now)
        self.assertIn("Lezione B2 oggi", txt)
        self.assertIn("Palestra", txt)
        self.assertNotIn("Vecchio", txt)
        self.assertNotIn("Fatto", txt)


class TestGiro(unittest.TestCase):
    def _make(self, tmp: str, replies, interrupt_after=None):
        store = ConversationStore(Path(tmp) / "c.db")
        calls = []

        async def gen(messages, max_tokens, stop_check, prefix=""):
            calls.append(messages)
            if interrupt_after is not None and len(calls) > interrupt_after:
                return "", True
            return replies[min(len(calls) - 1, len(replies) - 1)], False

        obs = {"finestra": "Visual Studio Code", "inattivo_s": 5, "ora": "giovedì 18:00", "metriche": {"gpu_util": 3.0}}
        mono = im.InnerMonologue(
            generate=gen,
            observe=lambda: dict(obs),
            neuro=NeurochemicalEngine(),
            store=store,
            system_prompt="Sei Kestra.",
            memory_search=lambda q: "ricordo: ama programmare" if q else "",
            diary_dir=Path(tmp) / "monologo",
        )
        return mono, store, calls, obs

    def test_previsione_errore_domanda_e_diario(self) -> None:
        async def run():
            with tempfile.TemporaryDirectory() as tmp:
                mono, store, calls, obs = self._make(tmp, [
                    "PENSIERO: Il Capo programma, mi sento serena.\nPREVISIONE: Continuerà con Visual Studio Code.\nDOMANDA: Su cosa sta programmando?",
                    "PENSIERO: Ha cambiato attività, sono curiosa.\nPREVISIONE: Guarderà un video.\nDOMANDA: nessuna",
                ])
                r1 = await mono.step()
                self.assertIsNone(r1.delta)  # al primo giro non c'è una previsione da controllare
                obs["finestra"] = "YouTube - Google Chrome"
                r2 = await mono.step()
                self.assertEqual(r2.previsione_prima, "Continuerà con Visual Studio Code.")
                self.assertEqual(r2.delta, 1.0)  # aveva previsto VS Code, vede YouTube
                self.assertEqual(r2.risposta_memoria, "ricordo: ama programmare")
                self.assertIn("errore 1.0", calls[1][1]["content"])
                self.assertIn("Su cosa sta programmando?", calls[1][1]["content"])
                self.assertGreater(r2.salienza, r1.salienza * 0.5)
                # diario: database + file del giorno, e il pensiero entra nei pensieri recenti
                self.assertEqual(store.monologue_stats()["giri"], 2)
                files = list((Path(tmp) / "monologo").glob("*.jsonl"))
                self.assertEqual(len(files), 1)
                self.assertEqual(len(files[0].read_text(encoding="utf-8").splitlines()), 2)
                self.assertEqual(store.recent_thoughts(1)[0].text, "Ha cambiato attività, sono curiosa.")
                self.assertEqual(len(store.salient_monologue(min_alpha=0.0)), 2)
                store.close()

        asyncio.run(run())

    def test_una_chat_interrompe_il_pensiero(self) -> None:
        async def run():
            with tempfile.TemporaryDirectory() as tmp:
                mono, store, _calls, _obs = self._make(tmp, ["PENSIERO: x"], interrupt_after=0)
                self.assertIsNone(await mono.step())
                self.assertEqual(store.monologue_stats()["giri"], 0)
                store.close()

        asyncio.run(run())

    def test_esempi_per_la_lora(self) -> None:
        from types import SimpleNamespace

        from kestra_core import lora_trainer

        recs = [
            SimpleNamespace(pensiero="Mi sento curiosa: il Capo studia inglese.", osservazione="Finestra: Duolingo", previsione="Farà un'altra lezione."),
            SimpleNamespace(pensiero="Ho salvato il pranzo.", osservazione="x", previsione="y"),  # azione dichiarata: scartato
            SimpleNamespace(pensiero="Pensiero confuso", osservazione="x", previsione=""),  # senza previsione: scartato
        ]
        samples = lora_trainer.monologue_samples(recs)
        self.assertEqual(len(samples), 1)
        self.assertIn("Duolingo", samples[0][0])


class TestCervelloDiSupporto(unittest.TestCase):
    def test_probabilita_adattiva(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            st = im.SupportState(Path(tmp) / "s.json")
            self.assertEqual(st.probability(), 0.10)  # all'inizio 1 volta su 10
            for _ in range(20):
                st.update(0.6)  # i suoi pensieri somigliano sempre di più a quelli del modello grande
            self.assertAlmostEqual(st.probability(), 0.02, places=3)  # 1 su 50
            again = im.SupportState(Path(tmp) / "s.json")  # sopravvive al riavvio
            self.assertEqual(again.calls, 20)
            self.assertEqual(again.as_dict()["probabilita_attuale"], st.probability())

    def test_somiglianza(self) -> None:
        self.assertEqual(im.thought_similarity("Il Capo programma Python", "aprirà Chrome", "Il Capo programma Python", "aprirà Chrome"), 1.0)
        self.assertEqual(im.thought_similarity("gatti", "", "astronomia", ""), 0.0)

    def test_giro_aiutato_e_rielaborato(self) -> None:
        async def run():
            with tempfile.TemporaryDirectory() as tmp:
                store = ConversationStore(Path(tmp) / "c.db")
                replies = iter([
                    "PENSIERO: Il Capo programma in Visual Studio Code, mi sento concentrata.\nPREVISIONE: Continuerà con Visual Studio Code.\nDOMANDA: nessuna",
                    "PENSIERO: Il Capo lavora in Visual Studio Code da tempo: forse sta preparando la consegna, resto concentrata con lui.",
                ])

                async def gen(messages, max_tokens, stop_check, prefix=""):
                    return next(replies), False

                async def support(messages):
                    return ("PENSIERO: Il Capo lavora in Visual Studio Code da tempo, forse prepara una consegna.\nPREVISIONE: Resterà su Visual Studio Code.", "gemini-test")

                mono = im.InnerMonologue(
                    generate=gen,
                    observe=lambda: {"finestra": "Visual Studio Code", "inattivo_s": 3, "metriche": {}},
                    neuro=NeurochemicalEngine(), store=store, system_prompt="Sei Kestra.",
                    support=support, support_state=im.SupportState(Path(tmp) / "s.json"), rng=lambda: 0.0,
                    support_min_alpha=0.0,
                )
                try:
                    rec = await mono.step()
                finally:
                    store.close()
                self.assertEqual(rec.supporto_modello, "gemini-test")
                self.assertIsNotNone(rec.somiglianza)
                self.assertIn("consegna", rec.pensiero_migliore)
                self.assertEqual(mono.support_state.calls, 1)
                self.assertEqual(rec.pensiero_migliore.count("Visual Studio Code"), 1)

        asyncio.run(run())


class TestServer(unittest.TestCase):
    def test_precedenza_alle_chat(self) -> None:
        from kestra_core.brain_server import UnifiedBrainRuntime

        with tempfile.TemporaryDirectory() as tmp:
            rt = UnifiedBrainRuntime(mode="mock", models_dir=Path(tmp) / "m", data_dir=Path(tmp) / "d", auth_token="")
            try:
                self.assertIsNone(rt.monologue)  # senza modello vero non pensa (mock)
                self.assertEqual(rt.monologue_gate(), "spento")
                self.assertFalse(rt.handle_monologue()["attivo"])
            finally:
                rt.close()


if __name__ == "__main__":
    unittest.main()
