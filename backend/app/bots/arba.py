"""Mostrar en ARBA el recorrido de la DDJJ quincenal de retenciones (actividad 6).

SOLO NAVEGA Y COMPLETA EL FORMULARIO: no crea, no inicia, no sube, no modifica ni agrega
nada en ARBA. Llega al formulario con agente, actividad, año, mes y quincena elegidos,
avisa que se revise el archivo y frena. Lo que sigue lo decide y lo hace la persona.

Recorrido (como lo describió San Fernando; la portada se vio con el bot en diciembre de 2026):
1. arba.gov.ar → «Ingresá» (Autogestión, PanelAutogestion.asp) → CUIT y CIT.
2. «DDJJ Agentes» → «Agentes de Recaudación» → «Presentación de DDJJ»
   → «Comprobantes de retención (A-122R)» → «Presentación de DDJJ».
3. De nuevo CUIT y CIT (otra aplicación de ARBA).
4. «Presentaciones» → «Iniciar DDJJ».
5. Agente: Materiales San Fernando. Actividad: «6 - Régimen general de retenciones -
   quincenal - retención». Año, mes y quincena.
6. Freno. En cada paso guarda una captura; si algo no está, frena diciendo cuál.

Percepciones (actividad 7), como lo describió San Fernando:
1. Ingreso con CUIT y CIT.
2. «DDJJ Agentes» → «Agentes de Recaudación» → «Presentación de DDJJ» → «Presentación web»
   → «Presentación» → «Obligación principal» → «Declaración DDJJ» → «Inicio».
3. CUIT. 4. «Ver» → «Actividades en las que estás inscripto».
5. Impuesto: Ingresos Brutos. Actividad: «7 - Régimen general de percepciones mensual - percibido».
6. Año y mes (las percepciones son mensuales; si el formulario igual pide quincena, va la 1).
   Espera 5 segundos y frena: lo que sigue ya genera la percepción en ARBA.
"""

from __future__ import annotations

import re
import time
from datetime import datetime

from .. import ajustes, cuenta, retenciones
from ..procesos import Proceso
from ..servicio import ErrorDeUso
from . import navegador, seguro

INICIO = "https://www.arba.gov.ar/"
# Cuánto espera a la persona: a que resuelva un captcha, y a que mire el formulario.
ESPERA_PERSONA = 5 * 60
ESPERA_FINAL = 60 * 60
ESPERA_ELEMENTO = 20
# El texto con el que la página reconoce que el bot llegó al final (y muestra el aviso).
LLEGO = "El bot llegó al formulario y frenó"

_VERIFICACION = "iframe[src*='captcha'], iframe[title*='captcha' i], .g-recaptcha, .h-captcha, input[autocomplete='one-time-code']"
_CLICABLES = ("link", "button", "menuitem", "tab")
# En ARBA el bot solo navega: además de lo prohibido para todos, no toca nada que guarde,
# suba, importe, cargue, genere, cree, borre o modifique.
NO_TOCAR = re.compile(r"guard|grab|sub(ir|e|ida)\b|import|carg|adjunt|gener|crear|nuev|alta\b|baj(a|ar)\b|borr|elimin|modific|acept", re.I)
_PRESENTACIONES = re.compile(r"^\s*presentaciones\s*$", re.I)

MENUS = [
    (r"ddjj\s*agentes", "DDJJ Agentes", False),
    (r"agentes\s+de\s+recaudaci[oó]n", "Agentes de Recaudación", False),
    (r"presentaci[oó]n\s+de\s+(dd)?jj", "Presentación de DDJJ", True),
    (r"a-?\s*122\s*r|comprobantes\s+de\s+retenci[oó]n", "Comprobantes de retención (A-122R)", False),
    (r"presentaci[oó]n\s+de\s+(dd)?jj", "Presentación de DDJJ", True),
]
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
         "septiembre", "octubre", "noviembre", "diciembre"]


class _Capturas:
    """Todas las capturas de una corrida en la misma carpeta, numeradas por paso."""

    def __init__(self):
        self.carpeta = navegador.CAPTURAS / f"{datetime.now():%Y-%m-%d_%H%M%S}"
        self.n = 0

    def __call__(self, pagina, nombre: str) -> None:
        self.n += 1
        self.carpeta.mkdir(parents=True, exist_ok=True)
        base = self.carpeta / f"arba-{self.n:02d}-{nombre}"
        try:
            pagina.screenshot(path=str(base.with_suffix(".png")), full_page=True)
            base.with_suffix(".html").write_text(pagina.content(), encoding="utf-8")
        except Exception:  # una captura que falla no corta el recorrido
            pass


def titulo(periodo: str) -> str:
    return f"Recorrido en ARBA · retenciones {periodo}"


def titulo_percepciones(periodo: str) -> str:
    return f"Recorrido en ARBA · percepciones {periodo}"


MENUS_PERCEPCIONES = [
    (r"ddjj\s*agentes", "DDJJ Agentes", False),
    (r"agentes\s+de\s+recaudaci[oó]n", "Agentes de Recaudación", False),
    (r"presentaci[oó]n\s+de\s+(dd)?jj", "Presentación de DDJJ", True),
    (r"presentaci[oó]n\s+web", "Presentación web", True),
    (r"^\s*presentaci[oó]n\s*$", "Presentación", True),
    (r"obligaci[oó]n\s+principal", "Obligación principal", False),
    (r"declaraci[oó]n\s+(de\s+)?(dd)?jj", "Declaración DDJJ", False),
    (r"^\s*inicio\s*$", "Inicio", False),
]
# Cuánto queda quieto en el formulario de percepciones antes de frenar.
ESPERA_PERCEPCIONES = 5


def recorrer_percepciones(p: Proceso, periodo: str) -> dict:
    """Llega al formulario de la actividad 7 con año y mes, espera 5 segundos y frena.
    Nunca toca lo que sigue: eso ya genera la percepción en ARBA."""
    from .. import percepciones

    percepciones.validar_periodo(periodo)
    anio, mes = int(periodo[:4]), int(periodo[4:6])  # mensual: AAAAMM0
    datos = cuenta.leer("arba")
    if not datos:
        raise ErrorDeUso("Falta la credencial de ARBA: cargala en Configuración.")
    cuit_agente = ajustes.leer()["cuit_agente_arba"]
    capturar = _Capturas()
    total = len(MENUS_PERCEPCIONES) + 6

    p.avance("Abrir Chrome", 1, total)
    with navegador.abrir() as pagina:
        p.anotar("Abriendo ARBA.")
        pagina.goto(INICIO, wait_until="domcontentloaded")
        capturar(pagina, "inicio")

        p.seguir()
        p.avance("Iniciar sesión", 2, total)
        pagina = ir(pagina, r"^\s*ingres[aá]\s*$", "Ingresá", False)
        pagina = ingresar(pagina, p, *datos)
        capturar(pagina, "sesion-iniciada")

        for i, (patron, nombre, menu) in enumerate(MENUS_PERCEPCIONES, start=3):
            p.seguir()
            p.avance(nombre, i, total)
            pagina = ir(pagina, patron, nombre, menu)
            capturar(pagina, re.sub(r"\W+", "-", nombre.lower()).strip("-"))

        p.seguir()
        p.avance("CUIT del agente", len(MENUS_PERCEPCIONES) + 3, total)
        pagina = poner_cuit(pagina, p, cuit_agente, datos)
        capturar(pagina, "cuit")

        p.seguir()
        p.avance("Ver → Actividades en las que estás inscripto", len(MENUS_PERCEPCIONES) + 4, total)
        pagina = ir(pagina, r"^\s*ver\s*$", "Ver", False)
        pagina = ir(pagina, r"actividades\s+en\s+las\s+que", "Actividades en las que estás inscripto", False)
        capturar(pagina, "actividades")

        p.seguir()
        p.avance("Impuesto y actividad", len(MENUS_PERCEPCIONES) + 5, total)
        impuesto = elegir(pagina, r"ingresos\s+brutos", "el impuesto Ingresos Brutos")
        p.anotar(f"Impuesto: {impuesto}.", "ok")
        actividad = elegir(pagina, r"^\s*7\s*-.*percepci.*mensual.*percibido", "la actividad 7 - Régimen general de percepciones - Mensual - Percibido")
        p.anotar(f"Actividad: {actividad}.", "ok")

        p.seguir()
        p.avance("Año y mes", total, total)
        completar(pagina, r"a[ñn]o", str(anio), [str(anio)], "Año")
        completar(pagina, r"^\s*mes", str(mes), [str(mes), f"{mes:02d}", MESES[mes - 1]], "Mes")
        if _hay_campo(pagina, r"quincena", "Quincena"):
            # La percepción es mensual; si el formulario igual pide quincena, da lo mismo cuál.
            completar(pagina, r"quincena", "1", ["1", "1°", "1ª", "primera"], "Quincena")
            p.anotar("El formulario pide quincena: se eligió la 1 (la percepción es mensual).", "aviso")
        p.anotar(f"Período: {MESES[mes - 1]} de {anio} (mensual).", "ok")
        capturar(pagina, "formulario-completo")

        p.anotar(f"Queda quieto {ESPERA_PERCEPCIONES} segundos en el formulario y frena.")
        p.esperar(ESPERA_PERCEPCIONES)
        capturar(pagina, "freno")
        p.anotar(f"{LLEGO}. No se tocó nada más: lo que sigue genera la percepción en ARBA y lo hace una persona.", "aviso")
    return {"periodo": periodo, "capturas": str(capturar.carpeta)}


def poner_cuit(pagina, p: Proceso, cuit: str, datos):
    """El paso «CUIT»: si ARBA vuelve a pedir CUIT y CIT, ingresa; si hay una lista con el
    agente, lo elige; si hay un campo de CUIT, lo completa."""
    pagina = _ultima(pagina)
    if _hay_clave(pagina):
        return ingresar(pagina, p, *datos)
    regex = re.compile(rf"{cuit}|san\s+fernando", re.I) if cuit else re.compile(r"san\s+fernando", re.I)
    for marco in pagina.frames:
        for lista in marco.locator("select").all():
            for opcion in lista.locator("option").all():
                texto = " ".join(opcion.inner_text().split())
                if regex.search(arciba_digitos(texto)) or regex.search(texto):
                    lista.select_option(value=opcion.get_attribute("value") or texto)
                    p.anotar(f"CUIT: {texto}.", "ok")
                    pagina.wait_for_timeout(800)
                    return pagina
        campo = marco.locator("input[name*='cuit' i]:visible, input[id*='cuit' i]:visible")
        if campo.count() and cuit:
            campo.first.fill(cuit)
            p.anotar("CUIT del agente completado.", "ok")
            return pagina
    p.anotar("ARBA no pidió el CUIT en este paso: se sigue.", "aviso")
    return pagina


def _hay_campo(pagina, etiqueta: str, nombre: str) -> bool:
    """Si el campo está a la vista y habilitado (con la actividad mensual ARBA puede apagarlo)."""
    campo = _campo(pagina, re.compile(etiqueta, re.IGNORECASE), nombre)
    return campo is not None and campo.is_enabled()


def arciba_digitos(texto: str) -> str:
    return re.sub(r"\D", "", texto)


def recorrer(p: Proceso, periodo: str) -> dict:
    anio, mes, quincena = retenciones.validar_periodo(periodo)
    datos = cuenta.leer("arba")
    if not datos:
        raise ErrorDeUso("Falta la credencial de ARBA: cargala en Configuración.")
    cuit_agente = ajustes.leer()["cuit_agente_arba"]
    capturar = _Capturas()
    total = len(MENUS) + 5

    p.avance("Abrir Chrome", 1, total)
    with navegador.abrir() as pagina:
        p.anotar("Abriendo ARBA.")
        pagina.goto(INICIO, wait_until="domcontentloaded")
        capturar(pagina, "inicio")

        p.seguir()
        p.avance("Iniciar sesión (Autogestión)", 2, total)
        pagina = ir(pagina, r"^\s*ingres[aá]\s*$", "Ingresá", False)
        pagina = ingresar(pagina, p, *datos)
        capturar(pagina, "sesion-iniciada")

        for i, (patron, nombre, menu) in enumerate(MENUS, start=3):
            p.seguir()
            p.avance(nombre, i, total)
            pagina = ir(pagina, patron, nombre, menu)
            capturar(pagina, re.sub(r"\W+", "-", nombre.lower()).strip("-"))

        p.seguir()
        p.avance("Ingresar de nuevo con CUIT y CIT", len(MENUS) + 3, total)
        pagina = ingresar(pagina, p, *datos, listo=_PRESENTACIONES)
        capturar(pagina, "segundo-ingreso")

        p.seguir()
        p.avance("Presentaciones → Iniciar DDJJ", len(MENUS) + 4, total)
        pagina = ir(pagina, _PRESENTACIONES.pattern, "Presentaciones", True)
        pagina = ir(pagina, r"^\s*iniciar\s+ddjj\s*$", "Iniciar DDJJ", False)
        capturar(pagina, "iniciar-ddjj")

        p.seguir()
        p.avance("Completar agente, actividad y período", total, total)
        agente = elegir(pagina, rf"{cuit_agente}|san\s+fernando", "el agente (Materiales San Fernando)")
        p.anotar(f"Agente: {agente}.", "ok")
        actividad = elegir(pagina, r"^\s*6\s*-.*retenci", "la actividad 6 - Régimen general de retenciones - quincenal")
        p.anotar(f"Actividad: {actividad}.", "ok")
        completar(pagina, r"a[ñn]o", str(anio), [str(anio)], "Año")
        completar(pagina, r"^\s*mes", str(mes), [str(mes), f"{mes:02d}", MESES[mes - 1]], "Mes")
        completar(pagina, r"quincena", str(quincena), [str(quincena), f"{quincena}°", f"{quincena}ª", ("primera", "segunda")[quincena - 1]], "Quincena")
        p.anotar(f"Período: {retenciones.nombre_periodo(periodo)} ({anio}, mes {mes}, quincena {quincena}).", "ok")
        capturar(pagina, "formulario-completo")

        p.anotar(f"{LLEGO}. Revisá el archivo antes de seguir: el bot no inicia, no sube ni modifica nada en ARBA.", "aviso")
        if navegador.oculto():
            p.anotar("El bot corrió sin ventana: para ver el formulario, desactivá «navegador oculto» en Configuración y volvé a correrlo.", "aviso")
        else:
            p.anotar("Chrome queda abierto para que lo mires. Cuando termines, cerralo (o tocá Cancelar).")
            esperar_a_la_persona(pagina, p)
    return {"periodo": periodo, "capturas": str(capturar.carpeta)}


# --- Pasos ---------------------------------------------------------------------------------------------


def ir(pagina, patron: str, nombre: str, menu: bool):
    """Hace clic en el link, botón o menú que dice `nombre`. Si abre otra pestaña, sigue en esa."""
    regex = re.compile(patron, re.IGNORECASE)
    elemento = _buscar(pagina, regex)
    if elemento is None:
        raise ErrorDeUso(f"En ARBA no aparece «{nombre}». Mirá la captura del paso en Evidencias para ajustar el bot.")
    contexto = pagina.context
    antes = len(contexto.pages)
    seguro.clic(elemento, menu=menu, tambien=NO_TOCAR)
    pagina.wait_for_timeout(1500)
    if len(contexto.pages) > antes:
        pagina = contexto.pages[-1]
    try:
        pagina.wait_for_load_state("domcontentloaded", timeout=30_000)
    except Exception:
        pass
    return pagina


def _buscar(pagina, regex: re.Pattern):
    limite = time.monotonic() + ESPERA_ELEMENTO
    while time.monotonic() < limite:
        for marco in pagina.frames:
            for rol in _CLICABLES:
                candidatos = marco.get_by_role(rol, name=regex)
                for i in range(min(candidatos.count(), 5)):
                    if candidatos.nth(i).is_visible():
                        return candidatos.nth(i)
            texto = marco.get_by_text(regex)
            for i in range(min(texto.count(), 5)):
                if texto.nth(i).is_visible():
                    return texto.nth(i)
        pagina.wait_for_timeout(500)
    return None


def ingresar(pagina, p: Proceso, cuit: str, clave: str, listo: re.Pattern | None = None):
    """Completa CUIT y CIT y espera a salir del ingreso. Si ARBA no pide clave (la sesión
    seguía abierta) sigue de largo. `listo`: lo que aparece cuando ya se entró."""
    clave_input = None
    limite = time.monotonic() + ESPERA_ELEMENTO
    while time.monotonic() < limite and clave_input is None:
        pagina = _ultima(pagina)
        for marco in pagina.frames:
            campo = marco.locator("input[type='password']")
            if campo.count() and campo.first.is_visible():
                clave_input = (marco, campo.first)
                break
        else:
            if listo is not None and _buscar_rapido(pagina, listo):
                p.anotar("La sesión de ARBA seguía abierta.", "ok")
                return pagina
            pagina.wait_for_timeout(500)
    if clave_input is None:
        if listo is None:
            p.anotar("ARBA no pidió CUIT y CIT: la sesión seguía abierta.", "ok")
            return pagina
        raise ErrorDeUso("ARBA no mostró dónde poner la CIT. Mirá la captura en Evidencias.")
    marco, campo_clave = clave_input
    usuario = marco.locator("input[name*='cuit' i], input[id*='cuit' i], input[placeholder*='cuit' i], input[type='text'], input[type='tel'], input:not([type])").first
    p.anotar("Iniciando sesión en ARBA con CUIT y CIT.")
    usuario.fill(cuit)
    campo_clave.fill(clave)
    if marco.locator(_VERIFICACION).count():
        if navegador.oculto():
            raise seguro.Frenado("ARBA pide un captcha y el bot corre sin ventana: correlo con la ventana visible.")
        p.anotar("ARBA pide un captcha. Resolvelo en Chrome y tocá «Ingresar»: el bot espera 5 minutos.", "aviso")
    else:
        boton = marco.get_by_role("button", name=re.compile(r"ingres|iniciar sesi|entrar|continuar|aceptar", re.I))
        if not boton.count():
            boton = marco.locator("input[type='submit'], input[type='button'][value*='ngres' i]")
        seguro.clic(boton.first)
    limite = time.monotonic() + ESPERA_PERSONA
    while True:
        pagina = _ultima(pagina)
        if _hay_clave(pagina):
            error = _mensaje_error(pagina)
            if error:
                raise ErrorDeUso(f"ARBA no dejó entrar: «{error}». Revisá la credencial en Configuración.")
        elif listo is None or _buscar_rapido(pagina, listo):
            break
        if time.monotonic() > limite:
            raise ErrorDeUso("No se pudo entrar a ARBA a tiempo. Revisá la credencial en Configuración o mirá la ventana de Chrome.")
        p.esperar(1)
    pagina.wait_for_load_state("domcontentloaded")
    p.anotar("Sesión iniciada en ARBA.", "ok")
    return pagina


def _ultima(pagina):
    """Si ARBA abrió otra pestaña, se sigue en la última."""
    paginas = [x for x in pagina.context.pages if not x.is_closed()]
    return paginas[-1] if paginas else pagina


def _hay_clave(pagina) -> bool:
    for marco in pagina.frames:
        campo = marco.locator("input[type='password']")
        if campo.count() and campo.first.is_visible():
            return True
    return False


def _mensaje_error(pagina) -> str:
    for marco in pagina.frames:
        error = marco.locator(".error:visible, .alert-danger:visible, .alert-error:visible, [class*='mensajeError' i]:visible, font[color='red']:visible")
        for i in range(min(error.count(), 3)):
            texto = " ".join(error.nth(i).inner_text().split())
            if texto:
                return texto[:120].rstrip(".")
    return ""


def _buscar_rapido(pagina, regex) -> bool:
    for marco in pagina.frames:
        for rol in _CLICABLES:
            if marco.get_by_role(rol, name=regex).count():
                return True
    return False


def elegir(pagina, patron: str, que: str) -> str:
    """En el primer desplegable que tenga una opción que coincide, la elige. Devuelve su texto."""
    regex = re.compile(patron, re.IGNORECASE)
    limite = time.monotonic() + ESPERA_ELEMENTO
    while time.monotonic() < limite:
        for marco in pagina.frames:
            listas = marco.locator("select")
            for i in range(listas.count()):
                lista = listas.nth(i)
                for opcion in lista.locator("option").all():
                    texto = " ".join(opcion.inner_text().split())
                    if regex.search(texto):
                        lista.select_option(value=opcion.get_attribute("value") or texto)
                        pagina.wait_for_timeout(800)  # el sitio puede recargar las otras listas
                        return texto
        pagina.wait_for_timeout(500)
    raise ErrorDeUso(f"No se encontró {que} en el formulario de ARBA. Mirá la captura en Evidencias.")


# En ARBA los campos del período no tienen <label>: se buscan por id o name.
CAMPOS = {"Año": "#anio, [name='anio']", "Mes": "#mes, [name='mes']", "Quincena": "#quincena, [name='quincena']"}


def _campo(pagina, regex: re.Pattern, nombre: str):
    """El campo visible: por id/name (como está en ARBA) o por su etiqueta."""
    for marco in pagina.frames:
        if nombre in CAMPOS:
            campo = marco.locator(CAMPOS[nombre])
            for i in range(campo.count()):
                if campo.nth(i).is_visible():
                    return campo.nth(i)
        campo = marco.get_by_label(regex)
        if campo.count() and campo.first.is_visible():
            return campo.first
    return None


def completar(pagina, etiqueta: str, valor: str, opciones: list[str], nombre: str) -> None:
    """Año, mes o quincena: un desplegable o un campo. Espera a que aparezca (la página de
    ARBA lo arma después de elegir la actividad) y a que el desplegable tenga sus opciones."""
    regex = re.compile(etiqueta, re.IGNORECASE)
    buscados = [o.lower() for o in opciones]
    limite = time.monotonic() + ESPERA_ELEMENTO
    while True:
        campo = _campo(pagina, regex, nombre)
        if campo is not None and campo.is_enabled():
            if campo.evaluate("e => e.tagName") != "SELECT" or campo.locator("option").count() > 1:
                break
        if time.monotonic() > limite:
            raise ErrorDeUso(f"No apareció el campo «{nombre}» en el formulario de ARBA. Mirá la captura en Evidencias.")
        pagina.wait_for_timeout(500)
    if campo.evaluate("e => e.tagName") == "SELECT":
        for opcion in campo.locator("option").all():
            texto = " ".join(opcion.inner_text().split()).lower()
            valor_op = (opcion.get_attribute("value") or "").lower()
            if texto in buscados or valor_op in buscados or any(texto.startswith(b) for b in buscados if not b.isdigit()):
                campo.select_option(value=opcion.get_attribute("value") or opcion.inner_text())
                pagina.wait_for_timeout(500)
                return
        raise ErrorDeUso(f"En «{nombre}» de ARBA no está la opción {valor}. Mirá la captura en Evidencias.")
    campo.fill(valor)
    pagina.wait_for_timeout(300)


def esperar_a_la_persona(pagina, p: Proceso) -> None:
    """Deja Chrome abierto hasta que la persona lo cierre (o una hora, o Cancelar)."""
    limite = time.monotonic() + ESPERA_FINAL
    while not pagina.is_closed() and pagina.context.pages and time.monotonic() < limite:
        p.esperar(2)
    p.anotar("Listo: Chrome se cerró. El bot no tocó nada en ARBA.", "ok")
