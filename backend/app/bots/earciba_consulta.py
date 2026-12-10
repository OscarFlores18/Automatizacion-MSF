"""Buscar en AGIP, CUIT por CUIT, qué es cada contribuyente que figura como 1 (local), y corregirlo.

Recorrido, como lo describió el estudio:
1. Ingresar → Iniciar sesión → seleccionar Materiales San Fernando → e-ARCIBA (miba.py, earciba.py).
2. «Agregar DDJJ» → año y mes del período → tipo de carga de datos «Manual» → «Guardar».
3. «Retenciones/Percepciones» → «Detalle del período» → campo «CUIT».
4. Por cada CUIT de los 1: escribirlo y leer «Ing. Brutos» y «Nro. inscrip. IB».
   IB = queda 1 con su Nro. inscrip. IB (11 cifras, ceros adelante); CM o RS = 2 con el CUIT;
   No inscripto = 4 con once ceros. Si no se puede leer, el CUIT queda sin resolver: no se inventa.
5. MUY IMPORTANTE, siempre al final (aunque algo falle en el medio): «Retenciones/Percepciones»
   → «Eliminar» (al lado de «Agregar»), para borrar la carga manual que se hizo para consultar.

Nunca presenta, confirma ni envía la DDJJ: todos los clics pasan por seguro.clic.
Si ya hay una DDJJ del período (abierta o presentada), frena: no agrega otra.
"""

from __future__ import annotations

import re
from datetime import datetime

from .. import arciba
from ..procesos import Proceso
from . import earciba, miba, navegador, seguro
from .earciba_carga import MESES, RP, _buscar, _campo, _clic, _confirmar_eliminacion
from .seguro import Frenado

PASOS = [
    "Abrir Chrome", "Ingresar e iniciar sesión", "Seleccionar Materiales San Fernando", "Entrar a e-ARCIBA",
    "Agregar DDJJ (año, mes, carga manual)", "Retenciones/Percepciones → Detalle del período",
    "Buscar cada CUIT de los 1", "Eliminar Retenciones/Percepciones",
]
PAUSA = 1.0  # segundos entre CUIT, para no saturar el sitio

# Lo que dice un campo (o un texto) de la pantalla, buscado por su etiqueta.
_LEER_CAMPO = """(patron) => {
  const re = new RegExp(patron, 'i');
  const vis = c => c && c.rendered && !c.destroyed && (!c.isVisible || c.isVisible(true));
  const campo = Ext.ComponentQuery.query('field').filter(vis).find(c => re.test(String(c.fieldLabel || c.name || '')));
  if (campo) return String((campo.getRawValue ? campo.getRawValue() : campo.getValue()) ?? '').trim();
  const texto = document.body.innerText;
  const m = texto.match(new RegExp(patron + '\\\\s*:?\\\\s*([^\\\\n\\\\t]*)', 'i'));
  return m ? m[1].trim() : null;
}"""


def interpretar(ing_brutos: str | None, nro_inscripcion: str | None) -> tuple[str, str, str | None] | None:
    """Lo que figura en AGIP → (en, situación, inscripción) para el TXT. None si no se entiende."""
    texto = " ".join((ing_brutos or "").upper().split())
    if not texto:
        return None
    if re.search(r"NO\s+INSCRIP|^NI$", texto):
        return "NI", arciba.NO_INSCRIPTO, None
    if re.search(r"\bCM\b|CONVENIO", texto):
        return "CM", arciba.CONVENIO, None
    if re.search(r"\bRS\b|SIMPLIFICADO", texto):
        return "RS", arciba.CONVENIO, None
    if re.search(r"\bIB\b|LOCAL", texto):
        numero = arciba.solo_digitos(nro_inscripcion or "")
        return ("IB", arciba.LOCAL, numero) if numero.strip("0") else None
    return None


def _guardar(documento: str, en: str, situacion: str, inscripcion: str | None, leido: str) -> None:
    from ..db import Sesion
    from ..servicio import verificar_contribuyente

    with Sesion() as s:
        verificar_contribuyente(s, documento, situacion, inscripcion or (documento if situacion == arciba.CONVENIO else None),
                                f"AGIP e-ARCIBA (bot) · {en}", f"En AGIP figura «{leido}»", datetime.now())


def _buscar_cuit(pagina, documento: str) -> tuple[str | None, str | None]:
    campo = _buscar(pagina, re.compile(r"cuit", re.I), ("field", "textfield", "combobox", "combo", "numberfield"), habilitado=True)
    entrada = pagina.locator(f"#{campo['id']} input").first
    entrada.fill(documento)
    entrada.press("Enter")
    pagina.wait_for_timeout(2000)
    return (pagina.evaluate(_LEER_CAMPO, r"ing\.?\s*brutos"), pagina.evaluate(_LEER_CAMPO, r"nro\.?\s*inscrip"))


def _eliminar_rp(pagina, p: Proceso) -> None:
    """Retenciones/Percepciones → Eliminar (al lado de Agregar). Solo se acepta un cartel de eliminar."""
    p.avance(PASOS[7], 8, 8)
    _clic(pagina, RP, "")
    eliminar = _buscar(pagina, re.compile(r"^\s*eliminar", re.I), habilitado=False)
    if eliminar["disabled"]:
        p.anotar("«Eliminar» está deshabilitado: no quedó nada cargado en Retenciones/Percepciones.", "aviso")
        return
    seguro.clic(pagina.locator(f"#{eliminar['id']}"), "Eliminar")
    _confirmar_eliminacion(pagina)
    pagina.wait_for_timeout(2000)
    navegador.guardar_captura(pagina, "earciba-consulta-eliminado")
    p.anotar("Se eliminó la carga de Retenciones/Percepciones que se hizo para consultar.", "ok")


def consultar(p: Proceso, periodo_id: str, cuits: list[dict], ensayo: bool) -> dict:
    """``cuits``: [{documento, razon_social}] de los 1 sin verificar."""
    anio, mes = periodo_id.split("-")
    total = len(PASOS)
    p.avance(PASOS[0], 1, total)
    with navegador.abrir() as pagina:
        p.avance(PASOS[1], 2, total)
        miba.ingresar(pagina, p)
        p.avance(PASOS[2], 3, total)
        miba.elegir_representado(pagina, p)
        p.seguir()
        p.avance(PASOS[3], 4, total)
        earciba.abrir(pagina, p)
        p.seguir()

        ddjj = [d for d in earciba.leer(pagina) if d["periodo"] == periodo_id]
        if ddjj:
            estado = "presentada" if all(d["presentada"] for d in ddjj) else "abierta"
            raise Frenado(f"Ya hay una DDJJ {estado} de {periodo_id} en e-ARCIBA: el bot no agrega otra. "
                          "Avisá cómo seguir (consultar dentro de esa o hacerlo a mano).")
        p.avance(PASOS[4], 5, total)
        agregar = _buscar(pagina, re.compile(r"agregar", re.I), habilitado=False)
        navegador.guardar_captura(pagina, "earciba-consulta-inicio")
        if ensayo:
            p.anotar(f"Ensayo: encontré «{agregar['texto']}». No se agregó ninguna DDJJ.", "ok")
            p.anotar(f"Con la consulta de verdad buscaría {len(cuits)} CUIT y al final eliminaría Retenciones/Percepciones.")
            return {"ensayo": True, "cuits": len(cuits)}

        seguro.clic(pagina.locator(f"#{agregar['id']}"), "Agregar")
        pagina.wait_for_timeout(1500)
        _campo(pagina, re.compile(r"a[ñn]o", re.I), anio)
        _campo(pagina, re.compile(r"\bmes\b", re.I), f"^0?{int(mes)}$|{MESES[int(mes) - 1]}")
        _campo(pagina, re.compile(r"tipo.*carga", re.I), "manual")
        navegador.guardar_captura(pagina, "earciba-consulta-agregar")
        _clic(pagina, re.compile(r"^\s*guardar\s*$", re.I), "Guardar")
        pagina.wait_for_timeout(2500)
        # Desde acá hay una carga manual en Retenciones/Percepciones: se elimina SIEMPRE al final.
        corregidos, sin_resolver = [], []
        try:
            p.avance(PASOS[5], 6, total)
            _clic(pagina, RP, "")
            _clic(pagina, re.compile(r"detalle\s+del\s+per[ií]odo", re.I), "")
            navegador.guardar_captura(pagina, "earciba-consulta-detalle")
            fallas_seguidas = 0
            for n, c in enumerate(cuits, start=1):
                p.seguir()
                documento = c["documento"]
                p.avance(f"{PASOS[6]}: {n} de {len(cuits)} · {documento}", 7, total)
                ing_brutos, nro = _buscar_cuit(pagina, documento)
                if n == 1:
                    navegador.guardar_captura(pagina, "earciba-consulta-primer-cuit")
                leido = interpretar(ing_brutos, nro)
                if leido is None:
                    fallas_seguidas += 1
                    sin_resolver.append({"documento": documento, "razon_social": c.get("razon_social", ""),
                                         "leido": ing_brutos or "", "motivo": "No se pudo leer «Ing. Brutos» o el Nro. de inscripción"})
                    p.anotar(f"{documento}: no se pudo leer lo que figura en AGIP ({ing_brutos or 'vacío'}). Queda sin resolver.", "aviso")
                    if fallas_seguidas >= 3 and not corregidos:
                        navegador.guardar_captura(pagina, "earciba-consulta-no-lee")
                        raise Frenado("El bot frenó: no pudo leer ningún CUIT en «Detalle del período». Revisá la captura.")
                else:
                    fallas_seguidas = 0
                    en, situacion, inscripcion = leido
                    try:
                        _guardar(documento, en, situacion, inscripcion, ing_brutos or "")
                        corregidos.append({"documento": documento, "razon_social": c.get("razon_social", ""), "en": en,
                                           "situacion": situacion, "inscripcion": inscripcion})
                        p.anotar(f"{documento}: en AGIP figura {en} → categoría {situacion}.", "ok")
                    except Exception as e:  # noqa: BLE001 - un CUIT que no se puede guardar no corta los demás
                        sin_resolver.append({"documento": documento, "razon_social": c.get("razon_social", ""),
                                             "leido": ing_brutos or "", "motivo": str(e)})
                        p.anotar(f"{documento}: {e}", "aviso")
                p.esperar(PAUSA)
        finally:
            try:
                _eliminar_rp(pagina, p)
            except Exception as e:  # noqa: BLE001 - se avisa fuerte, pero no tapa el error original
                navegador.guardar_captura(pagina, "earciba-consulta-no-elimino")
                p.anotar(f"IMPORTANTE: no se pudo eliminar Retenciones/Percepciones ({e}). Eliminala a mano en e-ARCIBA.", "error")
        p.anotar(f"Listo: {len(corregidos)} corregidos y {len(sin_resolver)} sin resolver. La DDJJ no se presentó.", "ok")
        return {"ensayo": False, "corregidos": corregidos, "sin_resolver": sin_resolver}
