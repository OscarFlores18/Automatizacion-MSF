"""Credenciales de los sitios en los que entran los bots (AGIP, ARBA, ARCA, Xubio).

SAP no está: el TXT de San Fernando llega por mail y se carga en la página.

Se guardan en el Administrador de credenciales de Windows, nunca en la base ni
en archivos: la clave no queda en `datos/` ni en las copias de seguridad, y la
API nunca la devuelve (solo dice si está cargada).
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass

import keyring
from keyring.errors import PasswordDeleteError

from . import arciba

# La app de prueba (desktop.py) usa otro nombre: no pisa las cuentas de la página.
SERVICIO = os.environ.get("ARCIBA_CUENTA", "ARCIBA Materiales San Fernando - AGIP")
# Dónde se guarda qué usuario corresponde a cada sistema (la clave va con el usuario).
USUARIO_CUIT = "cuit"


CUIL_O_CORREO = "CUIL o correo electrónico"
_CORREO = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@dataclass(frozen=True)
class Sistema:
    nombre: str
    # «CUIT» se valida como CUIT; «CUIL o correo electrónico» acepta cualquiera de los dos.
    usuario: str
    uso: str


SISTEMAS: dict[str, Sistema] = {
    # AGIP entra con la cuenta miBA (login.buenosaires.gob.ar): CUIL o correo y contraseña.
    "agip": Sistema("AGIP / e-ARCIBA", CUIL_O_CORREO,
                    "Cuenta miBA. Para consultar la situación de los CUIT y subir el TXT a e-ARCIBA."),
    "arba": Sistema("ARBA", "CUIT", "CUIT y CIT. Para dejar lista la DDJJ quincenal de retenciones (actividad 6)."),
    "arca": Sistema("ARCA", "CUIT", "La de ESBA Florida, para las compensaciones de Débito y Crédito. El bot entra y te deja en la pantalla: confirmás vos."),
    "xubio": Sistema("Xubio", "Correo electrónico", "Para bajar el Libro Mayor de Débito y Crédito (solo lee)."),
}


class CuentaInvalida(ValueError):
    pass


def _servicio(sistema: str) -> str:
    # AGIP conserva el nombre de siempre: así no se pierde la cuenta ya cargada.
    if sistema == "agip":
        return SERVICIO
    return f"{SERVICIO.removesuffix(' - AGIP')} - {SISTEMAS[sistema].nombre}"


def _sistema(sistema: str) -> Sistema:
    if sistema not in SISTEMAS:
        raise CuentaInvalida(f"No hay credenciales para «{sistema}».")
    return SISTEMAS[sistema]


def estado(sistema: str = "agip") -> dict:
    """Lo que se puede mostrar: el usuario y si hay clave. Nunca la clave."""
    datos = _sistema(sistema)
    servicio = _servicio(sistema)
    usuario = keyring.get_password(servicio, USUARIO_CUIT)
    return {
        "sistema": sistema,
        "nombre": datos.nombre,
        "etiqueta_usuario": datos.usuario,
        "uso": datos.uso,
        "usuario": usuario,
        "tiene_clave": bool(usuario and keyring.get_password(servicio, usuario)),
    }


def todas() -> list[dict]:
    return [estado(s) for s in SISTEMAS]


def guardar(sistema: str, usuario: str, clave: str) -> dict:
    datos = _sistema(sistema)
    if datos.usuario == "CUIT":
        usuario = arciba.solo_digitos(usuario)
        if not arciba.cuit_valido(usuario):
            raise CuentaInvalida("El CUIT no es válido: revisá los 11 números.")
    elif "@" in usuario:
        usuario = usuario.strip().lower()
        if not _CORREO.match(usuario):
            raise CuentaInvalida("El correo no es válido.")
    elif datos.usuario != CUIL_O_CORREO:
        raise CuentaInvalida("Poné el correo con el que entrás a Xubio.")
    else:
        usuario = arciba.solo_digitos(usuario)
        if not arciba.cuit_valido(usuario):
            raise CuentaInvalida("Poné el correo o el CUIL (11 números) de la cuenta miBA.")
    if not clave:
        raise CuentaInvalida("Falta la clave.")
    servicio = _servicio(sistema)
    anterior = keyring.get_password(servicio, USUARIO_CUIT)
    keyring.set_password(servicio, usuario, clave)
    keyring.set_password(servicio, USUARIO_CUIT, usuario)
    if anterior and anterior != usuario:
        _borrar(servicio, anterior)
    return estado(sistema)


def borrar(sistema: str = "agip") -> dict:
    _sistema(sistema)
    servicio = _servicio(sistema)
    usuario = keyring.get_password(servicio, USUARIO_CUIT)
    if usuario:
        _borrar(servicio, usuario)
    _borrar(servicio, USUARIO_CUIT)
    return estado(sistema)


def leer(sistema: str = "agip") -> tuple[str, str] | None:
    """Para los bots: el usuario y la clave, o None si no están. No se expone en la API."""
    servicio = _servicio(sistema)
    usuario = keyring.get_password(servicio, USUARIO_CUIT)
    clave = usuario and keyring.get_password(servicio, usuario)
    return (usuario, clave) if usuario and clave else None


def _borrar(servicio: str, usuario: str) -> None:
    try:
        keyring.delete_password(servicio, usuario)
    except PasswordDeleteError:
        pass
