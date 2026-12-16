"""Xubio: baja el Libro Mayor del mes y controla que el asiento haya dejado las cuentas en cero.
SOLO LEE: no crea, no guarda ni modifica nada.

Recorrido: Contabilidad → Libro Mayor → «Elige los filtros» (fechas del mes; cuentas Impuesto al
débito e Impuesto al crédito) → Aceptar → Acciones → Exportar → Exportar a Excel.

El ingreso y el cambio de empresa siguen los del bot de «Control de Facturas». Los nombres de la
pantalla del Libro Mayor salen de la captura del 15/12/2026 y del código público de Xubio
(https://xubio.com/NXV/general/: fafwebreport.js, fafWidgetSelector.js, fafCommonWidgets.js,
libroMayorNXVLinkEstadoResultados.js). Si algo no coincide, guarda una captura, frena y lo dice.
"""

from __future__ import annotations

import re
import time
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from .. import ajustes, cuenta, debito_credito
from ..mayor import MayorInvalido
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
PASOS_CONTROL = [*PASOS[:5], "Leer los saldos", "Mirá el resultado en la ventana de Chrome"]
TITULO = "Libro Mayor de Xubio"
TITULO_CONTROL = "Control del asiento"
ESPERA_FINAL_S = 60 * 60
_EMPRESA = "#resaltarCompania"
_SOCIETARIO = re.compile(r"\b(s a s|s a|sas|sa|s r l|srl)\b")
_FILTROS = "#FAFWebReportFilterPopupDiv"  # la ventana «Elige los filtros»
_DESDE, _HASTA, _CUENTA = (f"{_FILTROS} .widget[name='wdg_p_{n}']" for n in ("FechaDesde", "FechaHasta", "CuentaReportCode"))
_LISTA = ".fafselector"  # la lista de cuentas que abre el «+»


def _nombre(texto: str) -> str:
    return " ".join(_SOCIETARIO.sub(" ", _normalizar(texto)).split())


def es_de_xubio(url: str) -> bool:
    partes = urlsplit(url)
    host = (partes.hostname or "").lower()
    return partes.scheme == "https" and (host == "xubio.com" or host.endswith(".xubio.com"))


def _sin_cartel_de_cookies(pagina) -> None:
    """El cartel de cookies sale cuando quiere y tapa los botones de abajo: apenas estorba, se
    rechazan. Se aprieta desde la página y no con el mouse, que cerraría la lista de cuentas abierta."""
    pagina.add_locator_handler(pagina.locator("#onetrust-reject-all-handler"), lambda boton: boton.evaluate("b => b.click()"))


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
    p.anotar("Se guardó una captura de la pantalla de Xubio.")
    return Frenado(f"El bot frenó en el Libro Mayor de Xubio: {que}. No se cambió nada. Quedó guardada una captura: "
                   "con eso se ajusta el bot.")


def _abrir_mayor(pagina, p: Proceso) -> None:
    """Va al Libro Mayor por el enlace del menú y espera la ventana «Elige los filtros»."""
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
    dia = pagina.locator(f"{_DESDE} input[name='day']")
    try:
        dia.or_(pagina.locator("#FAFWebReportFiltersLink")).first.wait_for(timeout=60_000)
        pagina.wait_for_timeout(1500)  # la ventana de filtros se abre sola al rato
        if not dia.is_visible():
            seguro.clic(pagina.locator("#FAFWebReportFiltersLink"), "Filtros")
        dia.wait_for(timeout=20_000)
    except Error as e:
        if navegador.cerrado(e):
            raise
        raise _no_coincide(pagina, p, "no se abrió la ventana «Elige los filtros»") from e


def _poner_fecha(pagina, p: Proceso, donde: str, fecha: str) -> None:
    """La fecha va en tres casilleros. Se controla que haya quedado la que se puso."""
    partes = dict(zip(("day", "month", "year"), fecha.split("/")))
    for nombre, valor in partes.items():
        pagina.locator(f"{donde} input[name='{nombre}']").fill(valor)
    pagina.locator(f"{donde} input[name='year']").blur()
    quedo = {n: pagina.locator(f"{donde} input[name='{n}']").input_value() for n in partes}
    if quedo != partes or pagina.locator(f"{donde} .invalidDate").count():
        raise _no_coincide(pagina, p, f"la fecha {fecha} no quedó bien puesta")


def elegir_cuentas(filas: list[list[str]]) -> dict[str, int]:
    """De la lista de cuentas (las celdas de cada fila), cuál es cada una. Si hay más de una
    candidata y ninguna se llama exactamente así, no se decide: queda afuera."""
    elegidas = {}
    for clave, nombre in debito_credito.CUENTAS.items():
        iguales = [n for n, celdas in enumerate(filas) if any(_normalizar(c) == _normalizar(nombre) for c in celdas)]
        parecidas = [n for n, celdas in enumerate(filas) if debito_credito.cuenta_de(" ".join(celdas)) == clave]
        candidatas = iguales or parecidas
        if len(candidatas) == 1:
            elegidas[clave] = candidatas[0]
    return elegidas


def _marcar_cuentas(pagina, p: Proceso) -> None:
    """«+» de Cuenta → marcar las dos → Aceptar."""
    boton = pagina.locator(f"{_CUENTA} a.action").first
    boton.dispatch_event("mousedown")  # Xubio abre la lista al apretar, no al soltar
    filas = pagina.locator(f"{_LISTA} tr[recordid]")
    filas.first.wait_for(timeout=60_000)
    textos = filas.evaluate_all("fs => fs.map(f => [...f.cells].map(c => (c.textContent || '').trim()).filter(Boolean))")
    elegidas = elegir_cuentas(textos)
    if faltan := [n for c, n in debito_credito.CUENTAS.items() if c not in elegidas]:
        parecidas = [" ".join(t) for t in textos if re.search(r"d[eé]bito|cr[eé]dito", " ".join(t), re.I)]
        raise _no_coincide(pagina, p, f"en la lista de cuentas no encontré una sola que sea {' ni '.join(f'«{f}»' for f in faltan)}"
                                      f" (parecidas: {', '.join(parecidas[:8]) or 'ninguna'})")
    for n in elegidas.values():
        casilla = filas.nth(n).locator("input[type=checkbox]")
        if not casilla.count():
            raise _no_coincide(pagina, p, "la lista de cuentas no deja marcar más de una")
        if not casilla.is_checked():
            filas.nth(n).locator(".caption").click()
    marcadas = filas.evaluate_all("fs => fs.map((f, n) => f.querySelector('input[type=checkbox]').checked ? n : -1).filter(n => n >= 0)")
    if sorted(marcadas) != sorted(elegidas.values()):
        raise _no_coincide(pagina, p, "no quedaron marcadas solo las dos cuentas")
    seguro.clic(pagina.locator(f"{_LISTA} .botonera a").filter(has_text="Aceptar").first, "Aceptar")
    pagina.locator(_LISTA).wait_for(state="detached", timeout=10_000)
    if not pagina.locator(f"{_CUENTA} input").first.input_value().strip():
        raise _no_coincide(pagina, p, "el filtro Cuenta quedó vacío")


def _filtrar(pagina, p: Proceso, desde: str, hasta: str) -> None:
    _poner_fecha(pagina, p, _DESDE, desde)
    _poner_fecha(pagina, p, _HASTA, hasta)
    _marcar_cuentas(pagina, p)
    p.anotar(f"Filtros: {desde} al {hasta}, Impuesto al débito e Impuesto al crédito.", "ok")
    navegador.guardar_captura(pagina, "xubio-filtros")
    seguro.clic(pagina.locator(f"{_FILTROS} a.btnFilterAcep"), "Aceptar")
    pagina.locator(f"{_DESDE} input[name='day']").wait_for(state="hidden", timeout=30_000)


def _exportar(pagina, p: Proceso) -> bytes:
    """Acciones → Exportar → Exportar a Excel."""
    acciones = pagina.locator("a.agrupador:visible").filter(has_text="Acciones").first
    acciones.wait_for(timeout=180_000)
    pagina.locator("#div_loading").wait_for(state="hidden", timeout=180_000)
    p.seguir()
    exportar = pagina.locator("a[botonid='Exportar']:visible").first
    if not exportar.count():
        seguro.clic(acciones, "Acciones")
    seguro.clic(exportar, "Exportar")
    excel = pagina.locator("li:visible").filter(has_text=re.compile(r"^\s*Exportar a Excel\s*$", re.I)).first
    with pagina.expect_download(timeout=300_000) as descarga:
        seguro.clic(excel, "Exportar a Excel")
    return Path(descarga.value.path()).read_bytes()


def _traer_excel(pagina, p: Proceso, periodo: str, pasos: list[str]) -> bytes:
    """Los pasos 2 a 6: del ingreso al Excel del mes. La pantalla queda en el Libro Mayor filtrado."""
    from playwright.sync_api import Error

    fechas, total = debito_credito.resumen(periodo), len(pasos)
    _sin_cartel_de_cookies(pagina)
    p.avance(pasos[1], 2, total)
    ingresar(pagina, p)
    p.seguir()
    p.avance(pasos[2], 3, total)
    elegir_empresa(pagina, p)
    p.seguir()
    p.avance(pasos[3], 4, total)
    _abrir_mayor(pagina, p)
    p.seguir()
    try:
        p.avance(pasos[4], 5, total)
        _filtrar(pagina, p, fechas["fecha_desde"], fechas["fecha_hasta"])
        p.seguir()
        p.avance(pasos[5], 6, total)
        return _exportar(pagina, p)
    except Error as e:
        if navegador.cerrado(e):
            raise
        raise _no_coincide(pagina, p, "la pantalla no es como se esperaba") from e


def _esperar_a_la_persona(pagina, p: Proceso) -> None:
    """La pantalla queda quieta hasta que la persona cierra Chrome (o una hora, o Cancelar)."""
    from playwright.sync_api import Error

    fin = time.monotonic() + ESPERA_FINAL_S
    while not pagina.is_closed() and time.monotonic() < fin:
        p.seguir()
        try:
            pagina.wait_for_timeout(1000)  # así Playwright se entera de que la cerraron
        except Error as e:
            if navegador.cerrado(e):
                return
            raise


def _contar(control: dict) -> tuple[str, str]:
    """Cómo quedaron las cuentas, en una frase."""
    if control["en_cero"]:
        return "Impuesto al débito e Impuesto al crédito quedaron en cero.", "ok"
    if control["en_cero"] is None:
        return "El bot no pudo asegurar que quedaron en cero: " + " ".join(control["dudas"]), "aviso"
    saldos = [f"«{c['nombre']}» {debito_credito._pesos(debito_credito.Decimal(str(c['saldo'])))}" for c in control["cuentas"] if c["saldo"]]
    return " ".join([f"Todavía queda saldo: {' y '.join(saldos)}.", *control["dudas"]]), "aviso"


def controlar_asiento(p: Proceso, periodo: str) -> dict:
    """¿Las dos cuentas quedaron en cero? Lo lee del Excel del Libro Mayor (el mismo que ya se sabe
    leer) y deja la ventana en esa pantalla para que la persona también lo vea."""
    total = len(PASOS_CONTROL)
    p.avance(PASOS_CONTROL[0], 1, total)
    with navegador.abrir() as pagina:
        contenido = _traer_excel(pagina, p, periodo, PASOS_CONTROL)
        try:
            control = debito_credito.controlar_asiento(periodo, contenido)
            texto, nivel = _contar(control)
        except MayorInvalido as e:
            control, texto, nivel = {"en_cero": None}, f"El bot no pudo leer los saldos: {e} Miralos en la pantalla.", "aviso"
        p.resultado = {"en_cero": control["en_cero"]}  # la página lo muestra sin esperar a que se cierre Chrome
        p.anotar(texto, nivel)
        navegador.guardar_captura(pagina, "xubio-control-asiento")
        if not navegador.oculto():
            p.avance(PASOS_CONTROL[6], 7, total)
            p.anotar(f"{texto} Cuando termines de mirar, cerrá la ventana de Chrome.", "aviso")
            _esperar_a_la_persona(pagina, p)
    p.anotar(f"{texto} En Xubio no se cambió nada.", nivel)
    return {"en_cero": control["en_cero"], **({} if control["en_cero"] else {"estado": "con_pendientes"})}


def bajar_mayor(p: Proceso, periodo: str) -> dict:
    p.avance(PASOS[0], 1, len(PASOS))
    with navegador.abrir() as pagina:
        contenido = _traer_excel(pagina, p, periodo, PASOS)
    nombre = f"libro mayor imp debito y credito {debito_credito.nombre_mes(periodo)}.{'xls' if contenido[:4] == debito_credito.XLS else 'xlsx'}"
    try:
        r = debito_credito.cargar(periodo, "mayor", nombre, contenido, origen="Bot de Xubio")
    except MayorInvalido:
        # El Excel que bajó se guarda: con eso se ve qué trae.
        navegador.CAPTURAS.mkdir(parents=True, exist_ok=True)
        (navegador.CAPTURAS / f"mayor-xubio-{periodo}-sin-leer.xls").write_bytes(contenido)
        raise
    p.anotar(f"Libro Mayor cargado: {len(r['movimientos'])} movimientos. En Xubio no se cambió nada.", "ok")
    return {"movimientos": len(r["movimientos"])}
