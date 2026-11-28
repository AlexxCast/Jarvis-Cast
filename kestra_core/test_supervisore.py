"""Test del supervisore che riaccende il Cervello Unico (diagnosi 27/11: spento in silenzio per 3 ore)."""

from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from kestra_core import supervisore_cervello as sup


class _FakeProc:
    def __init__(self, code: int) -> None:
        self.code = code

    def wait(self) -> int:
        return self.code


class TestSupervisore(unittest.TestCase):
    def test_attese_crescenti_e_reset(self) -> None:
        self.assertEqual(sup.next_wait(0, 5), 10.0)
        self.assertEqual(sup.next_wait(10, 5), 20.0)
        self.assertEqual(sup.next_wait(200, 5), 300.0)
        self.assertEqual(sup.next_wait(300, 3600), 0.0)

    def test_riavvia_e_scrive_il_log(self) -> None:
        calls, waits = [], []
        with tempfile.TemporaryDirectory() as d:
            def spawn(cmd, **kw):
                calls.append(cmd)
                kw["stdout"].write("Traceback: CUDA error\n")
                return _FakeProc(1)

            sup.run_forever(["--mode", "vision"], log_dir=Path(d), spawn=spawn, sleep=waits.append, clock=lambda: 0.0, max_runs=3)
            log = (Path(d) / "cervello.log").read_text(encoding="utf-8")
        self.assertEqual(len(calls), 3)
        self.assertIn("kestra_core.brain_server", calls[0])
        self.assertEqual(waits, [10.0, 20.0, 40.0])
        self.assertIn("Traceback: CUDA error", log)
        self.assertIn("cervello spento (codice 1)", log)


    def test_aspetta_durante_l_addestramento(self) -> None:
        # Diagnosi 28/11: riacceso subito mentre la GPU addestrava, si spegneva dopo ~5 minuti, in giro.
        stato = {"n": 3}
        calls, waits = [], []

        def training() -> bool:
            stato["n"] -= 1
            return stato["n"] > 0

        with tempfile.TemporaryDirectory() as d:
            sup.run_forever(["--mode", "vision"], log_dir=Path(d), spawn=lambda cmd, **kw: calls.append(cmd) or _FakeProc(0),
                            sleep=waits.append, clock=lambda: 0.0, max_runs=1, is_training=training)
            log = (Path(d) / "cervello.log").read_text(encoding="utf-8")
        self.assertEqual(waits[0], sup.TRAIN_POLL_S)
        self.assertEqual(len(calls), 1, "si riaccende solo a addestramento finito")
        self.assertIn("addestramento in corso", log)

    def test_lucchetto_vecchio_non_blocca(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            lock = Path(d) / "addestramento.lock"
            self.assertFalse(sup.training_running(lock))
            lock.write_text("1", encoding="utf-8")
            self.assertTrue(sup.training_running(lock))
            self.assertFalse(sup.training_running(lock, now=lock.stat().st_mtime + 4 * 3600))

if __name__ == "__main__":
    unittest.main()
