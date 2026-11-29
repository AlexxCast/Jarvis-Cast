#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Test per le ottimizzazioni leggere di Kestra OS (PC fisso e portatile)."""

import sys
import unittest
from pathlib import Path
from unittest import mock

DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(DIR))

import kestra_visione as vis  # noqa: E402


class TestKestraOsPerf(unittest.TestCase):
    def test_idle_frame_interval_adattivo(self):
        # Mani attive o calibrazione: 20 fps
        self.assertAlmostEqual(vis.idle_frame_interval(True, 0), 0.05)
        self.assertAlmostEqual(vis.idle_frame_interval(True, 100), 0.05)
        # Mani appena sparite: ~7 fps
        self.assertAlmostEqual(vis.idle_frame_interval(False, 0), 0.14)
        self.assertAlmostEqual(vis.idle_frame_interval(False, 39), 0.14)
        # Riposo profondo (>40 fotogrammi senza mani): ~4 fps per batteria/CPU
        self.assertAlmostEqual(vis.idle_frame_interval(False, 40), 0.25)
        self.assertAlmostEqual(vis.idle_frame_interval(False, 200), 0.25)

    def test_look_and_gaze_unificato_e_pausa_desktop_coperto(self):
        gaze_calls = []
        v = vis.Vision(lambda _h: None, lambda _f: None, want_hands=True, want_face=True)
        v.on_gaze = lambda g: gaze_calls.append(g)

        class FakeFrame:
            shape = (180, 320, 3)

        class FakeDet:
            def __init__(self):
                self.calls = 0

            def setInputSize(self, sz):
                self.sz = sz

            def detect(self, _img):
                self.calls += 1
                # Volto frontale centrato: [x, y, w, h, rx, ry, lx, ly, nx, ny, mrx, mry, mlx, mly, score]
                face = [110.0, 40.0, 100.0, 100.0, 140.0, 75.0, 180.0, 75.0, 160.0, 95.0, 145.0, 118.0, 175.0, 118.0, 0.95]
                return 1, [face]

        det = FakeDet()
        fake_cv2 = mock.MagicMock()
        with mock.patch.dict(sys.modules, {"cv2": fake_cv2}):
            # Desktop visibile: 1 sola inferenza aggiorna sia sguardo mani sia occhi busto
            v.set_desktop_visible(True)
            v._look_and_gaze(FakeFrame(), det, 100.0)
            self.assertEqual(det.calls, 1)
            self.assertEqual(v.look_checked, 100.0)
            self.assertEqual(v.look_ok, 100.0)
            self.assertEqual(len(gaze_calls), 1)
            self.assertIsNotNone(gaze_calls[0])

            # Desktop coperto da finestra massimizzata: niente callback occhi busto, ma sguardo mani resta aggiornato
            v.set_desktop_visible(False)
            v._look_and_gaze(FakeFrame(), det, 101.0)
            self.assertEqual(det.calls, 2)
            self.assertEqual(v.look_checked, 101.0)
            self.assertEqual(len(gaze_calls), 1)


if __name__ == "__main__":
    unittest.main()
