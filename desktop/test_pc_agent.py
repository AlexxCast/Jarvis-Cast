# -*- coding: utf-8 -*-
"""Test dell'agente del PC senza Windows: un finto albero UI Automation al posto di quello vero.

python -m unittest test_pc_agent
"""

import unittest

import kestra_pc_agent as pa


class Ctrl:
    def __init__(self, ctype, name="", children=None, pid=1234, offscreen=False):
        self.ControlTypeName = ctype
        self.Name = name
        self._children = children or []
        self.ProcessId = pid
        self.IsOffscreen = offscreen
        self.ClassName = ""
        self.activated = False

    def GetChildren(self):
        return list(self._children)

    def GetTopLevelControl(self):
        return self

    def SetActive(self):
        self.activated = True


class Auto:
    def __init__(self, foreground, windows):
        self.fg = foreground
        self.windows = windows

    def GetForegroundControl(self):
        return self.fg

    def GetRootControl(self):
        return Ctrl("PaneControl", "Desktop", self.windows)


def browser():
    # Barra del browser piena di pulsanti e segnalibri, poi la pagina con i risultati.
    toolbar = Ctrl("ToolBarControl", "Barra", [Ctrl("ButtonControl", f"Segnalibro {i}") for i in range(80)])
    page = Ctrl("DocumentControl", "YouTube", [
        Ctrl("HyperlinkControl", "Avengers: Doomsday | Trailer ufficiale"),
        Ctrl("HyperlinkControl", "Thunderbolts* | Teaser"),
        Ctrl("HyperlinkControl", "Fuori schermo", offscreen=True),
    ])
    return Ctrl("WindowControl", "YouTube - Google Chrome", [toolbar, Ctrl("PaneControl", "", [page])])


class SnapshotTest(unittest.TestCase):
    def test_pagina_web_non_resta_fuori_dall_elenco(self):
        win = browser()
        screen = pa.WindowsScreen(Auto(win, [win]))
        snap = screen.snapshot()
        texts = [i["text"] for i in snap["items"]]
        self.assertIn("Avengers: Doomsday | Trailer ufficiale", texts)
        self.assertIn("Thunderbolts* | Teaser", texts)
        self.assertNotIn("Fuori schermo", texts)
        self.assertLessEqual(sum(1 for t in texts if t.startswith("Segnalibro")), pa.FRAME_ITEMS)
        # I numeri restano coerenti con gli elementi da cliccare.
        for it in snap["items"]:
            self.assertEqual(screen.nodes[it["n"]].Name, it["text"].split(" · ")[0])

    def test_programma_senza_documento_legge_tutta_la_finestra(self):
        win = Ctrl("WindowControl", "Esplora file", [Ctrl("ListItemControl", f"File {i}.pdf") for i in range(60)])
        snap = pa.WindowsScreen(Auto(win, [win])).snapshot()
        self.assertEqual(len(snap["items"]), 60)

    def test_salta_le_finestre_di_kestra(self):
        own = Ctrl("WindowControl", "KESTRA // Desktop", [Ctrl("ButtonControl", "Salva e Connetti")])
        hud = Ctrl("WindowControl", "Kestra HUD", [])
        chrome = browser()
        screen = pa.WindowsScreen(Auto(own, [hud, own, chrome]))
        snap = screen.snapshot()
        self.assertEqual(snap["title"], "YouTube - Google Chrome")
        self.assertTrue(chrome.activated)


class PezziPuriTest(unittest.TestCase):
    def test_screenshot_quando_l_elenco_non_basta(self):
        few = [{"kind": "pulsante", "text": "OK"}]
        many = [{"kind": "link", "text": str(i)} for i in range(20)]
        self.assertTrue(pa.need_screenshot(few))
        self.assertFalse(pa.need_screenshot(many))
        self.assertTrue(pa.need_screenshot(many, last_move="look"))
        self.assertTrue(pa.need_screenshot(many, last_err="elemento non trovato"))

    def test_millesimi_in_pixel(self):
        self.assertEqual(pa.xy_to_pixels(0, 0, 1920, 1080), (0, 0))
        self.assertEqual(pa.xy_to_pixels(1000, 1000, 1920, 1080), (1919, 1079))
        self.assertEqual(pa.xy_to_pixels(500, 500, 1920, 1080), (960, 540))
        self.assertEqual(pa.xy_to_pixels(-5, 2000, 100, 100), (0, 99))

    def test_riga_della_storia_per_click_xy(self):
        self.assertEqual(pa.history_line({"do": "click_xy", "x": 120, "y": 340}, []), "click_xy 120,340")
        self.assertEqual(pa.history_line({"do": "click", "n": 2}, [{"n": 2, "text": "Cerca"}], "boh"), "click 2 Cerca → ERRORE: boh")


if __name__ == "__main__":
    unittest.main()
