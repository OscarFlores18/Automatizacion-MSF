"""Buscar en AGIP, CUIT por CUIT, qué es cada contribuyente que figura como 1 (local), y corregirlo.

Los nombres de botones, ventanas y campos salen del código público de la pantalla
(https://lb.agip.gob.ar/eArciba/app.js, diciembre de 2026), no de suposiciones:
1. Ingresar → seleccionar Materiales San Fernando → e-ARCIBA (miba.py, earciba.py).
2. «Nueva DDJJ» (en la lista «Declaraciones Juradas») → ventana «Agregar DDJJ»: año, mes, tipo de
   carga «Manual» (el Nro. de agente lo pone e-ARCIBA) → «Guardar» (el disquete).
   Si el período ya tiene una DDJJ presentada, e-ARCIBA crea una rectificativa: se hace solo si la
   persona lo confirmó. Si hay una SIN presentar, e-ARCIBA no deja agregar otra: el bot frena.
3. En el árbol, la DDJJ NUEVA → «Retenciones/percepciones» → «Cargar retención/percepción».
4. Por cada CUIT: ponerlo en «CUIT/CUIL» y leer «Ing. brutos» y «Nro. inscrip. IB».
   IB = queda 1 con su número (11 cifras, ceros adelante); CM o RS = 2 con el CUIT;
   No inscripto = 4 con once ceros. Si no se puede leer, queda sin resolver: no se inventa.
   Nunca se toca el disquete de esa ventana: solo se lee.
5. MUY IMPORTANTE, siempre al final (aunque algo falle en el medio): «Eliminar» del árbol.
   OJO: ese botón borra la DDJJ ENTERA de lo que esté seleccionado, no solo la carga. Por eso se
   identifica por su ddjjId y se elimina únicamente si ese id no existía antes de «Guardar», está
   abierta, no tiene ✓ y el cartel la nombra. Ante cualquier duda se contesta «No» y se avisa.

Nunca presenta, confirma ni envía la DDJJ: los clics de botones pasan por seguro.clic.
"""

from __future__ import annotations

import re
import time
from datetime import datetime

from .. import arciba
from ..procesos import Proceso
from . import earciba, miba, navegador, seguro
from .earciba_carga import MESES
from .seguro import Frenado

PASOS = [
    "Abrir Chrome", "Ingresar e iniciar sesión", "Seleccionar Materiales San Fernando", "Entrar a e-ARCIBA",
    "Nueva DDJJ (año, mes, carga manual)", "DDJJ nueva → Retenciones/percepciones → Cargar retención/percepción",
    "Buscar cada CUIT de los 1", "Eliminar la DDJJ que se agregó para consultar",
]
PAUSA = 1.0  # segundos entre CUIT, para no saturar el sitio
# El texto con que frena si ya hay una DDJJ y no se confirmó: la pantalla lo reconoce y pregunta.
YA_HAY_DDJJ = "Ya hay una DDJJ"
ABIERTA, PRESENTADA = 1, 3  # tipoEstadoDdjjId de e-ARCIBA (0 generando, 2 pendiente, 4 rechazada)

_COMUN = r"""
  const visible = c => !!c && c.rendered && !c.isDestroyed && c.isVisible(true);
  const uno = s => Ext.ComponentQuery.query(s).find(visible) || null;
  const ddjjs = () => eArciba.app.getDdjjsStore();
  const arbol = () => Ext.getCmp('treeDdjjPanel');
  const hojaRP = id => {
    const n = arbol().getRootNode().findChild('id', id, true);
    return n && n.findChildBy(x => x.isLeaf() && x.get('ddjjId') === id && /^retenciones\/percepciones$/i.test(String(x.get('text')).trim()), null, true);
  };
  const ventanaRP = id => Ext.ComponentQuery.query('winOperacionDetalle').find(w => visible(w) && w.ddjj && w.ddjj.get('ddjjId') === id);
"""


def _js(cuerpo: str) -> str:
    return "(a) => {" + _COMUN + cuerpo + "}"


# Las DDJJ del período: [{id, nombre, estado}]. El id lo pone el servidor al crearla.
_DDJJ = _js("""
  return ddjjs().getRange().filter(r => Number(r.get('anio')) === a.anio && Number(r.get('mes')) === a.mes)
    .map(r => ({id: r.phantom ? null : r.get('ddjjId'), nombre: String(r.get('secuenciaDesc')), estado: r.get('tipoEstadoDdjjId'),
                estado_texto: String(r.get('tipoEstadoDdjjDesc') || '')}));
""")
_BOTON = _js("""
  const b = uno(a.selector);
  return b && {id: b.id, texto: String(b.text || b.tooltip || '').trim(), disabled: !!b.disabled};
""")
_HAY_ELIMINAR = _js("return !!arbol() && !!Ext.ComponentQuery.query('#treeDdjjPanel #btnDdjjEliminaTree')[0];")
# Completa «Agregar DDJJ». Devuelve lo que quedó cargado, para controlarlo antes de guardar.
_COMPLETAR = _js("""
  const w = uno('#winNuevaDdjj');
  if (!w) return null;
  w.down('#fldAnio').setValue(a.anio);
  w.down('#fldMes').setValue(a.mes);
  w.down('#fldTipoCargaDatos').setValue(false);
  return {anio: w.down('#fldAnio').getValue(), mes: w.down('#fldMes').getValue(), importacion: w.down('#fldTipoCargaDatos').getValue(),
          agente: w.down('#fldAgente').getRawValue(), valido: w.down('#frmNuevaDdjj').getForm().isValid()};
""")
# El cartel de e-ARCIBA que esté abierto: texto y botones.
_CARTEL = _js(r"""
  if (!visible(Ext.Msg)) return null;
  return {texto: (Ext.Msg.el.dom.innerText || '').replace(/\s+/g, ' ').trim(),
          botones: Ext.Msg.query('button').filter(visible).map(b => ({id: b.id, texto: String(b.text || '').replace(/<[^>]*>/g, '').trim()}))};
""")
# Abre el árbol (arranca plegado) y cierra «Agregar DDJJ» si quedó abierta, porque lo tapa.
_ABRIR_ARBOL = _js("const w = uno('#winNuevaDdjj'); if (w) w.close(); if (arbol().getCollapsed()) arbol().expand(); return true;")
_FILA_RP = _js("""
  const n = hojaRP(a.id);
  if (!n || arbol().getCollapsed()) return null;
  for (let p = n.parentNode; p; p = p.parentNode) if (!p.isExpanded()) p.expand();
  const fila = arbol().getView().getNode(n);
  if (!fila) return null;
  fila.scrollIntoView({block: 'center'});
  const c = fila.getBoundingClientRect();
  return c.height ? {x: c.left + Math.min(c.width / 2, 200), y: c.top + c.height / 2} : null;
""")
# Abre «Cargar retención/percepción» (al abrirse, «Detalle del periodo» se cierra solo).
_ABRIR_CARGA = _js("""
  const w = ventanaRP(a.id);
  if (!w) return false;
  const f = w.down('#frmOperaciones');
  if (f.getCollapsed()) { f.expand(); return false; }
  return visible(f.down('#fldCuit')) && !w.down('toolbarabm').getAgregaButton().isDisabled();
""")
# Vacía el CUIT (e-ARCIBA borra lo leído del anterior) y pone el nuevo: eso dispara la búsqueda.
_PONER_CUIT = _js("""
  const w = ventanaRP(a.id), c = w && w.down('#fldCuit');
  if (!c) return null;
  c.setValue(null); c.isValid(); c.validate();
  c.setValue(a.cuit);
  return c.isValid();
""")
# Lo que muestra la pantalla, solo cuando la respuesta es la de ESE CUIT (y no la de otro que tardó).
_LEER_CUIT = _js("""
  const w = ventanaRP(a.id);
  if (!w) return {fin: true};
  const v = s => String(w.down(s).getValue() || '').trim();
  if (!v('#fldCuit')) return {fin: true};
  const r = eArciba.app.getStore('Cliente').getById(w.down('#fldCuit').getValue());
  if (v('#fldCuit') !== a.cuit || !r || v('#fldRazon') !== String(r.get('razonSocial') || '').trim()) return {fin: false};
  return {fin: true, ing_brutos: v('#fldInscripcion'), nro: v('#fldIsib')};
""")
# Deja seleccionada en el árbol la Retenciones/percepciones de ESA DDJJ y dice qué se borraría.
_SELECCIONAR = _js("""
  const n = hojaRP(a.id), r = ddjjs().getById(a.id);
  if (!n || !r) return null;
  arbol().getSelectionModel().select(n);
  const s = arbol().getSelectionModel().getSelection();
  return {id: s.length === 1 ? s[0].get('ddjjId') : null, estado: r.get('tipoEstadoDdjjId'), nombre: String(r.get('secuenciaDesc')),
          anio: Number(r.get('anio')), mes: Number(r.get('mes')), con_tilde: /docok/i.test(String(n.get('icon') || ''))};
""")
_SIN_BORRADOS_PENDIENTES = _js("return !ddjjs().getRemovedRecords().length && !ddjjs().getById(a.id);")
# Vuelve a pedir la lista al servidor: ahí se ve si de verdad se eliminó.
_RECARGAR = """(a) => Promise.race([
  new Promise(r => eArciba.app.getDdjjsStore().load({callback: (_r, _o, ok) => r(!!ok)})),
  new Promise(r => setTimeout(() => r(false), 60000))])"""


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


def nueva_ddjj(antes: list[dict], despues: list[dict]) -> dict | None:
    """La DDJJ que creó el bot: exactamente una con un id que no estaba, y abierta."""
    ids = {d["id"] for d in antes}
    nuevas = [d for d in despues if d["id"] and d["id"] not in ids]
    return nuevas[0] if len(nuevas) == 1 and nuevas[0]["estado"] == ABIERTA else None


def _guardar(documento: str, en: str, situacion: str, inscripcion: str | None, leido: str) -> None:
    from ..db import Sesion
    from ..depuracion import FUENTE_BOT
    from ..servicio import verificar_contribuyente

    with Sesion() as s:
        verificar_contribuyente(s, documento, situacion, inscripcion or (documento if situacion == arciba.CONVENIO else None),
                                f"{FUENTE_BOT} · {en}", f"En AGIP figura «{leido}»", datetime.now())


def _esperar(pagina, script: str, arg: dict, listo=bool, segundos: float = 20):
    """Repite la consulta hasta que esté lista. Devuelve lo último que leyó (esté listo o no)."""
    fin = time.monotonic() + segundos
    while True:
        valor = pagina.evaluate(script, arg)
        if listo(valor) or time.monotonic() > fin:
            return valor
        pagina.wait_for_timeout(300)


def _boton(pagina, selector: str, espera: str, segundos: float = 10) -> dict:
    """Un botón por su nombre interno, controlando además que diga lo que tiene que decir."""
    b = _esperar(pagina, _BOTON, {"selector": selector}, lambda b: b and not b["disabled"], segundos)
    if not b or b["disabled"]:
        raise Frenado(f"El bot frenó: no encontré el botón «{espera}» en e-ARCIBA (o está deshabilitado).")
    if b["texto"].lower() != espera.lower() or seguro.prohibido(b["texto"]):
        raise Frenado(f"El bot frenó: esperaba el botón «{espera}» y dice «{b['texto'][:60]}».")
    return b


def _apretar(pagina, b: dict) -> None:
    seguro.clic(pagina.locator(f"#{b['id']}"))


def _contestar(pagina, cartel: dict, respuesta: str) -> bool:
    b = next((b for b in cartel["botones"] if b["texto"].lower().replace("í", "i") == respuesta), None)
    if b:
        _apretar(pagina, b)
        pagina.wait_for_timeout(800)
    return bool(b)


def _cerrar_avisos(pagina) -> None:
    """Antes de eliminar: un aviso abierto tapa la pantalla. Los de «Aceptar» se cierran; a una pregunta, «No»."""
    for _ in range(3):
        cartel = pagina.evaluate(_CARTEL, {})
        if not cartel:
            return
        _contestar(pagina, cartel, "aceptar" if len(cartel["botones"]) == 1 else "no")


def _boton_nueva(pagina) -> dict:
    """«Nueva DDJJ» está en la ventana de la lista; si está cerrada, se abre con «DECLARACION JURADA»."""
    selector = "winDdjjLista #btnAgrega"
    if not pagina.evaluate(_BOTON, {"selector": selector}):
        _apretar(pagina, _boton(pagina, "#btnVerDdjjs", "DECLARACION JURADA"))
        pagina.wait_for_timeout(1000)
    return _boton(pagina, selector, "Nueva DDJJ")


def _agregar(pagina, periodo: dict) -> None:
    """«Nueva DDJJ» → completar «Agregar DDJJ» → «Guardar»."""
    _apretar(pagina, _boton_nueva(pagina))
    datos = _esperar(pagina, _COMPLETAR, periodo, lambda d: d and d["valido"], 15)
    navegador.guardar_captura(pagina, "earciba-consulta-agregar")
    if not datos:
        raise Frenado("El bot frenó: no se abrió la ventana «Agregar DDJJ».")
    if (datos["anio"], datos["mes"], datos["importacion"]) != (periodo["anio"], periodo["mes"], False) or not datos["valido"]:
        raise Frenado(f"El bot frenó: «Agregar DDJJ» no quedó bien completa (año {datos['anio']}, mes {datos['mes']}, "
                      f"agente {datos['agente'] or 'vacío'}). No se guardó nada.")
    _apretar(pagina, _boton(pagina, "#winNuevaDdjj #btnGraba", "Guardar"))


def _esperar_nueva(pagina, periodo: dict, antes: list[dict]) -> dict:
    fin = time.monotonic() + 60
    while time.monotonic() < fin:
        nueva = nueva_ddjj(antes, pagina.evaluate(_DDJJ, periodo))
        if nueva:
            return nueva
        cartel = pagina.evaluate(_CARTEL, {})
        if cartel:
            raise Frenado(f"El bot frenó: al guardar la DDJJ, e-ARCIBA dice «{cartel['texto'][:200]}».")
        pagina.wait_for_timeout(500)
    raise Frenado("El bot frenó: e-ARCIBA no terminó de crear la DDJJ nueva.")


def _abrir_carga(pagina, ddjj: dict) -> None:
    """Árbol → Retenciones/percepciones de la DDJJ nueva → «Cargar retención/percepción»."""
    _esperar(pagina, _ABRIR_ARBOL, {})
    pagina.wait_for_timeout(1000)  # el panel se abre con animación
    _esperar(pagina, _FILA_RP, {"id": ddjj["id"]})
    pagina.wait_for_timeout(500)
    fila = pagina.evaluate(_FILA_RP, {"id": ddjj["id"]})
    if not fila:
        raise Frenado(f"El bot frenó: no encontré «Retenciones/percepciones» de «{ddjj['nombre']}» en el árbol.")
    pagina.mouse.click(fila["x"], fila["y"])
    if not _esperar(pagina, _ABRIR_CARGA, {"id": ddjj["id"]}):
        raise Frenado(f"El bot frenó: no se abrió «Cargar retención/percepción» de «{ddjj['nombre']}».")
    pagina.wait_for_timeout(1000)


def _buscar_cuit(pagina, ddjj: dict, documento: str) -> tuple[str | None, str | None]:
    if not pagina.evaluate(_PONER_CUIT, {"id": ddjj["id"], "cuit": documento}):
        return None, None  # e-ARCIBA no lo toma como un CUIT válido
    leido = _esperar(pagina, _LEER_CUIT, {"id": ddjj["id"], "cuit": documento}, lambda r: r["fin"], 40)
    _cerrar_avisos(pagina)
    return leido.get("ing_brutos"), leido.get("nro")


def _eliminar(pagina, p: Proceso, periodo: dict, antes: list[dict], ddjj: dict) -> None:
    """Elimina la DDJJ que agregó el bot, y ninguna otra. «Eliminar» borra la DDJJ entera."""
    p.avance(PASOS[7], 8, 8)
    if ddjj["id"] in {d["id"] for d in antes}:
        raise Frenado("esa DDJJ ya existía antes: no se elimina")
    _cerrar_avisos(pagina)
    _esperar(pagina, _ABRIR_ARBOL, {})
    pagina.wait_for_timeout(1000)
    eliminar = _boton(pagina, "#treeDdjjPanel #btnDdjjEliminaTree", "Eliminar")
    que = pagina.evaluate(_SELECCIONAR, {"id": ddjj["id"]})
    if not que or que["id"] != ddjj["id"] or (que["anio"], que["mes"]) != (periodo["anio"], periodo["mes"]):
        raise Frenado("en el árbol no quedó seleccionada la DDJJ nueva")
    if que["estado"] != ABIERTA or que["con_tilde"]:
        raise Frenado(f"«{que['nombre']}» está presentada o tiene ✓")
    _apretar(pagina, eliminar)
    cartel = _esperar(pagina, _CARTEL, {}, segundos=10)
    esperado = f"eliminar la DDJJ {periodo['anio']}-{MESES[periodo['mes'] - 1]} {que['nombre']}?"
    if not cartel or esperado.lower() not in cartel["texto"].lower():
        if cartel:
            _contestar(pagina, cartel, "no")
        raise Frenado(f"el cartel no nombra a «{que['nombre']}»: {cartel['texto'][:150] if cartel else 'no apareció'}")
    if not _contestar(pagina, cartel, "si"):
        raise Frenado("no encontré el «Si» del cartel")
    _esperar(pagina, _SIN_BORRADOS_PENDIENTES, {"id": ddjj["id"]}, segundos=30)
    # Se le vuelve a preguntar al servidor: tienen que quedar las mismas DDJJ que había.
    recargo = pagina.evaluate(_RECARGAR, {})
    quedan = pagina.evaluate(_DDJJ, periodo)
    navegador.guardar_captura(pagina, "earciba-consulta-eliminado")
    if not recargo or {d["id"] for d in quedan} != {d["id"] for d in antes}:
        raise Frenado(f"no se pudo comprobar que se eliminó (se ve: {_nombres(quedan)})")
    p.anotar(f"Se eliminó «{que['nombre']}», la DDJJ que se agregó para consultar. Comprobado en e-ARCIBA: "
             f"en el período queda {_nombres(quedan)}, igual que antes.", "ok")


def _nombres(ddjj: list[dict]) -> str:
    return ", ".join(d["nombre"] for d in ddjj) or "ninguna DDJJ"


def consultar(p: Proceso, periodo_id: str, cuits: list[dict], aunque_haya_ddjj: bool = False) -> dict:
    """``cuits``: [{documento, razon_social}] de los 1 sin verificar.

    ``aunque_haya_ddjj``: la persona confirmó que, si el período ya tiene una DDJJ presentada, se
    agregue otra (e-ARCIBA la crea como rectificativa) para consultar."""
    periodo = dict(zip(("anio", "mes"), map(int, periodo_id.split("-"))))
    nombre_mes = f"{MESES[periodo['mes'] - 1]} {periodo['anio']}"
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

        # Con AGIP inestable la lista puede llegar vacía por un error y parecer que no hay DDJJ:
        # antes de decidir nada se pide de nuevo y tiene que contestar bien.
        if not any(pagina.evaluate(_RECARGAR, {}) for _ in range(3)):
            raise Frenado("e-ARCIBA no contesta la lista de declaraciones juradas. No se agregó nada: probá de nuevo en unos minutos.")
        antes = pagina.evaluate(_DDJJ, periodo)
        sin_presentar = [d for d in antes if d["estado"] != PRESENTADA]
        if sin_presentar:
            raise Frenado(f"En e-ARCIBA hay una DDJJ de {nombre_mes} sin presentar ({_nombres(sin_presentar)}) y el sitio no deja "
                          "agregar otra. El bot no la toca: fijate si es tuya o si quedó de una consulta anterior, y en ese caso eliminala a mano.")
        if antes:
            ya = f"{YA_HAY_DDJJ} presentada de {periodo_id} en e-ARCIBA ({_nombres(antes)})."
            if not aunque_haya_ddjj:
                raise Frenado(f"{ya} Para consultar, el bot agrega otra dentro del mismo período (queda como rectificativa) "
                              "y al final elimina solo esa. Confirmalo con «Consultar igual».")
            p.anotar(ya, "aviso")
        p.avance(PASOS[4], 5, total)
        _boton_nueva(pagina)
        # Sin «Eliminar» no se podría limpiar después: se controla antes de agregar nada.
        if not pagina.evaluate(_HAY_ELIMINAR, {}):
            raise Frenado("El bot frenó: no encontré «Eliminar» en el árbol de e-ARCIBA. No se agregó nada.")
        navegador.guardar_captura(pagina, "earciba-consulta-inicio")

        # Desde acá puede haber una DDJJ nueva: se elimina SIEMPRE al final.
        nueva, corregidos, sin_resolver, quedo = None, [], [], False
        try:
            _agregar(pagina, periodo)
            nueva = _esperar_nueva(pagina, periodo, antes)
            p.anotar(f"Se agregó «{nueva['nombre']}» en {nombre_mes} para consultar.", "ok")

            p.avance(PASOS[5], 6, total)
            _abrir_carga(pagina, nueva)
            navegador.guardar_captura(pagina, "earciba-consulta-detalle")
            fallas_seguidas = 0
            # Se ve en pantalla mientras busca: por cuál va y qué fue encontrando.
            p.resultado = {"busqueda": {"hechos": 0, "total": len(cuits), "documento": "", "razon_social": ""},
                           "corregidos": corregidos, "sin_resolver": sin_resolver}
            for n, c in enumerate(cuits, start=1):
                p.seguir()
                documento = c["documento"]
                p.resultado["busqueda"].update(documento=documento, razon_social=c.get("razon_social", ""))
                p.avance(f"{PASOS[6]}: {n} de {len(cuits)} · {documento}", 7, total)
                ing_brutos, nro = _buscar_cuit(pagina, nueva, documento)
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
                        raise Frenado("El bot frenó: no pudo leer ningún CUIT en «Cargar retención/percepción». Revisá la captura.")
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
                p.resultado["busqueda"]["hechos"] = n
                p.esperar(PAUSA)
        finally:
            try:
                if not nueva:  # pudo crearse igual aunque se haya cortado la respuesta: se le pregunta al servidor
                    if not pagina.evaluate(_RECARGAR, {}):
                        raise Frenado("e-ARCIBA no contesta y no se sabe si llegó a crearse")
                    nueva = nueva_ddjj(antes, pagina.evaluate(_DDJJ, periodo))
                if nueva:
                    _eliminar(pagina, p, periodo, antes, nueva)
                else:
                    quedan = pagina.evaluate(_DDJJ, periodo)
                    if {d["id"] for d in quedan} != {d["id"] for d in antes}:
                        raise Frenado(f"no se sabe cuál es la nueva (se ve: {_nombres(quedan)})")
                    p.anotar("No se llegó a agregar ninguna DDJJ: no hay nada que eliminar.")
            except Exception as e:  # noqa: BLE001 - se avisa fuerte, pero no tapa el error original
                quedo = True
                nombre = f"«{nueva['nombre']}»" if nueva else "la DDJJ nueva"
                p.anotar(f"IMPORTANTE: no se pudo eliminar {nombre} de {nombre_mes} ({e}). Entrá a e-ARCIBA y, si está, "
                         "eliminala a mano. No elimines la que está presentada (✓).", "error")
                try:
                    navegador.guardar_captura(pagina, "earciba-consulta-no-elimino")
                except Exception:  # noqa: BLE001 - puede que el navegador ya esté cerrado
                    pass
        p.anotar(f"Listo: {len(corregidos)} corregidos y {len(sin_resolver)} sin resolver. La DDJJ no se presentó.", "ok")
        return {"estado": "con_pendientes" if quedo else "terminado", "ddjj": nueva["nombre"],
                "busqueda": p.resultado["busqueda"], "corregidos": corregidos, "sin_resolver": sin_resolver}
