import unittest

import kestra_stream as ks


class StreamWindow(unittest.TestCase):
    def test_servizi_di_streaming(self):
        for u in ("https://www.primevideo.com/search/ref=atv_nb_sbox?phrase=Helluva%20Boss", "https://www.netflix.com/search?q=dark",
                  "https://www.disneyplus.com/search?q=x", "https://www.raiplay.it/", "https://www.amazon.it/gp/video/detail/ABC"):
            self.assertTrue(ks.is_stream_url(u), u)
        for u in ("https://www.youtube.com/watch?v=x", "https://www.google.com/search?q=netflix.com", "https://notnetflix.com/", "https://www.amazon.it/s?k=tv"):
            self.assertFalse(ks.is_stream_url(u), u)

    def test_finestra_senza_schede_col_profilo(self):
        cmd = ks.stream_window_cmd("https://www.netflix.com/", "chrome.exe", "Profile 1")
        self.assertEqual(cmd[0], "chrome.exe")
        self.assertIn("--profile-directory=Profile 1", cmd)
        self.assertIn("--app=https://www.netflix.com/", cmd)
        self.assertNotIn("--profile-directory=", " ".join(ks.stream_window_cmd("https://x", "msedge.exe")))


if __name__ == "__main__":
    unittest.main()
