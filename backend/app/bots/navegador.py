"""El Chrome de los bots: el instalado en la PC, visible y con un perfil propio.

El perfil queda en datos/navegador: así la sesión de miBA dura entre una corrida y la
otra y no hay que iniciar sesión cada vez. Con ARCIBA_BOT_OCULTO=1 corre sin ventana
(en ese modo no se puede resolver un captcha a mano).
"""

from __future__ import annotations

import logging
import os
import re
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from ..db import DATOS
from ..servicio import ErrorDeUso

PERFIL = DATOS / "navegador"
CAPTURAS = DATOS / "bots"
log = logging.getLogger("arciba.bots")


def oculto() -> bool:
    from .. import ajustes

    return os.environ.get("ARCIBA_BOT_OCULTO") == "1" or bool(ajustes.leer().get("navegador_oculto"))


def cerrado(e: Exception) -> bool:
    """Si la falla es porque cerraron la ventana (y no porque el sitio cortó la conexión)."""
    return "has been closed" in str(e)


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
        except Error as e:  # lo que ningún paso supo explicar: al menos se dice qué tipo de falla fue
            log.exception("Falló el navegador del bot")
            if cerrado(e):
                raise ErrorDeUso("Se cerró la ventana de Chrome del bot antes de terminar. No la cierres mientras trabaja.") from e
            raise ErrorDeUso("La página dejó de responder o cambió mientras el bot trabajaba. Probá de nuevo en unos minutos.") from e
        finally:
            try:
                contexto.close()
            except Error as e:  # ya la habían cerrado: que no tape el motivo de verdad
                if not cerrado(e):
                    raise


def capturas(desde: str | None = None, hasta: str | None = None) -> list[dict]:
    """Las capturas guardadas, de la más nueva a la más vieja. «desde» y «hasta»: fechas ISO."""
    if not CAPTURAS.is_dir():
        return []
    lista = []
    for carpeta in sorted((c for c in CAPTURAS.iterdir() if c.is_dir()), reverse=True):
        try:
            cuando = datetime.strptime(carpeta.name, "%Y-%m-%d_%H%M%S").isoformat()
        except ValueError:
            continue
        if (desde and cuando < desde[:19]) or (hasta and cuando > hasta[:19]):
            continue
        for png in sorted(carpeta.glob("*.png")):
            lista.append({"carpeta": carpeta.name, "archivo": png.name, "nombre": png.stem.replace("-", " "), "fecha": cuando})
    return lista


def captura(carpeta: str, archivo: str) -> Path | None:
    """La ruta de una captura, solo si es un .png de la carpeta de capturas."""
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}_\d{6}", carpeta) or not re.fullmatch(r"[\w-]+\.png", archivo):
        return None
    ruta = CAPTURAS / carpeta / archivo
    return ruta if ruta.is_file() else None


def guardar_captura(pagina, nombre: str, entera: bool = True) -> Path:
    """Captura y HTML de la pantalla actual, para revisar después qué vio el bot."""
    carpeta = CAPTURAS / f"{datetime.now():%Y-%m-%d_%H%M%S}"
    carpeta.mkdir(parents=True, exist_ok=True)
    pagina.screenshot(path=str(carpeta / f"{nombre}.png"), full_page=entera)
    (carpeta / f"{nombre}.html").write_text(pagina.content(), encoding="utf-8")
    return carpeta
