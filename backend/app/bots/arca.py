"""ARCA: entra con la clave de ESBA y llega hasta «Utilización de Créditos Especiales». Ahí frena.

El origen, el destino, el anticipo, el importe y «Confirmar» los hace una persona en la misma
ventana: una compensación confirmada no se deshace. Mientras la persona trabaja, el bot no toca
nada: guarda una captura de cada pantalla nueva y lo que se descargue.

El ingreso y el buscador del portal siguen los del bot de «Control de Facturas». Las pantallas de
Cuentas Tributarias todavía no se vieron: si algo no se encuentra, no se adivina, sigue la persona.
"""

from __future__ import annotations

import re
import time
from pathlib import Path
from urllib.parse import urlsplit

from .. import ajustes, cuenta, debito_credito
from ..planilla import _normalizar
from ..procesos import Proceso
from ..servicio import ErrorDeUso
from . import navegador, seguro

INGRESO = "https://auth.afip.gob.ar/contribuyente_/login.xhtml"
SERVICIO = "Sistema de Cuentas Tributarias"
TITULO = "Compensaciones en ARCA"
PASOS = ["Abrir Chrome", "Entrar a ARCA", "Abrir Cuentas Tributarias", "Elegir el contribuyente",
         "Transacciones → Utilización de Créditos Especiales", "Seguís vos en la ventana de Chrome"]
ESPERA_INGRESO_S = 45
ESPERA_PERSONA_S = 180  # si ARCA pide un captcha o un código
ESPERA_FINAL_S = 60 * 60
MAXIMO_CAPTURAS = 40
_PIDE_PERSONA = re.compile(r"no soy un robot|captcha|verific\w+ que (sos|es)|c[oó]digo de verificaci[oó]n|segundo factor|cambi\w+ (de |tu )?clave|nueva clave", re.I)
_ERROR_INGRESO = re.compile(r"incorrect|inv[aá]lid|no existe|bloquead|inhabilitad|vencid|demasiados intentos", re.I)
# Los avisos que muestra la pantalla de ingreso. Nunca se lee el valor de un campo.
_AVISOS = """() => [...document.querySelectorAll('[role=alert], .alert, [class*=error], [id*=msg], [id*=Msg], .text-danger')]
  .filter(e => e.getClientRects().length).map(e => (e.innerText || '').replace(/\\s+/g, ' ').trim()).filter(t => t && t.length < 300)"""
_TEXTO = "() => (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 4000)"


class _SigueLaPersona(Exception):
    """El bot no encontró algo que esperaba: no adivina, deja la ventana abierta."""


def es_de_arca(url: str) -> bool:
    partes = urlsplit(url)
    host = (partes.hostname or "").lower()
    return partes.scheme == "https" and host.endswith((".afip.gob.ar", ".arca.gob.ar"))


def _esperar_ingreso(pagina, p: Proceso, selector: str) -> None:
    from playwright.sync_api import Error

    inicio, avisado = time.monotonic(), False
    while True:
        p.seguir()
        try:
            pagina.locator(selector).wait_for(state="visible", timeout=2500)
            return
        except Error as e:
            if navegador.cerrado(e):
                raise
        try:
            avisos, texto = pagina.evaluate(_AVISOS), pagina.evaluate(_TEXTO)
        except Error:  # justo está cambiando de página
            continue
        if malo := next((a for a in avisos if _ERROR_INGRESO.search(a) and "auth." in pagina.url), None):
            raise ErrorDeUso(f"ARCA no dejó entrar: «{malo}». Revisá el CUIT y la clave fiscal en Credenciales.")
        pide = bool(_PIDE_PERSONA.search(texto))
        if pide and not avisado:
            avisado = True
            p.anotar("ARCA pide un paso extra (captcha, código o cambio de clave). Completalo en la ventana de Chrome: el bot espera 3 minutos.", "aviso")
        if time.monotonic() - inicio > (ESPERA_PERSONA_S if pide else ESPERA_INGRESO_S):
            raise ErrorDeUso("No se pudo entrar a ARCA: puede estar lenta o caída. Probá de nuevo en unos minutos.")


def _ir(pagina, p: Proceso, url: str) -> None:
    """ARCA es lenta: si la página no carga, se prueba una vez más."""
    from playwright.sync_api import Error

    for intento in (1, 2):
        try:
            pagina.goto(url, wait_until="domcontentloaded", timeout=60_000)
            return
        except Error as e:
            if navegador.cerrado(e):
                raise
            if intento == 2:
                raise ErrorDeUso("ARCA no respondió en dos intentos. Probá de nuevo en unos minutos.") from e
            p.anotar("ARCA tarda en responder: se prueba de nuevo.", "aviso")


def ingresar(pagina, p: Proceso) -> None:
    from playwright.sync_api import Error

    datos = cuenta.leer("arca")
    if not datos:
        raise ErrorDeUso("Falta la credencial de ARCA: cargala en Credenciales.")
    usuario, clave = datos
    _ir(pagina, p, INGRESO)
    try:
        _esperar_ingreso(pagina, p, "[id='F1:username'], #buscadorInput")
        if not pagina.locator("#buscadorInput").count():
            pagina.locator("[id='F1:username']").fill(usuario)
            pagina.locator("[id='F1:btnSiguiente']").click()
            _esperar_ingreso(pagina, p, "[id='F1:password']")
            pagina.locator("[id='F1:password']").fill(clave)
            pagina.locator("[id='F1:btnIngresar']").click()
            _esperar_ingreso(pagina, p, "#buscadorInput")
    except Error as e:
        if navegador.cerrado(e):
            raise ErrorDeUso("Se cerró la ventana de Chrome del bot antes de terminar.") from None
        # «from None»: el error original puede traer lo que se escribió, y la clave no va a ningún registro.
        raise ErrorDeUso("No se pudo entrar a ARCA: la pantalla de ingreso no respondió. Probá de nuevo en unos minutos.") from None
    p.anotar("Sesión iniciada en ARCA.", "ok")


def _abrir_servicio(pagina, p: Proceso):
    """El buscador del portal: abre el servicio en otra pestaña."""
    from playwright.sync_api import Error

    buscador = pagina.locator("#buscadorInput")
    buscador.click()
    buscador.fill("")
    buscador.press_sequentially(SERVICIO, delay=10)
    pagina.wait_for_timeout(1000)  # la sugerencia tarda un momento en aparecer
    pagina.keyboard.press("ArrowDown")
    pagina.wait_for_timeout(200)
    try:
        with pagina.context.expect_page(timeout=60_000) as nueva:
            pagina.keyboard.press("Enter")
    except Error as e:
        if navegador.cerrado(e):
            raise
        raise _SigueLaPersona(f"no se abrió «{SERVICIO}» desde el buscador") from e
    servicio = nueva.value
    for intento in (1, 2, 3):  # a veces queda en blanco: se vuelve a cargar, todavía no hay nada escrito
        try:
            servicio.wait_for_function("() => document.body && document.body.innerText.trim().length > 40", timeout=60_000)
            return servicio
        except Error as e:
            if navegador.cerrado(e) or intento == 3:
                raise
            p.anotar("Cuentas Tributarias tarda en cargar: se vuelve a cargar la página.", "aviso")
            p.seguir()
            servicio.reload(wait_until="domcontentloaded", timeout=60_000)
    return servicio


def _elegir_contribuyente(servicio, p: Proceso) -> None:
    buscada = ajustes.leer()["empresa_debito_credito"]
    nombre = _normalizar(buscada).removesuffix(" s a").removesuffix(" sa")
    opciones = servicio.locator("a:visible, button:visible").evaluate_all("els => els.map(e => (e.innerText || '').trim())")
    suyas = [n for n, t in enumerate(opciones) if nombre in _normalizar(t)]
    if len(suyas) == 1:
        seguro.clic(servicio.locator("a:visible, button:visible").nth(suyas[0]))
        servicio.wait_for_load_state("domcontentloaded")
        servicio.wait_for_timeout(1500)
    else:
        listas = servicio.locator("select:visible")
        for n in range(listas.count()):
            textos = listas.nth(n).locator("option").all_inner_texts()
            iguales = [i for i, t in enumerate(textos) if nombre in _normalizar(t)]
            if len(iguales) == 1:
                listas.nth(n).select_option(index=iguales[0])
                servicio.wait_for_timeout(1500)
                break
    if nombre not in _normalizar(servicio.evaluate(_TEXTO)):
        raise _SigueLaPersona(f"no encontré a {buscada} en la pantalla: elegila vos")
    p.anotar(f"Contribuyente: {buscada}.", "ok")


def _ir_a_creditos(servicio) -> None:
    from playwright.sync_api import Error

    destino = servicio.get_by_text(re.compile(r"^\s*utilizaci[oó]n\s+de\s+cr[eé]ditos\s+especiales\s*$", re.I))
    try:
        if not destino.locator("visible=true").count():
            menu = servicio.get_by_text(re.compile(r"^\s*transacciones\s*$", re.I)).locator("visible=true").first
            menu.wait_for(timeout=30_000)
            seguro.clic(menu, "Transacciones")
        opcion = destino.locator("visible=true").first
        opcion.wait_for(timeout=15_000)
        seguro.clic(opcion, "especiales")
        servicio.wait_for_load_state("domcontentloaded", timeout=60_000)
        servicio.wait_for_timeout(1500)
    except Error as e:
        if navegador.cerrado(e):
            raise
        raise _SigueLaPersona("no encontré Transacciones → Utilización de Créditos Especiales en el menú") from e


def _guardar_descarga(descarga, p: Proceso) -> None:
    """Chrome borra lo que baja al cerrarse: queda una copia en Descargas."""
    carpeta = Path.home() / "Downloads"
    carpeta.mkdir(exist_ok=True)
    nombre = re.sub(r"[^\w .()-]", "_", descarga.suggested_filename)[-100:] or "comprobante.pdf"
    destino, n = carpeta / nombre, 1
    while destino.exists():
        n += 1
        destino = carpeta / f"{Path(nombre).stem} ({n}){Path(nombre).suffix}"
    descarga.save_as(destino)
    p.anotar(f"Se guardó «{destino.name}» en la carpeta Descargas.", "ok")


def _acompanar(principal, p: Proceso) -> None:
    """La persona trabaja y el bot mira: una captura por pantalla nueva. Termina cuando cierra la pestaña."""
    from playwright.sync_api import Error

    contexto, descargas, vistas = principal.context, [], set()
    escuchar = lambda hoja: hoja.on("download", lambda d: descargas.append(d))  # noqa: E731, PLW0108 - Playwright no acepta «append» directo
    for hoja in contexto.pages:
        escuchar(hoja)
    contexto.on("page", escuchar)
    fin = time.monotonic() + ESPERA_FINAL_S
    while not principal.is_closed() and time.monotonic() < fin:
        p.seguir()
        try:
            principal.wait_for_timeout(1000)
            while descargas:
                _guardar_descarga(descargas.pop(0), p)
            for hoja in [h for h in contexto.pages if not h.is_closed() and es_de_arca(h.url) and "auth." not in h.url]:
                huella = hash(hoja.evaluate(_TEXTO))
                if huella not in vistas and len(vistas) < MAXIMO_CAPTURAS:
                    vistas.add(huella)
                    navegador.guardar_captura(hoja, f"arca-pantalla-{len(vistas):02d}", entera=False)
        except Error as e:
            if navegador.cerrado(e):
                continue
            # La página está cambiando: en la próxima vuelta se vuelve a mirar.


def compensar(p: Proceso, periodo: str) -> dict:
    if navegador.oculto():
        raise ErrorDeUso("Para ARCA hace falta ver la ventana de Chrome: sacá «navegador oculto» en Configuración.")
    r = debito_credito.resumen(periodo)
    faltan = [c for c in r["compensaciones"] if not c["hecha"]]
    total = len(PASOS)
    p.avance(PASOS[0], 1, total)
    with navegador.abrir() as pagina:
        # Sin esto Playwright contesta «Cancelar» solo a los carteles que tiene que contestar la persona.
        pagina.context.on("dialog", lambda cartel: None)
        p.avance(PASOS[1], 2, total)
        ingresar(pagina, p)
        p.seguir()
        donde, solo = pagina, True
        try:
            p.avance(PASOS[2], 3, total)
            donde = _abrir_servicio(pagina, p)
            p.seguir()
            p.avance(PASOS[3], 4, total)
            _elegir_contribuyente(donde, p)
            p.seguir()
            p.avance(PASOS[4], 5, total)
            _ir_a_creditos(donde)
        except _SigueLaPersona as e:
            solo = False
            p.anotar(f"El bot llegó hasta acá: {e}. No se cambió nada.", "aviso")
        p.avance(PASOS[5], 6, total)
        p.anotar("Falta compensar: " + " · ".join(f"{c['banco']} {debito_credito._pesos(debito_credito.Decimal(str(c['importe'])))}" for c in faltan)
                 + ". El anticipo es el más bajo de la lista. Los datos están en el paso ARCA de esta página. Cuando termines, cerrá la pestaña de Cuentas Tributarias.", "aviso")
        _acompanar(donde, p)
    p.anotar("Se cerró ARCA. Si confirmaste una compensación, registrala en esta página con su número.", "ok")
    return {"llego": solo}
