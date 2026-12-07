"""La cuenta de AGIP (CUIT y clave fiscal) que va a usar el bot para entrar a e-ARCIBA.

Se guarda en el Administrador de credenciales de Windows, nunca en la base ni
en archivos: la clave no queda en `datos/` ni en las copias de seguridad, y la
API nunca la devuelve.
"""

from __future__ import annotations

import keyring
from keyring.errors import PasswordDeleteError

from . import arciba

SERVICIO = "ARCIBA Materiales San Fernando - AGIP"
USUARIO_CUIT = "cuit"


class CuentaInvalida(ValueError):
    pass


def estado() -> dict:
    """Lo que se puede mostrar: el CUIT y si hay clave. Nunca la clave."""
    cuit = keyring.get_password(SERVICIO, USUARIO_CUIT)
    return {"cuit": cuit, "tiene_clave": bool(cuit and keyring.get_password(SERVICIO, cuit))}


def guardar(cuit: str, clave: str) -> dict:
    cuit = arciba.solo_digitos(cuit)
    if not arciba.cuit_valido(cuit):
        raise CuentaInvalida("El CUIT no es válido: revisá los 11 números.")
    if not clave:
        raise CuentaInvalida("Falta la clave fiscal.")
    anterior = keyring.get_password(SERVICIO, USUARIO_CUIT)
    keyring.set_password(SERVICIO, cuit, clave)
    keyring.set_password(SERVICIO, USUARIO_CUIT, cuit)
    if anterior and anterior != cuit:
        _borrar(anterior)
    return estado()


def borrar() -> dict:
    cuit = keyring.get_password(SERVICIO, USUARIO_CUIT)
    if cuit:
        _borrar(cuit)
    _borrar(USUARIO_CUIT)
    return estado()


def leer() -> tuple[str, str] | None:
    """Para el bot: el CUIT y la clave, o None si no están cargados. No se expone en la API."""
    cuit = keyring.get_password(SERVICIO, USUARIO_CUIT)
    clave = cuit and keyring.get_password(SERVICIO, cuit)
    return (cuit, clave) if cuit and clave else None


def _borrar(usuario: str) -> None:
    try:
        keyring.delete_password(SERVICIO, usuario)
    except PasswordDeleteError:
        pass
