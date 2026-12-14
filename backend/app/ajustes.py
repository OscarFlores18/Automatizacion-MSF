"""Ajustes de la app que cambia el usuario (no secretos): datos/ajustes.json."""

from __future__ import annotations

import json
import threading

from .db import DATOS

ARCHIVO = DATOS / "ajustes.json"
POR_DEFECTO = {
    "pausa_agip_s": 3.0,
    # A quién representa la cuenta miBA en AGIP: el CUIT o parte del nombre de la empresa.
    "representado": "MATERIALES SAN FERNANDO",
    # Chrome sin ventana. Si algo pide un captcha, el bot se frena y pide abrirlo con ventana.
    "navegador_oculto": False,
    # Al iniciar una ejecución, viene marcado «comparar con e-ARCIBA».
    "comparar_earciba": True,
    # CUIT de Materiales San Fernando como agente de ARBA: va en el nombre del lote de retenciones.
    "cuit_agente_arba": "30709250538",
    # Las alícuotas de percepción que ARBA acepta: las demás se marcan para corregir a mano.
    "alicuotas_percepcion_arba": "",
    # Libro Mayor de ARCIBA: qué título del Excel es cada columna, si no se reconoció solo.
    "columnas_mayor": {},
    # Cliente al que se le descuentan las notas de crédito que no aparecen en el Libro Mayor
    # (parte de la razón social o el CUIT).
    "cliente_descuento_nc": "SUDAMERICANA",
    # Débito y Crédito: la empresa en Xubio y ARCA (no es Materiales San Fernando).
    "empresa_debito_credito": "ESBA FLORIDA S.A.",
}
_candado = threading.Lock()


def leer() -> dict:
    try:
        guardados = json.loads(ARCHIVO.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        guardados = {}
    datos = {k: guardados.get(k, v) for k, v in POR_DEFECTO.items()}
    if not str(datos["representado"]).strip():
        datos["representado"] = POR_DEFECTO["representado"]  # vacío = el predeterminado
    if not str(datos["cliente_descuento_nc"]).strip():
        datos["cliente_descuento_nc"] = POR_DEFECTO["cliente_descuento_nc"]
    if not str(datos["cuit_agente_arba"]).strip():
        datos["cuit_agente_arba"] = POR_DEFECTO["cuit_agente_arba"]
    if not str(datos["alicuotas_percepcion_arba"]).strip():
        from .percepciones import ALICUOTAS_POR_DEFECTO

        datos["alicuotas_percepcion_arba"] = ALICUOTAS_POR_DEFECTO
    return datos


def guardar(cambios: dict) -> dict:
    with _candado:
        actuales = leer()
        actuales.update({k: v for k, v in cambios.items() if k in POR_DEFECTO})
        ARCHIVO.write_text(json.dumps(actuales, indent=2), encoding="utf-8")
    return leer()
