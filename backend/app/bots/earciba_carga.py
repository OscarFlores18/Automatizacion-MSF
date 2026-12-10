"""Subir el TXT final a la DDJJ abierta de e-ARCIBA. NUNCA presenta, confirma ni envía la DDJJ.

Recorrido, como lo describió el estudio:
1. Ingreso a miBA y elección de Materiales San Fernando (miba.py), y e-ARCIBA (earciba.py).
2. Entrar a la DDJJ abierta del período.
3. Seleccionar «Retenciones/Percepciones» y apretar «Eliminar» (al lado de «Agregar»).
4. «Agregar Nueva»: año y mes del período, tipo de carga de datos «Importación», «Guardar».
5. En la misma pestaña, «Retenciones/Percepciones» → «Buscar» el TXT final → cargarlo.
6. Freno: lee el resultado de la importación y se detiene. Si hay errores, los muestra y no
   reintenta. Presentar la DDJJ lo hace siempre una persona.

Hay un ENSAYO que recorre lo mismo hasta encontrar los botones y no toca nada: sirve para la
primera vez (todavía no se vio en el sitio la pantalla de adentro de la DDJJ) y deja capturas.
Todos los clics pasan por seguro.clic: un botón de presentar/confirmar/enviar no se toca nunca.
"""

from __future__ import annotations

import re
from pathlib import Path

from ..procesos import Proceso
from ..servicio import ErrorDeUso
from . import earciba, miba, navegador, seguro
from .seguro import Frenado

MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre",
         "octubre", "noviembre", "diciembre"]
RP = re.compile(r"retenci[oó]n(es)?\s*/?\s*(y\s*)?percepci[oó]n(es)?", re.I)
ERROR_IMPORTACION = re.compile(r"error|rechaz|inv[aá]lid|no\s+se\s+pudo|incorrect", re.I)

# Componentes ExtJS visibles con texto: botones, pestañas y campos (para buscarlos por lo que dicen).
_COMPONENTES = """() => {
  const vis = c => c && c.rendered && !c.destroyed && (!c.isVisible || c.isVisible(true));
  return Ext.ComponentQuery.query('button, tab, field').filter(vis).map(c => ({
    id: c.id, xtype: c.xtype, disabled: !!c.disabled,
    texto: String(c.text || c.title || c.fieldLabel || c.tooltip || c.boxLabel || '').replace(/<[^>]*>/g, ' ').trim(),
  }));
}"""

_FILA_DDJJ = """(periodo) => {
  const grilla = Ext.ComponentQuery.query('grid').find(g => g.getStore && g.getStore().storeId === 'Ddjjs');
  if (!grilla) return null;
  const registros = grilla.getStore().getRange().filter(r => r.data.periodo === periodo && r.data.tipoEstadoDdjjId !== 3);
  if (!registros.length) return null;
  const r = registros.reduce((a, b) => ((b.data.secuencia || 0) > (a.data.secuencia || 0) ? b : a));
  const nodo = grilla.getView().getNode(r);
  if (!nodo) return null;
  nodo.scrollIntoView({block: 'center'});
  const caja = nodo.getBoundingClientRect();
  return {x: caja.left + Math.min(caja.width / 2, 200), y: caja.top + caja.height / 2, secuencia: r.data.secuencia};
}"""

_ELEGIR = """([id, texto]) => {
  const c = Ext.getCmp(id);
  if (c.getStore && c.displayField) {
    const re = new RegExp(texto, 'i');
    const rec = c.getStore().getRange().find(r => re.test(String(r.get(c.displayField))));
    if (!rec) return c.getStore().getRange().map(r => String(r.get(c.displayField)));
    c.select(rec); c.fireEvent('select', c, rec); return true;
  }
  c.setValue(texto); return true;
}"""

_MENSAJES = """() => Ext.ComponentQuery.query('window').filter(w => w.isVisible && w.isVisible(true))
  .map(w => (w.el && w.el.dom.innerText || '').trim()).filter(Boolean)"""


def _componentes(pagina) -> list[dict]:
    return pagina.evaluate(_COMPONENTES)


def _vistos(pagina) -> str:
    textos = sorted({c["texto"] for c in _componentes(pagina) if c["texto"]})
    return ", ".join(f"«{t[:30]}»" for t in textos[:25]) or "nada"


def _buscar(pagina, patron: re.Pattern, tipos: tuple[str, ...] = ("button", "tab"), habilitado: bool = True) -> dict:
    for c in _componentes(pagina):
        if any(c["xtype"].endswith(t) for t in tipos) and patron.search(c["texto"]) and not (habilitado and c["disabled"]):
            return c
    raise Frenado(f"El bot frenó: no encontré «{patron.pattern}» en la pantalla. Se ve: {_vistos(pagina)}.")


def _clic(pagina, patron: re.Pattern, permitido: str, tipos: tuple[str, ...] = ("button", "tab")) -> None:
    c = _buscar(pagina, patron, tipos)
    seguro.clic(pagina.locator(f"#{c['id']}"), permitido)
    pagina.wait_for_timeout(1500)


def _campo(pagina, etiqueta: re.Pattern, valor: str) -> None:
    c = _buscar(pagina, etiqueta, ("field", "combobox", "combo", "numberfield", "textfield"), habilitado=True)
    r = pagina.evaluate(_ELEGIR, [c["id"], valor])
    if r is not True:
        raise Frenado(f"El bot frenó: en «{c['texto']}» no está la opción «{valor}». Opciones: {', '.join(map(str, r or []))[:200]}.")


def _confirmar_eliminacion(pagina) -> None:
    """El cartel «¿Seguro que querés eliminar…?»: solo se acepta si habla de eliminar."""
    pagina.wait_for_timeout(1000)
    mensajes = pagina.evaluate(_MENSAJES)
    if not any(re.search(r"elimin|borr", m, re.I) for m in mensajes):
        return  # no pidió confirmación
    if any(seguro.prohibido(m) for m in mensajes if not re.search(r"elimin|borr", m, re.I)):
        raise Frenado("El bot frenó: apareció un cartel que no es el de eliminar.")
    _clic(pagina, re.compile(r"^\s*(s[ií]|yes|aceptar|ok|eliminar)\s*$", re.I), "")


def cargar(p: Proceso, periodo_id: str, txt: Path | None, ensayo: bool) -> dict:
    anio, mes = periodo_id.split("-")
    nombre_mes = MESES[int(mes) - 1]
    total = 7
    p.avance("Abrir Chrome", 1, total)
    with navegador.abrir() as pagina:
        p.avance("Entrar con la cuenta miBA", 2, total)
        miba.ingresar(pagina, p)
        miba.elegir_representado(pagina, p)
        p.seguir()
        p.avance("Abrir e-ARCIBA", 3, total)
        earciba.abrir(pagina, p)
        p.seguir()

        # La DDJJ del período: tiene que estar abierta (sin presentar).
        ddjj = [d for d in earciba.leer(pagina) if d["periodo"] == periodo_id]
        if any(d["presentada"] for d in ddjj) and not any(not d["presentada"] for d in ddjj):
            raise Frenado(f"La DDJJ de {periodo_id} ya está presentada: el bot no la toca. Una rectificativa la arma una persona.")
        p.avance("Entrar a la DDJJ abierta", 4, total)
        fila = pagina.evaluate(_FILA_DDJJ, periodo_id)
        if not fila:
            navegador.guardar_captura(pagina, "earciba-sin-ddjj-abierta")
            raise Frenado(f"No hay una DDJJ abierta de {periodo_id} en e-ARCIBA. Creala a mano o avisá al estudio.")
        pagina.mouse.dblclick(fila["x"], fila["y"])
        pagina.wait_for_timeout(3000)
        navegador.guardar_captura(pagina, "earciba-ddjj-abierta")
        p.seguir()

        p.avance("Retenciones/Percepciones: eliminar la carga anterior", 5, total)
        _clic(pagina, RP, "")
        eliminar = _buscar(pagina, re.compile(r"^\s*eliminar", re.I), habilitado=False)
        agregar = _buscar(pagina, re.compile(r"^\s*agregar", re.I), habilitado=False)
        navegador.guardar_captura(pagina, "earciba-retenciones-percepciones")
        if ensayo:
            p.anotar(f"Ensayo: encontré la DDJJ abierta (secuencia {fila['secuencia']}), «{eliminar['texto']}» y "
                     f"«{agregar['texto']}». No se tocó nada.", "ok")
            return {"ensayo": True, "eliminar": eliminar["texto"], "agregar": agregar["texto"]}
        if eliminar["disabled"]:
            p.anotar("No hay una carga anterior para eliminar.")
        else:
            seguro.clic(pagina.locator(f"#{eliminar['id']}"), "Eliminar")
            _confirmar_eliminacion(pagina)
            pagina.wait_for_timeout(2000)
            navegador.guardar_captura(pagina, "earciba-eliminado")
        p.seguir()

        p.avance("Agregar nueva: importación", 6, total)
        _clic(pagina, re.compile(r"^\s*agregar", re.I), "Agregar")
        _campo(pagina, re.compile(r"a[ñn]o", re.I), anio)
        _campo(pagina, re.compile(r"\bmes\b", re.I), f"^0?{int(mes)}$|{nombre_mes}")
        _campo(pagina, re.compile(r"tipo.*carga", re.I), "importaci")
        navegador.guardar_captura(pagina, "earciba-agregar-nueva")
        _clic(pagina, re.compile(r"^\s*guardar\s*$", re.I), "Guardar")
        pagina.wait_for_timeout(2000)
        p.seguir()

        p.avance("Cargar el TXT final", 7, total)
        _clic(pagina, RP, "")
        archivo = _buscar(pagina, re.compile(r".*"), ("filefield", "filebutton", "fileuploadfield"), habilitado=False)
        pagina.locator(f"#{archivo['id']} input[type=file]").set_input_files(str(txt))
        _clic(pagina, re.compile(r"^\s*(cargar|importar|subir|procesar)", re.I), "")
        pagina.wait_for_timeout(5000)
        mensajes = pagina.evaluate(_MENSAJES)
        navegador.guardar_captura(pagina, "earciba-importado")
        texto = " | ".join(" ".join(m.split()) for m in mensajes)[:500]
        if ERROR_IMPORTACION.search(texto):
            raise ErrorDeUso(f"e-ARCIBA rechazó la importación: {texto}. No se reintenta: revisalo y volvé a intentar a mano.")
        p.anotar(f"TXT final cargado en e-ARCIBA. {texto or 'Sin mensajes en pantalla: revisá la captura.'} "
                 "La DDJJ NO se presentó: eso lo hace una persona.", "ok")
        return {"ensayo": False, "mensaje": texto}
