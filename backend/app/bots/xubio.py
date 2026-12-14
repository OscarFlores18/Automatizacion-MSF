"""Xubio: baja el Libro Mayor del mes. SOLO LEE: no crea, no guarda ni modifica nada.

Recorrido pedido: Contabilidad → Libro Mayor → filtros (fechas del mes; cuentas Impuesto al
débito e Impuesto al crédito) → Aplicar → exportar a Excel.

El ingreso y el cambio de empresa siguen los del bot de «Control de Facturas». La pantalla del
Libro Mayor todavía no se vio: se supone que es como la de los libros de IVA (un iframe con
fechas, «Aplicar» y el botón de exportar). Si no coincide, el bot guarda una captura, frena y lo
dice; mientras tanto el Excel se puede cargar a mano.
"""

from __future__ import annotations

import re
import time
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from .. import ajustes, cuenta, debito_credito
from ..planilla import _normalizar
from ..procesos import Proceso
from ..servicio import ErrorDeUso
from . import navegador, seguro
from .seguro import Frenado

INGRESO = (
    "https://connect.visma.com/?returnUrl=%2Fconnect%2Fauthorize%2Fcallback%3Fredirect_uri%3Dhttps%253A%252F%252Fxubio.com%252FNXV"
    "%252FvismaConnect%252Fcallback%26response_type%3Dcode%2520id_token%26scope%3Dopenid%2520email%26response_mode%3Dform_post"
    "%26client_id%3Dxubio%26state%3Dxubio%26nonce%3D6890436f8d7e8befea5fd4302e574b5d"
)
PASOS = ["Abrir Chrome", "Entrar a Xubio", "Elegir la empresa", "Contabilidad → Libro Mayor", "Filtros del mes", "Exportar Excel"]
TITULO = "Libro Mayor de Xubio"
_EMPRESA = "#resaltarCompania"
_SOCIETARIO = re.compile(r"\b(s a s|s a|sas|sa|s r l|srl)\b")
_DESDE, _HASTA = "fechaDesdeControl", "fechaHastaControl"


def _nombre(texto: str) -> str:
    return " ".join(_SOCIETARIO.sub(" ", _normalizar(texto)).split())


def es_de_xubio(url: str) -> bool:
    partes = urlsplit(url)
    host = (partes.hostname or "").lower()
    return partes.scheme == "https" and (host == "xubio.com" or host.endswith(".xubio.com"))


def ingresar(pagina, p: Proceso) -> None:
    from playwright.sync_api import Error

    datos = cuenta.leer("xubio")
    if not datos:
        raise ErrorDeUso("Falta la credencial de Xubio: cargala en Credenciales.")
    usuario, clave = datos
    adentro, campo = pagina.locator(_EMPRESA), pagina.locator("#Username")
    continuar = pagina.locator("button:has-text('Continuar inicio')")
    try:
        pagina.goto(INGRESO, wait_until="domcontentloaded", timeout=60_000)
        adentro.or_(campo).or_(continuar).first.wait_for(timeout=60_000)
        if campo.is_visible():
            rechazar = pagina.locator("#onetrust-reject-all-handler")  # cookies: solo las necesarias
            if rechazar.count() and rechazar.is_visible():
                rechazar.click()
            campo.fill(usuario)
            pagina.locator(".form-login-button-email").click()
            pagina.locator("#Password").wait_for(state="visible")
            pagina.locator("#Password").fill(clave)
            pagina.locator(".form-login-button-password").click()
            adentro.or_(continuar).first.wait_for(timeout=60_000)
        if continuar.is_visible():
            continuar.click()
        adentro.first.wait_for(state="visible", timeout=60_000)
    except Error as e:
        if navegador.cerrado(e):
            raise ErrorDeUso("Se cerró la ventana de Chrome del bot antes de terminar.") from None
        # «from None»: el error original puede traer lo que se escribió, y la clave no va a ningún registro.
        raise ErrorDeUso("No se pudo entrar a Xubio. Revisá el usuario y la clave en Credenciales; si pide otra cosa "
                         "(un código o aceptar cookies), hacelo vos en la ventana de Chrome y volvé a probar.") from None
    p.anotar("Sesión iniciada en Xubio.", "ok")


def elegir_empresa(pagina, p: Proceso) -> str:
    """Xubio deja la lista de empresas en la página aunque el menú esté cerrado: se va por su enlace."""
    buscada = ajustes.leer()["empresa_debito_credito"]
    activa = pagina.locator(_EMPRESA).first

    def coincide() -> bool:
        return _nombre(activa.inner_text()) == _nombre(buscada)

    if not coincide():
        opciones = pagina.locator("#compania-lista li.licomp a").evaluate_all(
            "els => els.map(e => [(e.textContent || '').trim(), e.getAttribute('href') || ''])")
        iguales = [(t, h) for t, h in opciones if _nombre(t) == _nombre(buscada)]
        if len(iguales) != 1:
            hay = "no hay una empresa" if not iguales else "hay más de una empresa"
            raise ErrorDeUso(f"En Xubio {hay} que se llame «{buscada}». Se ven: {', '.join(t for t, _ in opciones[:15]) or 'ninguna'}.")
        destino = urljoin(pagina.url, iguales[0][1])
        if not es_de_xubio(destino):
            raise Frenado("El bot frenó: el enlace de la empresa no es de Xubio.")
        pagina.goto(destino, wait_until="domcontentloaded", timeout=60_000)
        activa.wait_for(state="visible", timeout=60_000)
        fin = time.monotonic() + 30
        while not coincide():
            if time.monotonic() > fin:
                raise Frenado(f"El bot frenó: Xubio no pasó a «{buscada}».")
            pagina.wait_for_timeout(300)
    nombre = " ".join(activa.inner_text().split())
    p.anotar(f"Empresa: {nombre}.", "ok")
    return nombre


def _no_coincide(pagina, p: Proceso, que: str) -> Frenado:
    carpeta = navegador.guardar_captura(pagina, "xubio-libro-mayor")
    for n, marco in enumerate(m for m in pagina.frames if m is not pagina.main_frame and es_de_xubio(m.url)):
        (Path(carpeta) / f"xubio-libro-mayor-marco{n}.html").write_text(marco.content(), encoding="utf-8")
    p.anotar(f"Captura guardada en {carpeta}.")
    return Frenado(f"El bot frenó en el Libro Mayor de Xubio: {que}. No se cambió nada. Quedó guardada una captura para ajustar el bot; "
                   "mientras tanto podés exportar el Excel a mano y cargarlo.")


def _abrir_mayor(pagina, p: Proceso):
    """Va al Libro Mayor por el enlace del menú. Devuelve el marco que tiene los filtros."""
    from playwright.sync_api import Error

    enlace = pagina.locator("a").filter(has_text=re.compile(r"^\s*Libro\s+Mayor\s*$", re.I)).first
    try:
        enlace.wait_for(state="attached", timeout=20_000)
    except Error as e:
        if navegador.cerrado(e):
            raise
        raise _no_coincide(pagina, p, "no encontré «Libro Mayor» en el menú Contabilidad") from e
    destino = urljoin(pagina.url, enlace.get_attribute("href") or "")
    if not es_de_xubio(destino) or destino.split("#")[0] == pagina.url.split("#")[0]:
        raise _no_coincide(pagina, p, "«Libro Mayor» no tiene un enlace para abrirlo")
    pagina.goto(destino, wait_until="domcontentloaded", timeout=60_000)
    fin = time.monotonic() + 60
    while time.monotonic() < fin:
        p.seguir()
        for marco in pagina.frames:
            try:
                if es_de_xubio(marco.url) and marco.locator(f"input[formcontrolname='{_DESDE}']:visible").count():
                    return marco
            except Error as e:  # el marco se está recargando
                if navegador.cerrado(e):
                    raise
        pagina.wait_for_timeout(500)
    raise _no_coincide(pagina, p, "no encontré los filtros de fecha")


def _poner_fecha(marco, campo: str, valor: str) -> None:
    marco.locator(f"input[formcontrolname='{campo}']").evaluate(
        "(n, v) => { n.value = v; n.dispatchEvent(new Event('input', {bubbles: true})); n.dispatchEvent(new Event('change', {bubbles: true})); }", valor)


def _marcar_cuentas(pagina, marco) -> set[str]:
    """Marca las dos cuentas en el filtro. Devuelve cuáles encontró (vacío = no hay un filtro así)."""
    listas = marco.locator("mat-select")
    for i in range(listas.count()):
        listas.nth(i).click(timeout=5000)
        pagina.wait_for_timeout(500)
        opciones = marco.locator("mat-option")
        suyas = {n: debito_credito.cuenta_de(t) for n, t in enumerate(opciones.all_inner_texts())}
        halladas = {c for c in suyas.values() if c}
        if halladas:
            for n, c in suyas.items():
                if c and opciones.nth(n).get_attribute("aria-selected") != "true":
                    opciones.nth(n).evaluate("n => n.click()")
        pagina.keyboard.press("Escape")
        pagina.wait_for_timeout(300)
        if halladas:
            return halladas
    return set()


def _exportar(pagina, p: Proceso, marco, desde: str, hasta: str) -> bytes:
    _poner_fecha(marco, _DESDE, desde)
    _poner_fecha(marco, _HASTA, hasta)
    if _marcar_cuentas(pagina, marco) == set(debito_credito.CUENTAS):
        p.anotar(f"Filtros: {desde} al {hasta}, Impuesto al débito e Impuesto al crédito.", "ok")
    else:
        p.anotar(f"Filtros: {desde} al {hasta}. No encontré las dos cuentas en el filtro: al leer el Excel se usan solo esas.", "aviso")
    seguro.clic(marco.locator("button:has-text('Aplicar')").first, "Aplicar")
    boton, vacio = marco.locator('[id="exportar aut_exportar"]'), marco.get_by_text("No hay registros para mostrar")
    fin = time.monotonic() + 180
    while not (boton.count() and boton.is_enabled()):
        p.seguir()
        if vacio.count() and vacio.first.is_visible():
            raise ErrorDeUso(f"Xubio dice que no hay registros del {desde} al {hasta}.")
        if time.monotonic() > fin:
            raise _no_coincide(pagina, p, "no apareció el botón para exportar")
        pagina.wait_for_timeout(500)
    p.avance(PASOS[5], 6, len(PASOS))
    with pagina.expect_download(timeout=120_000) as descarga:
        seguro.clic(boton)
    return Path(descarga.value.path()).read_bytes()


def bajar_mayor(p: Proceso, periodo: str) -> dict:
    from playwright.sync_api import Error

    fechas = debito_credito.resumen(periodo)
    total = len(PASOS)
    p.avance(PASOS[0], 1, total)
    with navegador.abrir() as pagina:
        p.avance(PASOS[1], 2, total)
        ingresar(pagina, p)
        p.seguir()
        p.avance(PASOS[2], 3, total)
        elegir_empresa(pagina, p)
        p.seguir()
        p.avance(PASOS[3], 4, total)
        marco = _abrir_mayor(pagina, p)
        p.avance(PASOS[4], 5, total)
        try:
            contenido = _exportar(pagina, p, marco, fechas["fecha_desde"], fechas["fecha_hasta"])
        except Error as e:
            if navegador.cerrado(e):
                raise
            raise _no_coincide(pagina, p, "la pantalla no es como se esperaba") from e
    nombre = f"libro mayor imp debito y credito {debito_credito.nombre_mes(periodo)}.xlsx"
    r = debito_credito.cargar(periodo, "mayor", nombre, contenido, origen="Bot de Xubio")
    p.anotar(f"Libro Mayor cargado: {len(r['movimientos'])} movimientos. En Xubio no se cambió nada.", "ok")
    return {"movimientos": len(r["movimientos"])}
