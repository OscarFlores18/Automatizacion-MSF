"""Control Tributario como app de Windows (igual que Control de Facturas).

Un solo proceso: FastAPI corre en un hilo en 127.0.0.1 y además sirve el build de
Angular; pywebview abre una ventana propia (WebView2, el motor de Edge que ya trae
Windows) apuntando a ese servidor. Al cerrar la ventana se apaga el servidor.

Guarda todo en Documentos\\Control Tributario (base, archivos subidos y generados), aparte
de la versión de desarrollo (backend\\datos). Las credenciales son las mismas: están en el
Administrador de credenciales de Windows, así que no hay que cargarlas de nuevo en esta PC.

    Desde el código:  .venv\\Scripts\\python desktop.py   (antes: cd frontend; npx ng build)
    Empaquetada:      .\\build_app.ps1  ->  dist\\ControlTributario-Setup.exe
"""

from __future__ import annotations

import os
import socket
import sys
import threading
import time
import urllib.request
from pathlib import Path

TITULO = "Control Tributario"
ESPERA_MAX_S = 60
# Si ya existe, hay otra ventana abierta: se la trae al frente en vez de abrir otra.
MUTEX = "Local\\ControlTributario-una-sola-ventana"
# Siempre el mismo puerto: la ventana guarda lo del navegador (el recorrido ya visto)
# por dirección; con un puerto distinto en cada apertura se perdería.
PUERTOS_FIJOS = (48527, 48528, 48529)

EMPAQUETADA = getattr(sys, "frozen", False)
RAIZ = Path(__file__).resolve().parent
# CONTROL_TRIBUTARIO_CARPETA: para probarla sin tocar los datos de verdad.
CARPETA = Path(os.environ.get("CONTROL_TRIBUTARIO_CARPETA") or Path.home() / "Documents" / "Control Tributario")

PANTALLA_CARGA = """<!doctype html>
<html lang="es"><head><meta charset="utf-8"><style>
  html,body{height:100%;margin:0}
  body{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:16px;
    font-family:"Segoe UI",system-ui,sans-serif;color:#fff;
    background:linear-gradient(135deg,#0f2a5c 0%,#1e40af 55%,#0e7490 100%)}
  h1{font-size:26px;font-weight:700;margin:0}
  p{margin:0;opacity:.8;font-size:14px}
  .r{width:38px;height:38px;border:4px solid rgba(255,255,255,.25);border-top-color:#fff;
    border-radius:50%;animation:g .9s linear infinite}
  @keyframes g{to{transform:rotate(360deg)}}
</style></head><body>
  <div class="r"></div>
  <h1>Control Tributario</h1>
  <p>Abriendo…</p>
</body></html>"""


def _pagina() -> Path:
    """El build de Angular: adentro del .exe, o el de frontend\\dist desde el código."""
    if EMPAQUETADA:
        return Path(sys._MEIPASS) / "frontend"  # type: ignore[attr-defined]
    return RAIZ / "frontend" / "dist" / "arciba" / "browser"


def _preparar_entorno() -> None:
    """Antes de importar el backend: de acá saca la carpeta de datos y la página."""
    os.environ["ARCIBA_DATOS"] = str(CARPETA / "datos")
    os.environ["ARCIBA_PAGINA"] = str(_pagina())
    if not EMPAQUETADA:
        sys.path.insert(0, str(RAIZ / "backend"))


def _salidas_sin_consola() -> None:
    """Sin consola, sys.stdout/stderr son None y cualquier print rompe."""
    nulo = open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115 - vive lo que vive el proceso
    if sys.stdout is None:
        sys.stdout = nulo
    if sys.stderr is None:
        sys.stderr = nulo


_MUTEX = None


def _ya_hay_una_abierta() -> bool:
    if os.name != "nt":
        return False
    import ctypes

    global _MUTEX
    _MUTEX = ctypes.windll.kernel32.CreateMutexW(None, False, MUTEX)
    if ctypes.windll.kernel32.GetLastError() != 183:  # ERROR_ALREADY_EXISTS
        return False
    ventana = ctypes.windll.user32.FindWindowW(None, TITULO)
    if ventana:
        ctypes.windll.user32.ShowWindow(ventana, 9)  # SW_RESTORE
        ctypes.windll.user32.SetForegroundWindow(ventana)
    return True


def _avisar_error(texto: str) -> None:
    """Sin consola no hay dónde leer un error: ventanita de Windows."""
    try:
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, texto, TITULO, 0x10)
    except Exception:  # noqa: BLE001
        pass


def _puerto_libre() -> int:
    for puerto in PUERTOS_FIJOS:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", puerto))
            except OSError:
                continue
            return puerto
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _esperar(url: str, vivo) -> bool:
    limite = time.monotonic() + ESPERA_MAX_S
    while time.monotonic() < limite and vivo():
        try:
            with urllib.request.urlopen(f"{url}/api/salud", timeout=2) as r:
                if r.status == 200:
                    return True
        except OSError:
            pass
        time.sleep(0.15)
    return False


class _Backend:
    """FastAPI en un hilo; se arranca con la ventana ya a la vista."""

    def __init__(self) -> None:
        self.servidor = None
        self.hilo: threading.Thread | None = None

    def arrancar(self, ventana) -> None:
        if not (_pagina() / "index.html").is_file():
            _avisar_error(f"Falta la página compilada en:\n{_pagina()}\n\nCorré antes: cd frontend; npx ng build")
            ventana.destroy()
            return
        try:
            import uvicorn
            from app.main import app
        except Exception as exc:  # noqa: BLE001 - sin consola, se avisa y se cierra
            _avisar_error(f"No se pudo iniciar Control Tributario.\n\n{exc}")
            ventana.destroy()
            return

        puerto = _puerto_libre()
        url = f"http://127.0.0.1:{puerto}"
        self.servidor = uvicorn.Server(
            uvicorn.Config(app, host="127.0.0.1", port=puerto, log_config=None, log_level="warning", access_log=False)
        )
        self.hilo = threading.Thread(target=self.servidor.run, name="uvicorn", daemon=True)
        self.hilo.start()
        if not _esperar(url, self.hilo.is_alive):
            _avisar_error(f"No se pudo iniciar Control Tributario en {url}.")
            ventana.destroy()
            return
        ventana.load_url(url)

    def detener(self) -> None:
        if self.servidor is not None:
            self.servidor.should_exit = True
        if self.hilo is not None:
            self.hilo.join(timeout=10)


def main() -> int:
    _salidas_sin_consola()
    if _ya_hay_una_abierta():
        return 0
    _preparar_entorno()
    CARPETA.mkdir(parents=True, exist_ok=True)

    import webview

    # El Excel de revisión y los TXT generados se bajan a Descargas.
    webview.settings["ALLOW_DOWNLOADS"] = True
    webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True

    backend = _Backend()
    ventana = webview.create_window(
        TITULO, html=PANTALLA_CARGA, width=1280, height=820, min_size=(900, 600), maximized=True, text_select=True
    )
    # private_mode=False: lo que guarda la página (el recorrido ya visto) dura entre aperturas.
    webview.start(backend.arrancar, ventana, private_mode=False, storage_path=str(CARPETA / "webview"))
    backend.detener()
    return 0


if __name__ == "__main__":
    codigo = main()
    # Un hilo colgado no puede retener el proceso después de cerrar la ventana.
    os._exit(codigo)
