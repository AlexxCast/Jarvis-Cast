"""Prove dell'ascolto dal PC (python -m unittest test_ascolto, serve numpy). Il riconoscimento vocale è finto."""
import threading
import time
import unittest

import numpy as np

import kestra_ascolto as ka


class Chiamata(unittest.TestCase):
    def test_chiama_kestra(self):
        self.assertEqual(ka.wake_command("Kestra, che ore sono?"), "che ore sono")
        self.assertEqual(ka.wake_command("Ehi Kestra accendi la luce"), "accendi la luce")
        self.assertEqual(ka.wake_command("Kestra"), "")
        self.assertEqual(ka.wake_command("che ore sono Kestra"), "che ore sono")
        self.assertEqual(ka.wake_command("kesta metti la musica"), "metti la musica")
        self.assertEqual(ka.wake_command("che stra apri chrome"), "apri chrome")
        self.assertEqual(ka.wake_command("ehi questa"), "")
        self.assertEqual(ka.wake_command("Questa."), "")

    def test_non_chiama_kestra(self):
        for t in ["questa sera vado al cinema", "allora questa la prendo", "gira a destra", "ehi destra",
                  "un extra di patatine", "la testa mi fa male", "che sta facendo", "", "🙂",
                  "ieri ho visto il film dove c'è Kestra", "secondo me dovremmo chiedere a Kestra cosa cucinare"]:
            self.assertIsNone(ka.wake_command(t), t)

    def test_chiusura(self):
        self.assertTrue(ka.is_cancel("grazie Kestra"))
        self.assertTrue(ka.is_cancel("ok basta così"))
        self.assertFalse(ka.is_cancel("grazie, quante calorie mi restano?"))


def tone(seconds, amp):
    n = int(seconds * ka.SR)
    t = np.arange(n) / ka.SR
    return (np.sin(2 * np.pi * 220 * t) * amp).astype(np.int16)


def noise(seconds, amp=60):
    return (np.random.default_rng(1).normal(0, amp, int(seconds * ka.SR))).astype(np.int16)


def frames(sig):
    for i in range(0, len(sig) - ka.FRAME + 1, ka.FRAME):
        yield sig[i:i + ka.FRAME]


class Voce(unittest.TestCase):
    def test_taglia_una_frase(self):
        seg = ka.Segmenter()
        sig = np.concatenate([noise(2), tone(1.5, 3000), noise(1.5)])
        out = [a for a in (seg.push(f) for f in frames(sig)) if a is not None]
        self.assertEqual(len(out), 1)
        self.assertTrue(1.4 < len(out[0]) / ka.SR < 2.6)

    def test_ignora_rumore_e_colpi(self):
        seg = ka.Segmenter()
        sig = np.concatenate([noise(3), tone(0.15, 6000), noise(2)])
        self.assertFalse(any(seg.push(f) is not None for f in frames(sig)))

    def test_ignora_la_tastiera(self):
        """Tasti battuti: colpi di pochi ms a banda larga, anche forti e fitti (Alessio 25/11)."""
        rng = np.random.default_rng(3)
        sig = noise(9)
        for start in range(int(0.5 * ka.SR), int(5.5 * ka.SR), int(0.06 * ka.SR)):
            n = 1000
            sig[start:start + n] += (rng.normal(0, 9000, n) * np.exp(-np.arange(n) / 250)).astype(np.int16)
        seg = ka.Segmenter()
        self.assertFalse(any(seg.push(f) is not None for f in frames(sig)))

    def test_voce_con_armoniche(self):
        t = np.arange(int(1.4 * ka.SR)) / ka.SR
        v = sum(np.sin(2 * np.pi * 140 * k * t) / k for k in range(1, 8)) * 2500
        sig = np.concatenate([noise(2), v.astype(np.int16), noise(1.5)])
        seg = ka.Segmenter()
        self.assertEqual(len([a for a in (seg.push(f) for f in frames(sig)) if a is not None]), 1)

    def test_si_adatta_al_rumore_della_stanza(self):
        seg = ka.Segmenter()
        sig = np.concatenate([noise(4, amp=250), tone(1.2, 4000), noise(1.5, amp=250)])
        out = [a for a in (seg.push(f) for f in frames(sig)) if a is not None]
        self.assertEqual(len(out), 1)


class Ascolto(unittest.TestCase):
    def run_listener(self, heard, replies):
        sent, spoken, logs = [], [], []
        texts = iter(heard)
        replies = iter(replies)

        def send(text, followup):
            sent.append((text, followup))
            return next(replies)

        lst = ka.Listener(send=send, speak=spoken.append, log=logs.append,
                          transcriber=lambda audio: next(texts, ""), stream_factory=lambda cb: None)
        lst._beep = lambda: None
        for _ in heard:
            lst.handle(np.zeros(16000, dtype=np.float32))
        return sent, spoken

    def test_nome_poi_comando_senza_ripeterlo(self):
        sent, spoken = self.run_listener(["Kestra", "che tempo fa domani"], [{"reply": "Sole, Capo.", "expectReply": False}])
        self.assertEqual(sent, [("che tempo fa domani", False)])
        self.assertEqual(len(spoken), 2)
        self.assertIn(spoken[0], ka.WAKE_REPLIES)
        self.assertEqual(spoken[1], "Sole, Capo.")

    def test_replica_senza_nome_dopo_una_risposta_per_almeno_un_minuto(self):
        self.assertGreaterEqual(ka.FOLLOW_S, 60.0)
        sent, _ = self.run_listener(
            ["Kestra ricordami di chiamare Luca", "alle otto", "e poi un'altra cosa"],
            [
                {"reply": "A che ora?", "expectReply": True},
                {"reply": "Fatto.", "expectReply": False},
                {"reply": "Dimmi pure.", "expectReply": False},
            ],
        )
        # Anche dopo expectReply=False resta in ascolto per almeno 1 minuto (segue la terza frase senza nome).
        self.assertEqual(sent, [
            ("ricordami di chiamare luca", False),
            ("alle otto", True),
            ("e poi un altra cosa", True),
        ])

    def test_domanda_iniziata_in_tempo_vale_anche_se_trascritta_dopo(self):
        # Whisper lento: la frase finisce di essere trascritta dopo la fine della finestra, ma era iniziata dentro.
        sent, states = [], []
        texts = iter(["Kestra", "quante calorie mi restano"])
        lst = ka.Listener(send=lambda t, f: sent.append(t) or {"reply": "764, Capo."}, speak=lambda t: None,
                          log=lambda m: None, transcriber=lambda a: next(texts, ""), stream_factory=lambda cb: None,
                          state=states.append)
        lst.handle(np.zeros(16000, dtype=np.float32))
        self.assertEqual(states[-1], "LISTENING")
        inizio = time.time() + 1
        lst.follow_until = time.time() - 0.5  # la finestra è già chiusa quando arriva il testo
        lst.handle(np.zeros(16000, dtype=np.float32), started=inizio - 2)
        self.assertEqual(sent, ["quante calorie mi restano"])
        # Dopo la risposta resta in ascolto almeno 1 minuto, poi si spegne da sola allo scadere.
        self.assertEqual(states[-3:], ["THINKING", "SPEAKING", "LISTENING"])
        self.assertGreaterEqual(lst.follow_until - time.time(), 55.0)
        self.assertFalse(lst._check_follow_timeout(now=lst.follow_until - 1.0))
        self.assertTrue(lst._check_follow_timeout(now=lst.follow_until + 0.1))
        self.assertEqual(states[-1], "WAITING")

    def test_frase_ignorata_non_spegne_ascolto_prima_del_minuto(self):
        states, calls = [], []
        texts = iter(["Kestra che ore sono", "dialogo dalla tv", "e domani che tempo fa"])
        replies = iter([
            {"reply": "Sono le 5, Capo.", "expectReply": False},
            {"reply": "", "ignored": True},
            {"reply": "Sole, Capo.", "expectReply": False},
        ])
        sent = []
        lst = ka.Listener(
            send=lambda t, f: sent.append((t, f)) or next(replies),
            speak=lambda t: None, log=lambda m: None,
            transcriber=lambda a: next(texts, ""), stream_factory=lambda cb: None,
            state=states.append, claim=lambda: calls.append("claim") or True, release=lambda: calls.append("release"),
        )
        lst.handle(np.zeros(16000, dtype=np.float32))
        deadline = lst.follow_until
        self.assertEqual(states[-1], "LISTENING")
        lst.handle(np.zeros(16000, dtype=np.float32))  # ignorata dalla TV: non spegne e non allunga il timer
        self.assertEqual(states[-1], "LISTENING")
        self.assertEqual(lst.follow_until, deadline)
        self.assertEqual(calls, ["claim"])
        lst.handle(np.zeros(16000, dtype=np.float32))  # seconda domanda vera dentro il minuto
        self.assertEqual(sent[-1], ("e domani che tempo fa", True))
        self.assertEqual(states[-1], "LISTENING")
        # Allo scadere del minuto si spegne da sola e libera il microfono.
        self.assertTrue(lst._check_follow_timeout(now=lst.follow_until + 1.0))
        self.assertEqual(states[-1], "WAITING")
        self.assertEqual(calls, ["claim", "release"])

    def test_la_tv_non_attiva_kestra(self):
        sent, _ = self.run_listener(["questa sera in prima serata", "gira a destra"], [])
        self.assertEqual(sent, [])

    def test_errore_del_server_non_ferma_l_ascolto(self):
        def boom(text, followup):
            raise RuntimeError("503")
        lst = ka.Listener(send=boom, speak=lambda t: None, log=lambda m: None, transcriber=lambda a: "Kestra che ore sono",
                          stream_factory=lambda cb: None)
        lst.handle(np.zeros(100, dtype=np.float32))  # non solleva

    def test_flusso_completo_dal_microfono(self):
        sent = []
        sig = np.concatenate([noise(1.5), tone(1.2, 4000), noise(1.5)])

        class FakeStream:
            def __init__(self, cb):
                self.cb = cb

            def __enter__(self):
                threading.Thread(target=lambda: [self.cb(f) for f in frames(sig)], daemon=True).start()
                return self

            def __exit__(self, *a):
                return False

        lst = ka.Listener(send=lambda t, f: sent.append(t) or {"reply": ""}, speak=lambda t: None, log=lambda m: None,
                          transcriber=lambda a: "Kestra apri chrome", stream_factory=FakeStream)
        lst.start()
        for _ in range(40):
            if sent:
                break
            time.sleep(0.05)
        lst.stop()
        self.assertEqual(sent, ["apri chrome"])


class MicrofonoCondiviso(unittest.TestCase):
    """PC e telefono sentono lo stesso "Kestra": il server sceglie chi risponde, l'altro tace."""

    def make(self, heard, granted=True, claim_error=False, expire_after=False):
        sent, spoken, calls = [], [], []
        texts = iter(heard)

        def claim():
            calls.append("claim")
            if claim_error:
                raise OSError("rete giù")
            return granted

        lst = ka.Listener(send=lambda t, f: sent.append(t) or {"reply": "Sono le 5, Capo."}, speak=spoken.append,
                          log=lambda m: None, transcriber=lambda a: next(texts, ""), stream_factory=lambda cb: None,
                          claim=claim, release=lambda: calls.append("release"))
        lst._beep = lambda: None
        for _ in heard:
            lst.handle(np.zeros(16000, dtype=np.float32))
        if expire_after and lst.follow_until:
            lst._check_follow_timeout(now=lst.follow_until + 1.0)
        return sent, spoken, calls

    def test_risponde_il_telefono_il_pc_tace(self):
        sent, spoken, calls = self.make(["Kestra che ore sono"], granted=False)
        self.assertEqual(sent, [])
        self.assertEqual(spoken, [])
        self.assertEqual(calls, ["claim"])

    def test_risponde_il_pc_e_libera_il_microfono_allo_scadere_del_minuto(self):
        sent, spoken, calls = self.make(["Kestra che ore sono"], expire_after=True)
        self.assertEqual(sent, ["che ore sono"])
        self.assertEqual(calls, ["claim", "release"])

    def test_solo_il_nome_chiede_una_volta_e_tiene_il_microfono_per_la_domanda(self):
        sent, spoken, calls = self.make(["Kestra", "che ore sono"], expire_after=True)
        self.assertEqual(sent, ["che ore sono"])
        self.assertEqual(calls, ["claim", "release"])

    def test_chiusura_esplicita_libera_subito(self):
        sent, _, calls = self.make(["Kestra che ore sono", "grazie Kestra"])
        self.assertEqual(sent, ["che ore sono"])
        self.assertEqual(calls, ["claim", "release"])

    def test_server_irraggiungibile_risponde_comunque(self):
        sent, _, _ = self.make(["Kestra che ore sono"], claim_error=True)
        self.assertEqual(sent, ["che ore sono"])


class ComandiVeloci(unittest.TestCase):
    """"Apri Steam" lo fa il PC all'istante: niente server, niente attesa del microfono (Alessio, 24/11)."""

    def make(self, heard, session=False):
        sent, spoken, calls = [], [], []
        texts = iter(heard)
        local = lambda t, woke=True: {"reply": "Apro Steam."} if "steam" in t else None
        lst = ka.Listener(send=lambda t, f: sent.append(t) or {"reply": "Sono le 5, Capo."}, speak=spoken.append,
                          log=lambda m: None, transcriber=lambda a: next(texts, ""), stream_factory=lambda cb: None,
                          claim=lambda: calls.append("claim") or True, release=lambda: None, local=local)
        lst._beep = lambda: None
        lst.session = session
        for _ in heard:
            lst.handle(np.zeros(16000, dtype=np.float32))
        time.sleep(0.05)  # il microfono si prende in sottofondo
        return lst, sent, spoken, calls

    def test_apri_app_subito_senza_server(self):
        lst, sent, spoken, calls = self.make(["Kestra apri Steam"])
        self.assertEqual(sent, [])
        self.assertEqual(spoken, ["Apro Steam."])
        self.assertEqual(calls, ["claim"])
        self.assertGreater(lst.follow_until, time.time())

    def test_il_resto_va_a_kestra(self):
        _, sent, spoken, _ = self.make(["Kestra che ore sono"])
        self.assertEqual(sent, ["che ore sono"])
        self.assertEqual(spoken, ["Sono le 5, Capo."])

    def test_senza_nome_i_comandi_del_pc_partono_lo_stesso(self):
        lst, sent, spoken, calls = self.make(["apri steam"])
        self.assertEqual(sent, [])
        self.assertEqual(spoken, ["Apro Steam."])
        self.assertEqual(calls, [])  # niente conversazione aperta, niente microfono preso
        self.assertEqual(lst.follow_until, 0.0)

    def test_senza_nome_le_domande_restano_ignorate(self):
        _, sent, spoken, _ = self.make(["che ore sono"])
        self.assertEqual((sent, spoken), ([], []))

    def test_sono_in_chiamata_tace_subito(self):
        lst, sent, spoken, _ = self.make(["Kestra", "Sono in chiamata, non rispondere più."])
        self.assertEqual(sent, [])
        self.assertEqual(lst.follow_until, 0.0)
        self.assertEqual(len(spoken), 1)  # solo il saluto al nome

    def test_anche_dopo_il_nome_e_in_sessione(self):
        _, sent, spoken, _ = self.make(["Kestra", "apri steam"])
        self.assertEqual(sent, [])
        self.assertEqual(spoken[-1], "Apro Steam.")
        _, sent, spoken, _ = self.make(["apri steam"], session=True)
        self.assertEqual(sent, [])
        self.assertEqual(spoken, ["Apro Steam."])

    def test_senza_nome_prime_video_va_a_kestra(self):
        # debug PC 26/11 sera: "Apri Prime Video" detto 4 volte finiva in "Comando non riconosciuto"
        lst, sent, spoken, _ = self.make(["Apri Prime Video."])
        self.assertEqual(sent, ["apri prime video"])
        self.assertEqual(spoken, ["Sono le 5, Capo."])
        _, sent, _, _ = self.make(["Apri per invidio."])
        self.assertEqual(sent, ["apri prime video"])
        _, sent, _, _ = self.make(["Capuno... Vai su Prime Video."])
        self.assertEqual(sent, ["vai su prime video"])

    def test_senza_nome_le_chiacchiere_restano_ignorate(self):
        for t in ("Tipo qua, no?", "Vai suprar in video!", "Non so perché, ma non lo sapremo."):
            _, sent, spoken, _ = self.make([t])
            self.assertEqual((sent, spoken), ([], []), t)


class CapitoMale(unittest.TestCase):
    """Debug del portatile 25/11: "Grazie." inventati sul silenzio e cose a caso. Frase capita male = niente azioni."""

    class T:
        def __init__(self, text, conf):
            self.text, self.last = text, {"engine": "test", "conf": conf, "nospeech": 0.1}

        def __call__(self, audio):
            return self.text

    def make(self, text, conf):
        done = []
        lst = ka.Listener(send=lambda t, f: {"reply": ""}, speak=lambda t: None, log=lambda m: None,
                          transcriber=self.T(text, conf), stream_factory=lambda cb: None,
                          claim=lambda: True, release=lambda: None, local=lambda t, woke=True: done.append(t) or {"reply": ""})
        lst._beep = lambda: None
        lst.handle(np.zeros(16000, dtype=np.float32))
        return done

    def test_sicura_fa_il_comando(self):
        self.assertEqual(self.make("apri steam", -0.3), ["apri steam"])

    def test_capita_male_non_fa_niente(self):
        self.assertEqual(self.make("apri steam", -1.4), [])

    def test_fantasmi_del_silenzio(self):
        for t in ("Grazie.", "Sottotitoli a cura di QTSS", "Parliamo in italiano: Chrome, WhatsApp",
                  "Sottotitoli e revisione a cura di QTSS", "Sottotitoli creati dalla comunità Amara.org"):
            self.assertTrue(ka.is_ghost(t), t)
        for t in ("Apri Chrome", "Ciao Kestra.", "Kestra, metti la musica"):
            self.assertFalse(ka.is_ghost(t), t)

    def test_il_suggerimento_non_contiene_comandi(self):
        self.assertNotIn("metti", ka.normalize(ka.PROMPT))
        self.assertNotIn("apri", ka.normalize(ka.PROMPT))


class Sonno(unittest.TestCase):
    """Alessio 25/11 sera: "vai a dormire" e non risponde finché non batti le mani e dici "Kestra, svegliati"."""

    def make(self, heard):
        sent, spoken, done, calls = [], [], [], []
        texts = iter(heard)

        def tr(a):
            calls.append(1)
            return next(texts, "")
        lst = ka.Listener(send=lambda t, f: sent.append(t) or {"reply": "Sono le 5."}, speak=spoken.append, log=lambda m: None,
                          transcriber=tr, stream_factory=lambda cb: None, claim=lambda: True, release=lambda: None,
                          local=lambda t, woke=True: done.append(t) or {"reply": ""} if "steam" in t else None)
        lst._beep = lambda: None
        return lst, sent, spoken, done, calls

    def test_frasi(self):
        for t in ("vai a dormire", "dormi", "buonanotte", "mettiti in modalità sonno", "ora vai in pausa"):
            self.assertTrue(ka.is_sleep(t), t)
        self.assertFalse(ka.is_sleep("che ore sono"))
        for t in ("Kestra, svegliati", "Kestra al lavoro", "Ehi Kestra, è il momento di svegliarsi", "Kestra a lavoro"):
            self.assertTrue(ka.is_wakeup(t), t)
        for t in ("Kestra", "svegliati", "Kestra che ore sono"):
            self.assertFalse(ka.is_wakeup(t), t)

    def test_dorme_e_non_risponde_poi_battimani_e_frase(self):
        from unittest import mock
        p = mock.patch.object(ka, "sleep_option", lambda key, default=True: False)  # comandi nel sonno spenti
        p.start()
        self.addCleanup(p.stop)
        lst, sent, spoken, done, calls = self.make(["Kestra vai a dormire", "Kestra svegliati", "Kestra", "Kestra svegliati"])
        z = np.zeros(16000, dtype=np.float32)
        lst.handle(z)
        self.assertTrue(lst.asleep)
        n = len(calls)
        for _ in range(3):  # niente battito: non trascrive neanche
            lst.handle(z)
        self.assertEqual(len(calls), n)
        lst.clap_until = time.time() + 5  # battito di mani
        lst.handle(z)  # "Kestra svegliati" → sveglia
        self.assertFalse(lst.asleep)
        self.assertIn("Eccomi", spoken[-1])
        self.assertEqual(sent, [])

    def test_solo_kestra_dopo_il_battito_non_basta(self):
        lst, sent, spoken, done, calls = self.make(["Kestra vai a dormire", "Kestra", "apri steam"])
        z = np.zeros(16000, dtype=np.float32)
        lst.handle(z)
        lst.clap_until = time.time() + 5
        lst.handle(z)
        lst.handle(z)
        self.assertTrue(lst.asleep)
        self.assertEqual((sent, done), ([], []))  # dormendo nemmeno i comandi del PC

    def test_comandi_del_pc_mentre_dorme(self):
        """Alessio 26/11: "quando Kestra dorme l'apertura file a voce deve funzionare se attivato". Comando chiaro del
        PC = si fa, in silenzio, e Kestra resta addormentata; le domande no; con l'opzione spenta niente."""
        from unittest import mock
        p = mock.patch.object(ka, "sleep_option", lambda key, default=True: True)
        p.start()
        self.addCleanup(p.stop)
        lst, sent, spoken, done, calls = self.make(["Kestra vai a dormire", "apri steam", "che ore sono"])
        z = np.zeros(16000, dtype=np.float32)
        lst.handle(z)
        n_spoken = len(spoken)
        lst.handle(z)  # "apri steam": fatto
        lst.handle(z)  # "che ore sono": niente
        self.assertTrue(lst.asleep)
        self.assertEqual(done, ["apri steam"])
        self.assertEqual(sent, [])
        self.assertEqual(len(spoken), n_spoken)  # zitta
        lst.handle(np.zeros(16000 * 10, dtype=np.float32))  # frase lunga: non si trascrive nemmeno
        self.assertEqual(len(calls), 3)

    def test_battito_vero_del_portatile(self):
        """Battito più debole, a cavallo di due frame e con l'eco della stanza (25/11: "non esce dalla sleep mode")."""
        rng = np.random.default_rng(7)
        quiet = lambda: rng.normal(0, 80, ka.FRAME).astype(np.int16)
        for shift, amp, tau in ((400, 5000, 600), (100, 3000, 900), (0, 8000, 400)):
            c = ka.ClapDetector()
            for i in range(60):
                c.push(quiet(), i * 0.03)
            n = ka.FRAME * 8
            env = np.zeros(n)
            env[shift:] = np.exp(-np.arange(n - shift) / tau)
            sig = (rng.normal(0, amp, n) * env + rng.normal(0, 80, n)).clip(-32000, 32000).astype(np.int16)
            hits = [c.push(sig[k:k + ka.FRAME], 2 + k / ka.SR) for k in range(0, n, ka.FRAME)]
            self.assertTrue(any(hits), (shift, amp, tau))
        # la tastiera piano (colpetti deboli) non apre l'ascolto
        c = ka.ClapDetector()
        for i in range(60):
            c.push(quiet(), i * 0.03)
        key = np.zeros(ka.FRAME)
        key[:40] = rng.normal(0, 900, 40)
        self.assertFalse(c.push((key + rng.normal(0, 80, ka.FRAME)).astype(np.int16), 3.0))

    def test_hotkey_sveglia(self):
        lst = self.make([])[0]
        lst.set_sleep(True)
        lst._on_toggle()  # Ctrl+Alt+K
        self.assertFalse(lst.asleep)
        self.assertFalse(lst.session)

    def test_sonno_condiviso_avvisa_solo_i_cambi_fatti_qui(self):
        lst = self.make([])[0]
        seen = []
        lst.on_sleep = seen.append
        lst.set_sleep(True)                 # voce o battimani sul PC: va detto al server
        lst.set_sleep(True)                 # già addormentata: niente doppio avviso
        lst.set_sleep(False, notify=False)  # arrivato dal pulsante del telefono: non si rimanda indietro
        self.assertEqual(seen, [True])
        self.assertFalse(lst.asleep)
        lst._on_toggle()                    # Ctrl+Alt+K da sveglia = sessione, non sonno
        self.assertEqual(seen, [True])

    def test_nome_capito_male_ma_frase_chiara(self):
        self.assertTrue(ka.is_wakeup("Questra, svegliati!"))
        self.assertFalse(ka.is_wakeup("Svegliati."))  # il nome serve (regola di Alessio)
        self.assertTrue(ka.is_wakeup("Kestra svegliate"))
        self.assertFalse(ka.is_wakeup("Kestra."))
        self.assertFalse(ka.is_wakeup("ho sentito la sveglia stamattina"))

    def test_battito_di_mani(self):
        rng = np.random.default_rng(5)
        c = ka.ClapDetector()
        quiet = lambda: rng.normal(0, 60, ka.FRAME).astype(np.int16)
        for _ in range(40):
            self.assertFalse(c.push(quiet(), 0))
        n = ka.FRAME
        clap = (rng.normal(0, 12000, n) * np.exp(-np.arange(n) / 90)).clip(-32000, 32000).astype(np.int16)
        hits = [c.push(clap, 1.0)] + [c.push(quiet(), 1.0 + i * 0.03) for i in range(1, 6)]
        self.assertTrue(any(hits))
        # la voce (anche forte) non è un battito
        c2 = ka.ClapDetector()
        t = np.arange(ka.SR) / ka.SR
        v = (sum(np.sin(2 * np.pi * 140 * k * t) / k for k in range(1, 8)) * 6000).astype(np.int16)
        self.assertFalse(any(c2.push(v[i:i + ka.FRAME], i / ka.SR) for i in range(0, len(v) - ka.FRAME, ka.FRAME)))


class Interruzione(unittest.TestCase):
    """Mentre Kestra parla, "Kestra, …" la zittisce e il nuovo comando parte subito (Alessio, 25/11)."""

    def make(self, first, during, local=None):
        sent, spoken, stops = [], [], []
        texts = iter([first, during])
        stopped = threading.Event()
        lst = None

        def speak(msg):
            spoken.append(msg)
            if len(spoken) > 1:
                return
            loud = tone(0.03, 4000)[:ka.FRAME]  # voce (un tono), non un valore fisso
            quiet = np.zeros(ka.FRAME, dtype=np.int16)
            for f in [loud] * 30 + [quiet] * 40:  # il Capo parla sopra la voce di Kestra
                lst._on_audio(f)
            stopped.wait(3.0)

        def stop():
            stops.append(1)
            stopped.set()

        lst = ka.Listener(send=lambda t, f: sent.append(t) or {"reply": "Allora, oggi a Klagenfurt ci sono dodici gradi e sole."},
                          speak=speak, log=lambda m: None, transcriber=lambda a: next(texts, ""),
                          stream_factory=lambda cb: None, stop_speak=stop,
                          local=local or (lambda t, woke=True: {"reply": "Apro Steam."} if "steam" in t else None))
        lst._beep = lambda: None
        lst.handle(np.zeros(16000, dtype=np.float32))
        return lst, sent, spoken, stops

    def test_kestra_fammi_questo_interrompe_e_fa_subito(self):
        lst, sent, spoken, stops = self.make("Kestra che tempo fa", "Kestra apri Steam")
        self.assertEqual(stops, [1])
        self.assertEqual(sent, ["che tempo fa"])
        self.assertEqual(spoken[-1], "Apro Steam.")

    def test_kestra_basta_la_zittisce_e_ascolta(self):
        lst, sent, spoken, stops = self.make("Kestra che tempo fa", "Kestra basta")
        self.assertEqual(stops, [1])
        self.assertEqual(len(spoken), 1)
        self.assertGreater(lst.follow_until, time.time())

    def test_la_sua_voce_dalle_casse_non_la_interrompe(self):
        lst, sent, spoken, stops = self.make("Kestra che tempo fa", "oggi a Klagenfurt ci sono dodici gradi")
        self.assertEqual(stops, [])

    def test_eco_col_nome(self):
        self.assertTrue(ka.is_echo("sono kestra la tua assistente", "Sono Kestra, la tua assistente, Capo."))
        self.assertFalse(ka.is_echo("kestra apri steam", "Sono Kestra, la tua assistente, Capo."))


class DiagnosiMicrofono(unittest.TestCase):
    def test_scrive_se_il_microfono_non_sente(self):
        logs = []
        lst = ka.Listener(send=lambda t, f: {}, speak=lambda m: None, log=logs.append, transcriber=lambda a: "",
                          stream_factory=lambda cb: None)
        lst._on_audio(np.zeros(ka.FRAME, dtype=np.int16))
        lst._report_mic(now=lst._lvl["since"] + 10)
        self.assertEqual(logs, [])  # troppo presto
        lst._report_mic(now=lst._lvl["since"] + 50)
        self.assertIn("Quasi silenzio", logs[0])

    def test_salta_il_cavo_virtuale(self):
        devs = [{"name": "Mappatore suoni Microsoft - Input", "max_input_channels": 2, "hostapi": 0},
                {"name": "CABLE Output (VB-Audio Virtual ", "max_input_channels": 8, "hostapi": 0},
                {"name": "Microfono (Realtek(R) Audio)", "max_input_channels": 2, "hostapi": 0},
                {"name": "Altoparlanti (Realtek(R) Audio)", "max_input_channels": 0, "hostapi": 0},
                {"name": "Microfono (Realtek(R) Audio)", "max_input_channels": 2, "hostapi": 2}]
        self.assertEqual(ka.pick_input_device(devs, 1), 2)
        self.assertIsNone(ka.pick_input_device(devs, 2))  # già un microfono vero: si lascia
        self.assertIsNone(ka.pick_input_device([devs[1]], 0))  # solo il cavo: niente da scegliere


if __name__ == "__main__":
    unittest.main()


class SessioneDiLavoro(unittest.TestCase):
    """Un tasto (o "Kestra, sessione di lavoro") e Kestra ascolta tutto senza il nome, finché non la chiudi."""

    def make(self, heard, replies):
        sent, spoken, states = [], [], []
        texts, replies = iter(heard), iter(replies)
        lst = ka.Listener(send=lambda t, f: sent.append((t, f)) or next(replies, {"reply": ""}), speak=spoken.append,
                          log=lambda m: None, transcriber=lambda a: next(texts, ""), stream_factory=lambda cb: None,
                          state=states.append)
        lst._beep = lambda: None
        return lst, sent, spoken, states

    def test_frasi_senza_nome_in_sessione(self):
        lst, sent, spoken, states = self.make(["quante calorie mi restano", "e domani che tempo fa", "grazie", "fine sessione", "che ore sono"],
                                              [{"reply": "764, Capo."}, {"reply": "Sole, Capo."}])
        lst.set_session(True)
        for _ in range(5):
            lst.handle(np.zeros(16000, dtype=np.float32))
        # Le frasi vanno a Kestra (il server scarta TV e altre persone); "grazie" non chiude e non si manda.
        self.assertEqual(sent, [("quante calorie mi restano", True), ("e domani che tempo fa", True)])
        self.assertFalse(lst.session)
        self.assertIn("Sessione di lavoro attiva", spoken[0])
        self.assertIn("chiusa", spoken[-1])
        self.assertEqual(states[-1], "WAITING")

    def test_accesa_a_voce_e_dal_tasto(self):
        lst, sent, spoken, _ = self.make(["Kestra, sessione di lavoro"], [])
        lst.handle(np.zeros(16000, dtype=np.float32))
        self.assertTrue(lst.session)
        self.assertEqual(sent, [])
        lst.request_session_toggle()
        self.assertTrue(lst._toggle.is_set())

    def test_tasti(self):
        self.assertEqual(ka.parse_hotkey("ctrl+alt+k"), (0x2 | 0x1 | 0x4000, ord("K")))
        self.assertEqual(ka.parse_hotkey("F9"), (0x4000, 0x78))
        self.assertEqual(ka.parse_hotkey("pause"), (0x4000, 0x13))
        self.assertIsNone(ka.parse_hotkey("ctrl+boh"))
        self.assertIsNone(ka.parse_hotkey("meta+k"))
        self.assertTrue(ka.is_session_off("ok chiudi la sessione grazie"))
        self.assertFalse(ka.is_session_off("chiudi chrome"))
        self.assertTrue(ka.is_session_on("modalità conversazione"))
        self.assertTrue(ka.is_session_on("avvia la sessione di lavoro"))
        self.assertFalse(ka.is_session_on("sessione"))
        self.assertFalse(ka.is_session_on("la sessione"))
        self.assertFalse(ka.is_session_on("conversazione continua"))


class ChiamataSulPc(unittest.TestCase):
    """Durante una call sul PC (Meet, Teams, Discord, Zoom, WhatsApp...) Kestra resta silenziosa finché non la chiami chiaramente."""

    def test_rilevamento_titoli_call(self):
        self.assertEqual(ka.is_call_window_title("Meet - abc-defg-hij - Google Chrome"), "Google Meet")
        self.assertEqual(ka.is_call_window_title("Zoom Meeting"), "Zoom")
        self.assertEqual(ka.is_call_window_title("Riunione giornaliera | Microsoft Teams"), "Teams")
        self.assertEqual(ka.is_call_window_title("Videochiamata con Marco"), "Chiamata")
        self.assertEqual(ka.is_call_window_title("Slack Huddle - #dev"), "Slack Huddle")
        self.assertEqual(ka.is_call_window_title("YouTube - Google Chrome"), "")
        self.assertEqual(ka.is_call_window_title("Discord - #generale"), "")
        self.assertEqual(ka.is_call_window_title("Microsoft Teams"), "")

    def test_rilevamento_app_microfono_esclude_python_e_app_chiuse(self):
        entries = [
            ("C:#Python#python.exe", True, 100, 0),
            ("C:#Resolve#Resolve.exe", True, 100, 0),  # crashata in passato: non è nei processi attivi
            ("C:#Discord#Discord.exe", True, 200, 0),
        ]
        # Senza Discord in esecuzione non segnala nulla
        self.assertEqual(ka.detect_mic_app_in_use(running_procs={"python.exe", "explorer.exe"}, entries=entries), "")
        # Con Discord attivo lo rileva
        self.assertEqual(ka.detect_mic_app_in_use(running_procs={"python.exe", "discord.exe"}, entries=entries), "discord")
        # UWP Teams attivo
        uwp = [("MSTeams_8wekyb3d8bbwe", False, 300, 0)]
        self.assertEqual(ka.detect_mic_app_in_use(running_procs={"ms-teams.exe"}, entries=uwp), "msteams")
        self.assertEqual(ka.detect_mic_app_in_use(running_procs={"explorer.exe"}, entries=uwp), "")

    def test_in_call_ignora_comandi_senza_nome_e_parole_vicine(self):
        sent, spoken, local_calls = [], [], []
        texts = iter(["apri steam", "Questa.", "ehi questa", "kesta che ore sono", "condivido lo schermo ragazzi"])
        lst = ka.Listener(
            send=lambda t, f: sent.append((t, f)) or {"reply": "Ok."},
            speak=spoken.append, log=lambda m: None,
            transcriber=lambda a: next(texts, ""), stream_factory=lambda cb: None,
            local=lambda t, woke=True: local_calls.append((t, woke)) or {"reply": "Apro Steam."},
            in_call=lambda: "discord",
        )
        for _ in range(5):
            lst.handle(np.zeros(16000, dtype=np.float32))
        self.assertEqual(sent, [])
        self.assertEqual(spoken, [])
        self.assertEqual(local_calls, [])

    def test_in_call_risponde_solo_a_kestra_e_torna_subito_zitta(self):
        sent, spoken, states, calls = [], [], [], []
        texts = iter(["Kestra che ore sono", "ok ragazzi andiamo avanti", "Kestra apri Steam", "perfetto grazie Marco"])
        lst = ka.Listener(
            send=lambda t, f: sent.append((t, f)) or {"reply": "Sono le 15, Capo.", "expectReply": False},
            speak=spoken.append, log=lambda m: None,
            transcriber=lambda a: next(texts, ""), stream_factory=lambda cb: None,
            state=states.append,
            claim=lambda: calls.append("claim") or True,
            release=lambda: calls.append("release"),
            local=lambda t, woke=True: {"reply": "Apro Steam."} if "steam" in t else None,
            in_call=lambda: "Google Meet",
        )
        for _ in range(4):
            lst.handle(np.zeros(16000, dtype=np.float32))
        self.assertEqual(sent, [("che ore sono", False)])
        self.assertEqual(spoken, ["Sono le 15, Capo.", "Apro Steam."])
        self.assertEqual(lst.follow_until, 0.0)
        self.assertEqual(states[-1], "WAITING")
        self.assertIn("release", calls)

    def test_inizio_call_chiude_ascolto_aperto_e_comando_sono_in_call(self):
        in_call_state = {"app": ""}
        states, calls = [], []
        texts = iter(["Kestra che ore sono", "Kestra sono in call"])
        lst = ka.Listener(
            send=lambda t, f: {"reply": "Sono le 15, Capo.", "expectReply": False},
            speak=lambda t: None, log=lambda m: None,
            transcriber=lambda a: next(texts, ""), stream_factory=lambda cb: None,
            state=states.append,
            claim=lambda: calls.append("claim") or True,
            release=lambda: calls.append("release"),
            in_call=lambda: in_call_state["app"],
        )
        lst.handle(np.zeros(16000, dtype=np.float32))
        self.assertGreater(lst.follow_until, time.time())
        # Parte una call: chiude subito la finestra aperta da 60 s
        in_call_state["app"] = "Teams"
        lst._check_call()
        self.assertEqual(lst.follow_until, 0.0)
        self.assertEqual(states[-1], "WAITING")
        self.assertEqual(calls, ["claim", "release"])
        # Anche dire "Kestra sono in call" chiude subito senza aprire finestra
        in_call_state["app"] = ""
        lst.handle(np.zeros(16000, dtype=np.float32))
        self.assertEqual(lst.follow_until, 0.0)
        self.assertEqual(states[-1], "WAITING")
