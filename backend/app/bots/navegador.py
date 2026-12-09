"""El Chrome de los bots: el instalado en la PC, visible y con un perfil propio.

El perfil queda en datos/navegador: así la sesión de miBA dura entre una corrida y la
otra y no hay que iniciar sesión cada vez. Con ARCIBA_BOT_OCULTO=1 corre sin ventana
(en ese modo no se puede resolver un captcha a mano).
"""

from __future__ import annotations

import os
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from ..db import DATOS
from ..servicio import ErrorDeUso

PERFIL = DATOS / "navegador"
CAPTURAS = DATOS / "bots"


def oculto() -> bool:
    return os.environ.get("ARCIBA_BOT_OCULTO") == "1"


@contextmanager
def abrir():
    from playwright.sync_api import Error, sync_playwright

    with sync_playwright() as pw:
        try:
            contexto = pw.chromium.launch_persistent_context(
                str(PERFIL), channel="chrome", headless=oculto(), no_viewport=True,
                locale="es-AR", accept_downloads=True, args=["--start-maximized"],
            )
        except Error as e:
            raise ErrorDeUso(f"No se pudo abrir Chrome para el bot. ¿Está instalado y cerrado el de otra corrida? ({str(e).splitlines()[0]})") from e
        contexto.set_default_timeout(30_000)
        try:
            yield contexto.pages[0] if contexto.pages else contexto.new_page()
        finally:
            contexto.close()


def guardar_captura(pagina, nombre: str) -> Path:
    """Captura y HTML de la pantalla actual, para revisar después qué vio el bot."""
    carpeta = CAPTURAS / f"{datetime.now():%Y-%m-%d_%H%M%S}"
    carpeta.mkdir(parents=True, exist_ok=True)
    pagina.screenshot(path=str(carpeta / f"{nombre}.png"), full_page=True)
    (carpeta / f"{nombre}.html").write_text(pagina.content(), encoding="utf-8")
    return carpeta
