"""Test della salute del PC (28/11): lettura del Registro eventi e della temperatura."""
import unittest

import kestra_salute_pc as s

SAMPLE = """Event[0]
  Log Name: System
  Source: Microsoft-Windows-Kernel-Power
  Date: 2026-11-28T10:02:11.000
  Event ID: 41
Event[1]
  Log Name: System
  Source: User32
  Date: 2026-11-27T23:10:00.000
  Event ID: 1074
"""


class TestSalutePc(unittest.TestCase):
    def test_eventi(self):
        ev = s.parse_last_events(SAMPLE)
        self.assertEqual([e["id"] for e in ev], ["41", "1074"])
        self.assertEqual(ev[0]["at"], "2026-11-28T10:02:11.000")

    def test_temperatura(self):
        self.assertEqual(s.parse_gpu_temp("67\n"), 67)
        self.assertIsNone(s.parse_gpu_temp(""))

    def test_health_senza_windows(self):
        h = s.health(every_s=0)
        self.assertIn("diskFreeGb", h)


if __name__ == "__main__":
    unittest.main()
