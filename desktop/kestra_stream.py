"""Film e serie dentro una finestra di Kestra sul PC (Alessio, 24/11).

Prime Video, Netflix, Disney+ e simili non si possono mettere dentro il player di Kestra:
bloccano l'incorporamento e servono la protezione dei contenuti (DRM) del browser vero.
Si aprono quindi in una finestra "app" di Chrome o Edge: niente schede, niente barra degli
indirizzi, un riquadro solo col video, col profilo dove il Capo ha già fatto l'accesso.
Una finestra nuova per ogni richiesta, così ne possono stare aperte più di una.
"""
import os
import re
import shutil

STREAM_HOSTS = re.compile(
    r"^https?://(?:[a-z0-9-]+\.)*(?:primevideo\.com|netflix\.com|disneyplus\.com|crunchyroll\.com|"
    r"raiplay\.it|mediasetinfinity\.(?:mediaset\.)?it|nowtv\.it|now\.tv|paramountplus\.com|tv\.apple\.com|"
    r"twitch\.(?:tv|com)|dazn\.com|max\.com|skyshowtime\.com|plex\.tv|pluto\.tv)(?:[/?#]|$)",
    re.I,
)
# La pagina di Amazon con i video (amazon.it/gp/video) è Prime Video.
AMAZON_VIDEO = re.compile(r"^https?://(?:www\.)?amazon\.[a-z.]+/(?:gp/video|Amazon-Video)", re.I)


def is_stream_url(url: str) -> bool:
    u = (url or "").strip()
    return bool(STREAM_HOSTS.match(u) or AMAZON_VIDEO.match(u))


def find_edge_exe() -> str:
    for p in (
        os.path.expandvars(r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
        os.path.expandvars(r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"),
    ):
        if os.path.exists(p):
            return p
    return shutil.which("msedge") or ""


def stream_window_cmd(url: str, browser: str, profile_dir: str = "", size=(1280, 760)) -> list:
    """Comando per aprire `url` in una finestra a sé, senza schede (modalità app di Chrome/Edge)."""
    cmd = [browser]
    if profile_dir:
        cmd.append(f"--profile-directory={profile_dir}")
    cmd += [f"--app={url}", f"--window-size={int(size[0])},{int(size[1])}"]
    return cmd
