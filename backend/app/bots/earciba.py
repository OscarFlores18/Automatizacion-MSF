"""Leer las DDJJ de e-ARCIBA. SOLO LEE: no crea, no importa, no presenta, no borra.

Recorrido (visto en el sitio en diciembre de 2026):
1. Ingreso a miBA y elección de la empresa (miba.py).
2. En el menú principal, el servicio «e-Arciba» (onclick ir_servicio(44, cuit)).
3. lb.agip.gob.ar/eArciba/#declaraciones-juradas: una app ExtJS. La lista de DDJJ está en
   el store «Ddjjs» (cc/rest/ddjjs), con estado y totales de cada una.

El bot no hace clic en nada dentro de e-ARCIBA: lee el store y cierra. Los datos del
firmante y los CUIT no se guardan.
"""

from __future__ import annotations

import json
import re
from datetime import datetime

from ..db import DATOS
from ..procesos import Proceso
from ..servicio import ErrorDeUso
from . import miba, navegador, seguro

ARCHIVO = DATOS / "earciba.json"

_ESPERAR_STORE = """() => {
  const s = window.Ext && Ext.data && Ext.data.StoreManager && Ext.data.StoreManager.lookup('Ddjjs');
  return !!(s && !s.isLoading() && (s.getCount() > 0 || s.lastOptions));
}"""

_LEER = """() => Ext.data.StoreManager.lookup('Ddjjs').getRange().map(r => {
  const d = r.data, l = d.liqImpuesto || {}, op = l.totalOperaciones || {}, nc = l.totalNotasCredito || {};
  return {
    periodo: d.periodo, secuencia: d.secuencia, tipo: d.tipoDeclaracionDesc || null,
    estado: d.tipoEstadoDdjjDesc || null, presentada: d.tipoEstadoDdjjId === 3,
    creada: d.fechaCreacion || null, fecha_presentacion: d.tipoEstadoDdjjId === 3 ? d.fechaPresentacion : null,
    vencimiento: d.fechaVenc || null, importada: !!d.importado,
    operaciones: op.cantidad ?? null, importe_operaciones: op.importe ?? null,
    notas: nc.cantidad ?? null, importe_notas: nc.importe ?? null,
    a_pagar: l.importeQueDeposita ?? null,
  };
})"""


def abrir(pagina, p: Proceso) -> None:
    """Del menú principal a e-ARCIBA. Si no carga, prueba otra vez (solo lee)."""
    for intento in range(1, miba.INTENTOS):
        try:
            return _abrir(pagina, p)
        except NoCargo:
            if intento == miba.INTENTOS - 1:
                raise
            p.anotar(f"e-ARCIBA no terminó de cargar. Pruebo de nuevo ({intento + 1} de {miba.INTENTOS - 1}).", "aviso")
            p.esperar(miba.PAUSA_REINTENTO)
            if "/eArciba/" in pagina.url:  # ya entró: alcanza con recargar, sin volver al menú
                try:
                    return _esperar_lista(pagina, recargar=True)
                except NoCargo:
                    p.anotar("Sigue sin cargar. Vuelvo al menú para entrar de nuevo.", "aviso")
            miba.elegir_representado(pagina, p, recargar=True)


class NoCargo(ErrorDeUso):
    pass


def _abrir(pagina, p: Proceso) -> None:
    servicio = pagina.locator("a.learn-more").filter(
        has=pagina.locator("h5.titulo_servicio", has_text=re.compile(r"^\s*e-Arciba\s*$", re.I)))
    from playwright.sync_api import TimeoutError as Demora

    try:
        servicio.first.wait_for(state="visible", timeout=20_000)
    except Demora as e:
        raise ErrorDeUso("No aparece «e-Arciba» entre los servicios de la empresa elegida.") from e
    p.anotar("Abriendo e-ARCIBA.")
    seguro.clic(servicio.first, "e-Arciba")
    _esperar_lista(pagina)


def _esperar_lista(pagina, recargar: bool = False) -> None:
    from playwright.sync_api import Error

    try:
        if recargar:
            pagina.reload(wait_until="domcontentloaded", timeout=60_000)
        pagina.wait_for_url(re.compile(r"/eArciba/"), timeout=60_000)
        pagina.wait_for_function(_ESPERAR_STORE, timeout=60_000)
    except Error as e:
        if navegador.cerrado(e):  # cerraron la ventana
            raise
        raise NoCargo("e-ARCIBA no terminó de cargar la lista de declaraciones juradas. Probá de nuevo más tarde.") from e


def leer(pagina) -> list[dict]:
    return pagina.evaluate(_LEER)


def consultar(p: Proceso) -> dict:
    p.avance("Abrir Chrome", 1, 4)
    with navegador.abrir() as pagina:
        p.avance("Entrar con la cuenta miBA", 2, 4)
        miba.ingresar(pagina, p)
        empresa = miba.elegir_representado(pagina, p)
        p.seguir()
        p.avance("Abrir e-ARCIBA", 3, 4)
        abrir(pagina, p)
        p.seguir()
        p.avance("Leer las declaraciones juradas", 4, 4)
        ddjj = leer(pagina)
        navegador.guardar_captura(pagina, "earciba-declaraciones")  # evidencia de lo que se leyó
    datos = {"consultado": datetime.now().isoformat(timespec="seconds"), "empresa": empresa.split("[")[0].strip(), "ddjj": ddjj}
    ARCHIVO.write_text(json.dumps(datos, ensure_ascii=False, indent=1), encoding="utf-8")
    presentadas = sum(d["presentada"] for d in ddjj)
    p.anotar(f"{len(ddjj)} declaraciones juradas leídas ({presentadas} presentadas). No se tocó nada en e-ARCIBA.", "ok")
    return {"ddjj": len(ddjj)}


def guardadas() -> dict | None:
    try:
        return json.loads(ARCHIVO.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def del_periodo(periodo_id: str) -> tuple[dict | None, str | None]:
    """La última DDJJ del período (la rectificativa más alta) y cuándo se consultó."""
    datos = guardadas()
    if not datos:
        return None, None
    suyas = [d for d in datos["ddjj"] if d["periodo"] == periodo_id]
    return (max(suyas, key=lambda d: d["secuencia"] or 0) if suyas else None), datos["consultado"]
