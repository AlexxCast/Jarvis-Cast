"""Prove del montaggio video con più agenti (python -m unittest test_montaggio). La prova completa usa ffmpeg se c'è."""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import kestra_montaggio as km


class Richiesta(unittest.TestCase):
    def test_formato_e_durata(self):
        self.assertEqual(km.formato_da_brief("tiktok di 30 secondi"), "9:16")
        self.assertEqual(km.formato_da_brief("video orizzontale per YouTube"), "16:9")
        self.assertEqual(km.formato_da_brief("youtube shorts"), "9:16")
        self.assertEqual(km.formato_da_brief("post quadrato"), "1:1")
        self.assertEqual(km.durata_da_brief("tiktok di 30 secondi", "9:16"), 30.0)
        self.assertEqual(km.durata_da_brief("un video di 2 minuti", "16:9"), 120.0)
        self.assertEqual(km.durata_da_brief("reel", "9:16"), 60.0)

    def test_mai_su_c(self):
        self.assertTrue(km.su_disco_c(r"C:\Users\marve\Videos"))
        self.assertTrue(km.su_disco_c("c:/temp"))
        self.assertFalse(km.su_disco_c(r"E:\kestra_data"))
        with mock.patch.object(km.os, "name", "nt"), mock.patch.object(km.os.path, "exists", lambda p: False):
            with self.assertRaises(RuntimeError):
                km.cartella_dati({"kestra_data": r"C:\kestra"})


class Analisi(unittest.TestCase):
    def test_silenzi_e_zone(self):
        err = "[silencedetect] silence_start: 0\n[silencedetect] silence_end: 1.2 | silence_duration: 1.2\n" \
              "[silencedetect] silence_start: 3.5\n[silencedetect] silence_end: 5.0\n[silencedetect] silence_start: 9.1\n"
        sil = km.leggi_silenzi(err, 10.0)
        self.assertEqual(sil, [[0.0, 1.2], [3.5, 5.0], [9.1, 10.0]])
        self.assertEqual(km.zone_parlate(sil, 10.0), [[1.08, 3.62], [4.88, 9.22]])

    def test_copione_allineato(self):
        tr = km.allinea_copione("Ciao Capo. Questa è Kestra.", [[1.0, 2.0], [3.0, 5.0]])
        self.assertEqual([f["t"] for f in tr["frasi"]], ["Ciao Capo.", "Questa è Kestra."])
        self.assertEqual(tr["parole"][0]["s"], 1.0)
        self.assertAlmostEqual(tr["parole"][-1]["e"], 5.0, places=2)

    def test_normalizza_trascrizione_del_server(self):
        tr = km.normalizza_trascrizione({"words": [{"word": " ciao", "start": 0.1, "end": 0.4}], "segments": [{"text": "ciao", "start": 0.1, "end": 0.4}]})
        self.assertEqual(tr["parole"], [{"w": "ciao", "s": 0.1, "e": 0.4}])
        solo_frasi = km.normalizza_trascrizione({"segments": [{"text": "uno due", "start": 0, "end": 2}]})
        self.assertEqual([w["w"] for w in solo_frasi["parole"]], ["uno", "due"])


def analisi_finta():
    return [{"durata": 20.0, "w": 1920, "h": 1080, "audio": True, "parlato": True, "zone": [[1.0, 4.0], [6.0, 12.0], [14.0, 19.0]],
             "frasi": [{"t": "Questa è Kestra, la mia assistente.", "s": 1.0, "e": 4.0}],
             "parole": [{"w": "Questa", "s": 1.0, "e": 1.5}, {"w": "è", "s": 1.5, "e": 1.7}, {"w": "Kestra.", "s": 1.7, "e": 2.4},
                        {"w": "Fuori", "s": 4.5, "e": 5.0}, {"w": "Dentro", "s": 6.2, "e": 6.8}],
             "scene": [], "silenzi": []}]


class Piano(unittest.TestCase):
    def test_automatico_toglie_le_pause_e_rispetta_la_durata(self):
        p = km.piano_automatico("tiktok", analisi_finta(), [], 10.0, "9:16")
        self.assertEqual(p["clip"][0], {"src": 0, "da": 1.0, "a": 4.0})
        self.assertAlmostEqual(km.durata_piano(p), 10.0, places=2)
        self.assertEqual(p["gancio"], "QUESTA È KESTRA")

    def test_controlla_piano_del_regista(self):
        p = km.controlla_piano({"clip": [{"src": 0, "da": -2, "a": 3}, {"src": 5, "da": 0, "a": 2}, {"src": 0, "da": 18, "a": 40}, {"src": "x"}],
                                "broll": [{"file": "inventato.mp4", "a_secondo": 1}], "musica": {"file": "nessuna"},
                                "sottotitoli": {"posizione": "alto"}, "formato": "3:2"},
                               analisi_finta(), [{"file": "/m/epica.mp3", "durata": 100}], [], 60)
        self.assertEqual(p["clip"], [{"src": 0, "da": 0.0, "a": 3.0}, {"src": 0, "da": 18.0, "a": 20.0}])
        self.assertEqual(p["broll"], [])
        self.assertTrue(p["musica"]["nessuna"])
        self.assertEqual(p["formato"], "9:16")
        self.assertEqual(p["sottotitoli"]["posizione"], "alto")

    def test_parole_sulla_timeline_dopo_i_tagli(self):
        p = {"clip": [{"src": 0, "da": 6.0, "a": 7.0}, {"src": 0, "da": 1.0, "a": 2.5}]}
        w = km.parole_sulla_timeline(p, analisi_finta())
        self.assertEqual([x["w"] for x in w], ["Dentro", "Questa", "è", "Kestra."])
        self.assertEqual(w[0]["s"], 0.2)
        self.assertEqual(w[1]["s"], 1.0)  # dopo il primo taglio di 1 s

    def test_sottotitoli_parola_per_parola(self):
        p = km.controlla_piano({"clip": [{"src": 0, "da": 1.0, "a": 4.0}]}, analisi_finta(), [], [], 60)
        ev = km.eventi_sottotitoli(p, km.parole_sulla_timeline(p, analisi_finta()), 3.0)
        self.assertEqual(len(ev), 3)
        self.assertIn(km.VERDE, ev[0][3])
        self.assertTrue(ev[0][3].index("Questa") < ev[0][3].index("Kestra"))
        with tempfile.TemporaryDirectory() as d:
            km.scrivi_ass(Path(d) / "t.ass", p, ev + km.eventi_grafica({**p, "gancio": "CIAO"}, 3.0))
            testo = (Path(d) / "t.ass").read_text(encoding="utf-8")
        self.assertIn("PlayResY: 1920", testo)
        self.assertIn("Gancio,,0,0,0,,{\\fad(150,250)}CIAO", testo)


class Revisione(unittest.TestCase):
    def piano(self):
        return {"clip": [{"src": 0, "da": 0.0, "a": 5.0}, {"src": 0, "da": 10.0, "a": 15.0}], "broll": [], "gancio": "X",
                "sottotitoli": {"stile": "parola", "posizione": "basso", "dimensione": 1.0}, "musica": {"file": "", "volume": 0.2}, "inquadratura": "auto"}

    def test_nero_senza_voce_si_taglia_con_voce_si_copre(self):
        prob, corr = km.correzioni_tecniche(self.piano(), [[6.0, 7.0]], [], 10.0, 10.0)
        self.assertEqual(corr, [{"tipo": "taglia", "clip": 1, "da_src": 11.0, "a_src": 12.0}])
        parole = [{"w": "ciao", "s": 6.2, "e": 6.6}]
        prob, corr = km.correzioni_tecniche(self.piano(), [[6.0, 7.0]], [], 10.0, 10.0, parole, [{"file": "/b/sfera.mp4", "durata": 5}])
        self.assertEqual(corr[0]["tipo"], "copri")
        self.assertIn("mentre si parla", prob[0])
        _, corr = km.correzioni_tecniche(self.piano(), [[0.0, 0.25], [9.7, 10.0]], [], 10.0, 10.0)
        self.assertEqual(corr, [])  # dissolvenze di inizio e fine

    def test_applica_correzioni(self):
        p, n = km.applica_correzioni(self.piano(), [
            {"tipo": "taglia", "clip": 1, "da_src": 11.0, "a_src": 12.0},
            {"tipo": "sottotitoli", "posizione": "alto", "dimensione": "più grandi"},
            {"tipo": "gancio", "testo": "NUOVO {x}"}, {"tipo": "musica", "volume": 0.1}, {"tipo": "boh"}])
        self.assertEqual(n, 5)  # posizione e dimensione contano una ciascuna
        self.assertEqual(p["clip"], [{"src": 0, "da": 0.0, "a": 5.0}, {"src": 0, "da": 10.0, "a": 11.0}, {"src": 0, "da": 12.0, "a": 15.0}])
        self.assertEqual(p["sottotitoli"]["posizione"], "alto")
        self.assertEqual(p["sottotitoli"]["dimensione"], 1.2)
        self.assertEqual(p["gancio"], "NUOVO x")
        p2, _ = km.applica_correzioni(p, [{"tipo": "rimuovi_clip", "clip": 0}])
        self.assertEqual(len(p2["clip"]), 2)

    def test_correzioni_che_non_cambiano_niente_non_contano(self):
        # Prova vera del 28/11: "2 correzioni applicate" e video identico al giro dopo.
        p, n = km.applica_correzioni(self.piano(), [{"tipo": "sottotitoli", "posizione": "basso"}, {"tipo": "musica", "volume": 0.2}])
        self.assertEqual(n, 0)
        p, n = km.applica_correzioni(self.piano(), [{"tipo": "gancio", "posizione": "basso"}])
        self.assertEqual((n, p["gancio_pos"]), (1, "basso"))
        p, n = km.applica_correzioni(self.piano(), [{"tipo": "gancio", "posizione": "nessuno"}])
        self.assertEqual(p["gancio"], "")

    def test_senza_musica_resta_senza_musica_ai_giri_dopo(self):
        mus = [{"file": "/m/base.mp3", "durata": 60}]
        p = km.controlla_piano({"clip": [{"src": 0, "da": 1, "a": 4}], "musica": {"file": "nessuna"}}, analisi_finta(), mus, [], 60)
        self.assertTrue(p["musica"]["nessuna"])
        p2 = km.controlla_piano(p, analisi_finta(), mus, [], 61)
        self.assertTrue(p2["musica"]["nessuna"])
        self.assertEqual(p2["musica"]["file"], "")

    def test_nome_modello(self):
        self.assertEqual(km.nome_modello("gemini:gemini-3.6-flash"), "gemini:gemini-3.6-flash")
        self.assertEqual(km.nome_modello({"provider": "gemini", "model": "gemini-3.6-flash", "rpm": 5}), "gemini:gemini-3.6-flash")

    def test_obiettivo_pubblicazione_legge_la_descrizione(self):
        with tempfile.TemporaryDirectory() as d:
            v = Path(d) / "finale.mp4"
            (Path(d) / "piano.json").write_text(json.dumps({"piano": {"descrizione": "Kestra monta #ai"}}), encoding="utf-8")
            g = km.obiettivo_pubblicazione("tiktok", str(v))
        self.assertIn("tiktokstudio/upload", g)
        self.assertIn(str(v), g)
        self.assertIn("Kestra monta #ai", g)
        self.assertIn("chiedi conferma", g)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "serve ffmpeg")
class MontaggioVero(unittest.TestCase):
    """Due video finti con voce (toni) e pause: il tavolo li monta, il regista e il revisore (finti) lavorano col PC."""

    def test_monta_con_regista_e_revisore(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            src = []
            for k in range(2):
                f = d / f"r{k}.mp4"
                voce = "sine=f=300:d=1.5,apad=pad_dur=1.2,atrim=0:2.7"
                subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=8",
                                "-f", "lavfi", "-i", f"{voce},aloop=loop=2:size=129600,atrim=0:8",
                                "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", str(f)], check=True)
                f.with_suffix(".txt").write_text("Prima frase. Seconda frase. Terza frase.", encoding="utf-8")
                src.append(str(f))
            chiamate = []

            def chiedi(percorso, payload):
                chiamate.append((percorso, payload.get("ruolo")))
                if percorso == "/montaggio/trascrivi":
                    return {}
                if payload.get("ruolo") == "regista":
                    self.assertEqual(len(payload["sorgenti"]), 2)
                    return {"ok": True, "model": "finto", "piano": {"gancio": "PROVA", "clip": [{"src": 1, "da": 0, "a": 1.6}, {"src": 0, "da": 0, "a": 1.6}],
                                                                       "sottotitoli": {"stile": "parola", "posizione": "basso"}}}
                giro = payload.get("giro")
                if payload.get("giro") == 2:
                    self.assertEqual(payload["problemiPrima"], ["sottotitoli bassi"])
                return {"ok": True, "model": "gemini:finto", "verdetto": {"voto": 6 if giro == 1 else 9, "problemi": ["sottotitoli bassi"] if giro == 1 else [],
                                                  "correzioni": [{"tipo": "sottotitoli", "posizione": "alto"}] if giro == 1 else []}}

            res = km.monta("reel di 20 secondi", {"kestra_data": str(d / "dati"), "montaggio_gpu": False}, sorgenti=src, chiedi=chiedi, log=lambda m: None,
                           trascrivi_locale=False)
            self.assertTrue(res["ok"], res.get("errore"))
            self.assertTrue(Path(res["video"]).exists())
            self.assertEqual(res["piano"]["clip"][0]["src"], 1)
            self.assertEqual(res["piano"]["sottotitoli"]["posizione"], "alto")  # correzione del revisore applicata
            self.assertEqual(len(res["revisioni"]), 2)
            self.assertEqual(res["revisioni"][0]["revisore"], "gemini:finto")
            self.assertEqual(res["piano"]["autore"], "finto")
            self.assertAlmostEqual(res["durata"], 3.2, delta=0.3)
            info = km.sonda("ffprobe", res["video"])
            self.assertEqual((info["w"], info["h"]), (1080, 1920))
            self.assertIn(("/montaggio/agente", "regista"), chiamate)
            self.assertIn(("/montaggio/agente", "revisore"), chiamate)
            stato = json.loads((Path(res["cartella"]) / "stato.json").read_text(encoding="utf-8"))
            self.assertEqual(stato["fase"], "consegna")
            for nome in ("vista 1", "vista 2", "ascolto 1", "ascolto 2", "musica", "b-roll", "regista", "sottotitoli", "grafica", "montatore",
                         "revisore tecnico", "revisore visivo"):
                self.assertIn(nome, stato["agenti"])


if __name__ == "__main__":
    unittest.main()
