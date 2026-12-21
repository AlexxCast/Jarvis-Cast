#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Occhio di Kestra in rete (XIAO ESP32S3 Sense): scelta della sorgente e lettura del flusso MJPEG."""

import io
import time
import unittest

import kestra_occhio as ko

JPG1 = b"\xff\xd8" + b"uno" * 50 + b"\xff\xd9"
JPG2 = b"\xff\xd8" + b"\x00\xff\x00due" * 40 + b"\xff\xd9"


def parte(jpg: bytes, length: bool = True) -> bytes:
    head = b"--kestraframe\r\nContent-Type: image/jpeg\r\n"
    if length:
        head += b"Content-Length: " + str(len(jpg)).encode() + b"\r\n"
    return head + b"\r\n" + jpg + b"\r\n"


class Sorgente(unittest.TestCase):
    def test_numero_e_webcam(self):
        self.assertEqual(ko.source_from({}), 0)
        self.assertEqual(ko.source_from({"os_camera": 1}), 1)
        self.assertEqual(ko.source_from({"os_camera": "2"}), 2)
        self.assertEqual(ko.source_from({"os_camera": "boh"}), 0)

    def test_occhio(self):
        self.assertEqual(ko.source_from({"os_camera": "occhio"}), ko.OCCHIO_URL)
        self.assertEqual(ko.source_from({"os_camera": "XIAO"}), ko.OCCHIO_URL)
        url = "http://192.168.1.50:81/stream?k=abc"
        self.assertEqual(ko.source_from({"os_camera": "occhio", "os_occhio": url}), url)
        self.assertEqual(ko.source_from({"os_camera": url}), url)
        self.assertTrue(ko.is_network(url))
        self.assertFalse(ko.is_network(0))

    def test_non_raggiungibile(self):
        self.assertFalse(ko.reachable("http://127.0.0.1:1/stream", timeout=0.3))


class Flusso(unittest.TestCase):
    def test_con_lunghezza(self):
        foto, resto = ko.split_parts(parte(JPG1) + parte(JPG2))
        self.assertEqual(foto, [JPG1, JPG2])
        self.assertLess(len(resto), 10)

    def test_a_pezzi(self):
        dati = parte(JPG1) + parte(JPG2)
        buf, viste = b"", []
        for i in range(0, len(dati), 7):  # arriva a pezzetti, come dalla rete
            buf += dati[i:i + 7]
            foto, buf = ko.split_parts(buf)
            viste += foto
        self.assertEqual(viste, [JPG1, JPG2])

    def test_senza_lunghezza(self):
        foto, _ = ko.split_parts(parte(JPG1, length=False) + parte(JPG2, length=False))
        self.assertEqual(foto, [JPG1, JPG2])

    def test_solo_spazzatura(self):
        foto, resto = ko.split_parts(b"x" * 10000)
        self.assertEqual(foto, [])
        self.assertLessEqual(len(resto), 4096)


class _Risposta(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()


class Camera(unittest.TestCase):
    def test_tiene_solo_l_ultima_e_si_ricollega(self):
        chiamate = []

        def opener(url):
            chiamate.append(url)
            if len(chiamate) == 1:
                raise OSError("spento")
            return _Risposta(parte(JPG1) + parte(JPG2))

        log = []
        cam = ko.NetCamera("http://occhio/stream", log=log.append, opener=opener, retry_s=0.05)
        try:
            t = time.time()
            while cam.latest_jpeg() is None and time.time() - t < 3:
                time.sleep(0.02)
            self.assertEqual(cam.latest_jpeg(), JPG2)  # l'ultima, non quella in coda
            self.assertGreaterEqual(len(chiamate), 2)
            self.assertTrue(any("non raggiungibile" in m for m in log))
            self.assertTrue(cam.isOpened())
        finally:
            cam.release()
        self.assertFalse(cam.isOpened())

    def test_niente_foto_vecchie(self):
        cam = ko.NetCamera("http://occhio/stream", log=lambda m: None,
                           opener=lambda u: (_ for _ in ()).throw(OSError("no")), retry_s=10)
        try:
            ok, frame = cam.read()
            self.assertFalse(ok)
            self.assertIsNone(frame)
            with cam._lock:
                cam._jpeg, cam._jpeg_at = JPG1, time.time() - 10
            self.assertIsNone(cam.latest_jpeg())  # di 10 s fa: non è "adesso"
        finally:
            cam.release()


if __name__ == "__main__":
    unittest.main()
