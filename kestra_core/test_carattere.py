"""
Test del carattere locale di Kestra: ricordi persistenti, dataset LoRA e pensieri generati dal modello.
Girano senza GPU e senza torch (solo libreria standard).
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
import tempfile
import os
import unittest

# I test non toccano mai il Worker vero (niente sync, niente tunnel riavviati).
os.environ["KESTRA_NO_CLOUD"] = "1"

from kestra_core.adaptive_memory import AdaptiveMemory
from kestra_core.consciousness_loop import ConsciousnessLoop
from kestra_core.conversation_store import ConversationStore
from kestra_core.kestra_state import KestraMentalState
from kestra_core.knowledge_graph import KnowledgeGraphStore
from kestra_core import lora_trainer
from kestra_core.neural_steering import SleepLoRAConsolidator, active_lora_path
from kestra_core.neurochemistry import NeurochemicalEngine
from kestra_core.wake_pipeline import AcousticFrame, SleepState, WakePipeline, WakePipelineConfig


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class FakeTokenizer:
    """Un carattere = un token; il template mette i ruoli tra parentesi quadre."""

    def apply_chat_template(self, messages, tokenize=False, add_generation_prompt=False):
        text = "".join(f"[{m['role']}]{m['content']}[fine]" for m in messages)
        return text + ("[assistant]" if add_generation_prompt else "")

    def __call__(self, text, add_special_tokens=False):
        return {"input_ids": [ord(c) for c in text]}


class TestRicordiPersistenti(unittest.TestCase):
    def test_chat_e_pensieri_restano_dopo_il_riavvio(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "conversations.db"
            store = ConversationStore(db)
            store.add_exchange("Ciao Kestra", "Ciao Capo!", source="lan", device_id="pc")
            store.add_exchange("", "vuoto")  # scartato
            store.add_thought("Mi sento tranquilla.", valence=0.3, arousal=0.4)
            store.close()

            again = ConversationStore(db)  # come dopo un riavvio
            self.assertEqual(again.count_exchanges(), 1)
            self.assertEqual(
                again.recent_history(),
                [{"role": "user", "content": "Ciao Kestra"}, {"role": "assistant", "content": "Ciao Capo!"}],
            )
            self.assertEqual(again.recent_thoughts()[0].text, "Mi sento tranquilla.")
            again.close()

    def test_il_server_salva_la_chat_e_la_riprende(self) -> None:
        from kestra_core.brain_server import UnifiedBrainRuntime

        with tempfile.TemporaryDirectory() as tmp:
            kwargs = dict(mode="mock", models_dir=Path(tmp) / "m", data_dir=Path(tmp) / "d", auth_token="", thought_minutes=0)
            rt = UnifiedBrainRuntime(**kwargs)
            try:
                saved = []
                original = rt._remember_exchange
                rt._remember_exchange = lambda *a, **k: (saved.append(a), original(*a, **k))
                out = rt.handle_chat({"message": "come stai?", "device_id": "test"})
                self.assertTrue(out["reply"])
                self.assertEqual(saved[0][0], "come stai?")
                # la risposta finta del mock "[MOCK-STEERED] ..." non diventa un ricordo
                self.assertEqual(rt.conversations.count_exchanges(), 0)
                # una chat vera arrivata dal cloud si salva, con la sola frase detta (senza JSON)
                original("ciao", '{"reply": "Ciao Capo", "actions": []}', source="cloud", device_id="worker")
                self.assertEqual(rt.conversations.recent_exchanges(1)[0].assistant_text, "Ciao Capo")
            finally:
                rt.close()

            rt2 = UnifiedBrainRuntime(**kwargs)
            try:
                self.assertEqual(rt2.handle_health()["ricordi_chat"], 1)
            finally:
                rt2.close()


class TestDatasetLoRA(unittest.TestCase):
    def test_pulizia_risposte(self) -> None:
        self.assertEqual(lora_trainer.clean_reply('{"reply": "Fatto, Capo."}'), "Fatto, Capo.")
        self.assertEqual(lora_trainer.clean_reply("[DEEP_SLEEP] Kestra è in letargo (0 LLM)."), "")
        self.assertEqual(lora_trainer.clean_reply('{"tool_call": {"name": "x"}}'), "")
        self.assertEqual(len(lora_trainer.clean_user("a" * 2000)), 800)

    def test_coppie_dalla_cronologia_cloud(self) -> None:
        msgs = [
            {"role": "user", "text": "che tempo fa?"},
            {"role": "assistant", "text": "Sole pieno, Capo."},
            {"role": "assistant", "text": "doppia risposta senza domanda"},
            {"role": "user", "text": "ok"},
        ]
        self.assertEqual(lora_trainer.pairs_from_history(msgs), [("che tempo fa?", "Sole pieno, Capo.")])

    def test_esempi_senza_doppioni_e_con_ricordi(self) -> None:
        seed = [("Chi sei?", "Sono Kestra.")]
        chats = [("ciao", "Ciao Capo"), ("ciao", "Ciao Capo"), ("ciao", "Ciao Capo")]
        memories = [("salute", "Il Capo va in palestra il martedì"), ("salute", "Niente lattosio")]
        samples = lora_trainer.build_samples(seed, chats, memories, seed_repeat=2)
        users = [s["messages"][1]["content"] for s in samples]
        self.assertEqual(users.count("Chi sei?"), 2)  # il carattere pesa doppio
        self.assertEqual(users.count("ciao"), 2)  # i doppioni oltre il limite spariscono
        mem = [s for s in samples if s["messages"][1]["content"] == "Cosa ricordi su salute?"]
        self.assertEqual(len(mem), 1)
        self.assertIn("lattosio", mem[0]["messages"][2]["content"])
        self.assertTrue(all(s["messages"][0]["content"] == lora_trainer.KESTRA_SYSTEM for s in samples))

    def test_carattere_scritto_a_mano(self) -> None:
        seed = lora_trainer.load_seed()
        self.assertGreaterEqual(len(seed), 20)
        for _u, a in seed:
            self.assertNotIn("{", a)

    def test_perdita_solo_sulla_risposta(self) -> None:
        msgs = [
            {"role": "system", "content": "S"},
            {"role": "user", "content": "domanda"},
            {"role": "assistant", "content": "risposta"},
        ]
        tok = FakeTokenizer()
        ex = lora_trainer.tokenize_sample(tok, msgs, max_len=10_000)
        assert ex is not None
        learned = "".join(chr(t) for t, l in zip(ex["input_ids"], ex["labels"]) if l != -100)
        self.assertEqual(learned, "risposta[fine]")
        # Se è troppo lungo si taglia il contesto, mai la risposta
        short = lora_trainer.tokenize_sample(tok, msgs, max_len=30)
        assert short is not None
        self.assertEqual(len(short["input_ids"]), 30)
        self.assertEqual("".join(chr(t) for t, l in zip(short["input_ids"], short["labels"]) if l != -100), "risposta[fine]")

    def test_adattatore_attivo_e_spegnimento(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            models = Path(tmp)
            self.assertIsNone(active_lora_path(models))
            ad = models / "lora_adapters" / "carattere_test"
            ad.mkdir(parents=True)
            (ad / "adapter_config.json").write_text("{}", encoding="utf-8")
            (models / "lora_adapters" / "attivo.json").write_text(json.dumps({"path": "carattere_test"}), encoding="utf-8")
            self.assertEqual(active_lora_path(models), ad)
            import os

            os.environ["KESTRA_NO_LORA"] = "1"
            try:
                self.assertIsNone(active_lora_path(models))
            finally:
                del os.environ["KESTRA_NO_LORA"]


class TestPensieriDelModello(unittest.TestCase):
    def _loop(self, clock, generator):
        neuro = NeurochemicalEngine(clock=clock)
        state = KestraMentalState(clock=clock)
        cfg = WakePipelineConfig(min_awake_timeout_s=1e6, max_awake_timeout_s=1e6)
        pipe = WakePipeline(mental_state=state, config=cfg, clock=clock)
        pipe.ingest_acoustic_frame(
            AcousticFrame(timestamp_s=clock.now, dominant_frequencies_hz=(1850.0, 2450.0), energy_ratio=0.5, rms=300.0)
        )
        pipe.ingest_transcript("protocollo ossidiana attiva nucleo", stt_confidence=0.95)
        self.assertEqual(pipe.state, SleepState.AWAKE)
        return ConsciousnessLoop(
            neuro=neuro,
            mental_state=state,
            wake_pipeline=pipe,
            adaptive_memory=AdaptiveMemory(db_path=":memory:"),
            knowledge_graph=KnowledgeGraphStore(db_path=":memory:"),
            thought_generator=generator,
            thought_interval_s=600,
            clock=clock,
        )

    def test_il_pensiero_lo_scrive_il_modello_con_pausa(self) -> None:
        calls = []

        async def gen(ctx: str):
            calls.append(ctx)
            return "Oggi mi sento curiosa e serena."

        async def _run():
            clock = FakeClock()
            loop = self._loop(clock, gen)
            r1 = await loop.step_once()
            self.assertEqual(r1.feeling.thought_summary, "Oggi mi sento curiosa e serena.")
            self.assertTrue(loop.last_thought_was_generated)
            self.assertIn("emozione più forte", calls[0])
            clock.now += 60  # troppo presto: frase di monitoraggio, il modello non viene chiamato
            r2 = await loop.step_once()
            self.assertEqual(len(calls), 1)
            self.assertFalse(loop.last_thought_was_generated)
            self.assertNotEqual(r2.feeling.thought_summary, "Oggi mi sento curiosa e serena.")
            clock.now += 600
            await loop.step_once()
            self.assertEqual(len(calls), 2)

        asyncio.run(_run())

    def test_se_il_modello_fallisce_resta_il_pensiero_base(self) -> None:
        async def broken(_ctx: str):
            raise RuntimeError("GPU occupata")

        async def _run():
            loop = self._loop(FakeClock(), broken)
            r = await loop.step_once()
            self.assertTrue(r.feeling.thought_summary.startswith("Monitoraggio attivo"))

        asyncio.run(_run())

    def test_le_lezioni_restano_finche_non_sono_addestrate(self) -> None:
        async def _run():
            clock = FakeClock()
            neuro = NeurochemicalEngine(clock=clock)
            state = KestraMentalState(clock=clock)
            pipe = WakePipeline(mental_state=state, config=WakePipelineConfig(), clock=clock)
            mem = AdaptiveMemory(db_path=":memory:")
            mem.learn_from_user_explanation(situation_key="bau", correct_method="user_rule", user_explanation="quando dico bau dici cane")
            with tempfile.TemporaryDirectory() as tmp:
                loop = ConsciousnessLoop(
                    neuro=neuro,
                    mental_state=state,
                    wake_pipeline=pipe,
                    adaptive_memory=mem,
                    knowledge_graph=KnowledgeGraphStore(db_path=":memory:"),
                    sleep_consolidator=SleepLoRAConsolidator(models_dir=Path(tmp)),
                )
                r = await loop.step_once()
                self.assertEqual(r.sleep_state, SleepState.DEEP_SLEEP)
                self.assertTrue(r.lora_dataset_exported.endswith("lezioni_da_addestrare.jsonl"))
                await loop.step_once()
                self.assertEqual(len(list((Path(tmp) / "sleep_consolidation").iterdir())), 1)
            self.assertEqual(len(mem.get_unconsolidated_lessons()), 1)

        asyncio.run(_run())


class TestTuttoCollegato(unittest.TestCase):
    EXPORT = {
        "diary": {"profile": {"name": "Alessio", "heightCm": 185, "goal": "dimagrire"}},
        "memories": [
            {"module": "generale", "text": "Preferisce la voce continua."},
            {"module": "p:abc", "text": "ricordo di progetto, resta nel progetto"},
        ],
        "topics": [
            {"module": "programmazione", "name": "giochi", "label": "giochi", "uses": 3, "parent": ""},
            {"module": "programmazione", "name": "unity", "label": "Unity", "uses": 1, "parent": "giochi"},
        ],
        "sessions": [{"id": "main", "summary": "Il Capo lavora a Kestra OS."}, {"id": "vuota", "summary": ""}],
        "messages": [
            {"session": "main", "role": "user", "text": "ciao"},
            {"session": "altra", "role": "user", "text": "come va?"},
            {"session": "main", "role": "assistant", "text": "Ciao Capo!"},
            {"session": "altra", "role": "assistant", "text": "Tutto bene."},
        ],
    }

    def test_import_dei_ricordi_dal_cloud(self) -> None:
        from kestra_core import cloud_memory_sync as sync

        g = KnowledgeGraphStore(db_path=":memory:")
        g.upsert_node(node_id="mem:generale:x", area="generale", label="locale", content="mia modifica")  # dirty
        counts = sync.import_export_into_graph(g, self.EXPORT)
        self.assertEqual(counts, {"ricordi": 1, "argomenti": 2, "riassunti": 1, "profilo": 1})
        self.assertIn("altezza cm: 185", g.get_node("capo:profilo_cloud").content)
        self.assertEqual(g.get_node("topic:programmazione/unity").parent_id, "topic:programmazione/giochi")
        # un secondo sync uguale non riscrive niente (lo storico non si gonfia ogni 6 ore)
        again = sync.import_export_into_graph(g, self.EXPORT)
        self.assertEqual(again, {"ricordi": 0, "argomenti": 0, "riassunti": 0, "profilo": 0})
        self.assertIsNone(g.get_node("mem:p:abc:" + sync._short_id("ricordo di progetto, resta nel progetto")))
        # una modifica locale non ancora sincronizzata non viene sovrascritta
        nid = "mem:generale:" + sync._short_id("Preferisce la voce continua.")
        g.upsert_node(node_id=nid, area="generale", label="cambiato in locale", content="locale")
        sync.import_export_into_graph(g, self.EXPORT)
        self.assertEqual(g.get_node(nid).content, "locale")

    def test_lora_impara_da_tutte_le_conversazioni(self) -> None:
        pairs = lora_trainer.pairs_from_export(self.EXPORT)
        self.assertEqual(sorted(pairs), [("ciao", "Ciao Capo!"), ("come va?", "Tutto bene.")])

    def test_il_pensiero_cambia_la_chimica(self) -> None:
        from kestra_core.consciousness_loop import appraise_thought_text

        v_pos, _, _ = appraise_thought_text("Mi sento serena e curiosa.")
        v_neg, _, _ = appraise_thought_text("Sono preoccupata e un po' stanca.")
        _, _, nov = appraise_thought_text("Mi chiedo se potrei proporre un'idea nuova?")
        self.assertGreater(v_pos, 0)
        self.assertLess(v_neg, 0)
        self.assertGreater(nov, 0.3)

    def test_pensiero_e_proposta_separati(self) -> None:
        from kestra_core.brain_server import split_thought

        t, p = split_thought("Mi sento tranquilla.\nPROPOSTA: Vuoi che ripassiamo l'inglese stasera?")
        self.assertEqual(t, "Mi sento tranquilla.")
        self.assertEqual(p, "Vuoi che ripassiamo l'inglese stasera?")
        self.assertEqual(split_thought("Solo un pensiero."), ("Solo un pensiero.", ""))

    def test_lezioni_dalla_chat_proposte_e_risveglio(self) -> None:
        from kestra_core.brain_server import UnifiedBrainRuntime
        from kestra_core.orchestrator import TextUIOutput

        with tempfile.TemporaryDirectory() as tmp:
            rt = UnifiedBrainRuntime(mode="mock", models_dir=Path(tmp) / "m", data_dir=Path(tmp) / "d", auth_token="")
            try:
                # all'avvio Kestra è sveglia (prima un errore la lasciava in letargo)
                self.assertNotEqual(rt.wake.state, SleepState.DEEP_SLEEP)
                self.assertIsNotNone(rt._learn_if_teaching("ok. D'ora in poi chiamami Capo anche al mattino"))
                self.assertIsNone(rt._learn_if_teaching("che tempo fa oggi?"))
                lessons = rt.memory.get_unconsolidated_lessons()
                self.assertEqual(lessons[-1].user_explanation, "D'ora in poi chiamami Capo anche al mattino")
                rt.conversations.add_proposal("Vuoi un riepilogo della dieta?", kind="domanda")
                rt.conversations.add_proposal("Vuoi un riepilogo della dieta?", kind="domanda")  # niente doppioni
                self.assertEqual(len(rt.conversations.open_proposals()), 1)
                self.assertIn("riepilogo della dieta", rt._identity_block())
                rt._store_notice(TextUIOutput(text="[KESTRA AUTOCONSAPEVOLEZZA] Sistemo la finestra?"))
                kinds = {p.kind for p in rt.conversations.open_proposals()}
                self.assertEqual(kinds, {"domanda", "proposta"})
                res = rt.handle_observe({"summary": "La finestra esce dallo schermo", "severity": 0.9})
                self.assertTrue(res["ok"])
            finally:
                rt.close()


class TestAddestramentoNotturno(unittest.TestCase):
    def test_riaddestra_solo_con_cose_nuove(self) -> None:
        prev = {"chat_locali": 10, "chat_cloud_totali": 1500, "lezioni": 1, "ricordi": 70}
        same = dict(prev)
        self.assertEqual(lora_trainer.new_material(same, prev), 0)
        more = {"chat_locali": 25, "chat_cloud_totali": 1510, "lezioni": 2, "ricordi": 69}
        self.assertEqual(lora_trainer.new_material(more, prev), 26)  # un ricordo in meno non toglie niente
        # adattatori vecchi senza "chat_cloud_totali": si confronta con "chat_cloud"
        self.assertEqual(lora_trainer.new_material({"chat_cloud_totali": 1250}, {"chat_cloud": 1200}), 50)


class TestOnestaLocale(unittest.TestCase):
    def test_niente_azioni_dichiarate_senza_azione(self) -> None:
        from kestra_core.brain_server import honest_reply

        # risposte vere della prima LoRA (26/11)
        for fake in ("Pranzo salvo, Capo.", "Sì, Capo. Il promemoria per la cena è impostato per le 20:30.",
                     "Certamente, Capo: ho registrato i 300 grammi di riso."):
            self.assertTrue(honest_reply(fake, executed_tools=0).startswith("Attenzione Capo"))
        self.assertEqual(honest_reply("Pranzo salvo, Capo.", executed_tools=1), "Pranzo salvo, Capo.")
        self.assertEqual(honest_reply("Sto bene, Capo!", executed_tools=0), "Sto bene, Capo!")

    def test_esito_riferito_dal_worker_non_e_una_bugia(self) -> None:
        from kestra_core.brain_server import is_worker_relay

        # Debug 27/11: "70gr" salvato davvero dal cloud, la voce locale diceva "non è salvato niente".
        relay = ('Il Capo ha chiesto: "70gr". Azioni già eseguite: add_meal. Il modulo operativo ha già completato '
                 'il lavoro con questo esito reale: "Fatto! 70 grammi di pretzel". Riferisci tu questo esito al Capo.')
        self.assertTrue(is_worker_relay(relay))
        self.assertFalse(is_worker_relay("Hai salvato il pranzo?"))


class TestWatchdog(unittest.TestCase):
    def test_controlli_e_riparazioni(self) -> None:
        from kestra_core.watchdog_locale import LocalWatchdog

        started, stopped = [], []
        state = {"bridge": False, "running": False}
        clock = FakeClock()
        wd = LocalWatchdog(
            model_ready=lambda: True,
            needs_model=True,
            cloud_url="https://x",
            cloud_token="t",
            bridge_check=lambda _u, _t: state["bridge"],
            tunnel_running=lambda: state["running"],
            tunnel_start=lambda: started.append(1) or True,
            tunnel_stop=lambda: stopped.append(1) or True,
            clock=clock,
        )
        names = {s.name: s.healthy for s in wd.probe()}
        self.assertEqual(names, {"modello_locale": True, "ponte_cloud": False})
        # tunnel spento: lo avvia
        self.assertTrue(wd.recover("ponte_cloud", "riavvia_tunnel"))
        self.assertEqual((started, stopped), ([1], []))
        # appena riavviato: aspetta, senza fallire e senza riavviarlo di nuovo
        state["running"] = True
        clock.now += 60
        self.assertTrue(wd.recover("ponte_cloud", "riavvia_tunnel"))
        self.assertEqual(started, [1])
        # dopo 10 minuti gira ancora ma il Worker non lo vede: lo spegne e lo riaccende
        clock.now += 600
        self.assertTrue(wd.recover("ponte_cloud", "riavvia_tunnel"))
        self.assertEqual((started, stopped), ([1, 1], [1]))
        self.assertEqual(wd.tunnel_restarts, 2)
        # Worker senza la rotta del tunnel: il controllo si salta invece di dare un falso guasto
        state["bridge"] = None
        self.assertEqual([s.name for s in wd.probe()], ["modello_locale"])


if __name__ == "__main__":
    unittest.main()
