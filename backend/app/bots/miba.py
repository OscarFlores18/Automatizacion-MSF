"""Entrar al Portal del Contribuyente de AGIP con la cuenta miBA.

Recorrido (visto en el sitio en diciembre de 2026):
1. claveciudad.agip.gob.ar → botón «Iniciar sesión».
2. login.buenosaires.gob.ar → «CUIL o Correo electrónico», «Contraseña», «Iniciar sesión».
3. Vuelve a AGIP con la sesión iniciada.

4. menu_principal.php → «Seleccione un representado» (select#cuit_representado): la cuenta
   es de una persona y ahí se elige la empresa (ajuste «representado»).

Lo que viene después todavía no está mapeado: el bot guarda una captura de la pantalla a
la que llega para armar los pasos siguientes.
"""

from __future__ import annotations

import json
import re
import time
from datetime import datetime

from .. import ajustes, arciba, cuenta
from ..db import DATOS
from ..procesos import Proceso
from ..servicio import ErrorDeUso
from . import navegador, seguro

PORTAL = "https://claveciudad.agip.gob.ar/"
# Los representados que ofrece la cuenta (los lee el bot): para elegir en Configuración.
REPRESENTADOS = DATOS / "representados.json"
LOGIN = "login.buenosaires.gob.ar"
# Cuánto espera a que la persona resuelva un captcha o un código (segundos).
ESPERA_PERSONA = 5 * 60
ESPERA_INGRESO = 20
# El portal de AGIP a veces no contesta o da error 500: abrir una página se reintenta, porque solo lee.
# La clave se manda UNA sola vez: repetirla podría bloquear la cuenta.
INTENTOS = 4
PAUSA_REINTENTO = 5
NO_RESPONDE = ("El portal de AGIP no responde bien en este momento (se probó {n} veces). "
               "No es un problema de tu cuenta ni de los datos: esperá unos minutos y probá de nuevo.")

_VERIFICACION = "iframe[src*='captcha'], iframe[title*='captcha' i], .g-recaptcha, .h-captcha, input[autocomplete='one-time-code'], input[name*='otp' i], input[name*='code' i]"
_ERROR = ".alert-error:visible, .kc-feedback-text:visible, #input-error:visible, [id*='error' i]:visible, [class*='error' i]:visible"


def en_login(pagina) -> bool:
    return LOGIN in pagina.url


# Cómo quedaron los servicios al elegir la empresa: null = todavía cargando. Tienen que ser los de
# ESTA empresa y no los de la que estaba antes; si la respuesta falló, la página muestra un error.
_SERVICIOS = """(cuit) => {
  if (window.jQuery && jQuery.active) return null;
  const a = document.querySelector('#aplicaciones');
  if (!a) return null;
  if (a.querySelector(`a[onclick*="${cuit}"]`)) return 'ok';
  return a.textContent.trim() ? 'error' : null;
}"""


def reintentar(p: Proceso, que: str, hacer):
    """``hacer(intento)`` hasta que salga. Solo para pasos que leen: nunca para mandar o guardar algo."""
    from playwright.sync_api import Error

    for intento in range(1, INTENTOS + 1):
        p.seguir()
        try:
            return hacer(intento)
        except Error as e:
            if navegador.cerrado(e):  # cerraron la ventana: insistir no sirve
                raise
            if intento == INTENTOS:
                raise ErrorDeUso(NO_RESPONDE.format(n=INTENTOS)) from e
            p.anotar(f"AGIP no respondió al {que}. Pruebo de nuevo ({intento + 1} de {INTENTOS}).", "aviso")
            p.esperar(PAUSA_REINTENTO)


def ir(pagina, url: str) -> None:
    """Abre la página. Un error 5xx del servidor cuenta como que no respondió."""
    from playwright.sync_api import Error

    respuesta = pagina.goto(url, wait_until="domcontentloaded")
    if respuesta and respuesta.status >= 500:
        raise Error(f"AGIP contestó {respuesta.status}")


def _abrir_portal(pagina) -> None:
    ir(pagina, PORTAL)
    boton = pagina.get_by_role("button", name=re.compile("iniciar sesi", re.I))
    if boton.count() and not en_login(pagina):
        seguro.clic(boton.first, "Iniciar sesión")
        pagina.wait_for_load_state("domcontentloaded")
    if en_login(pagina):
        pagina.locator("input[type='password']").first.wait_for(state="visible")


def ingresar(pagina, p: Proceso) -> None:
    datos = cuenta.leer("agip")
    if not datos:
        raise ErrorDeUso("Falta la cuenta miBA de AGIP: cargala en Configuración.")
    usuario, clave = datos

    p.anotar("Abriendo el Portal del Contribuyente de AGIP.")
    reintentar(p, "abrir el portal", lambda _: _abrir_portal(pagina))
    p.seguir()

    if not en_login(pagina):
        p.anotar("La sesión de miBA seguía abierta.", "ok")
        return

    p.anotar("Iniciando sesión en miBA.")
    pagina.get_by_placeholder(re.compile("email@dominio", re.I)).fill(usuario)
    pagina.locator("input[type='password']").first.fill(clave)
    pidio = _pide_verificacion(pagina, p)
    if pidio:
        # El captcha va antes del botón: lo resuelve la persona y aprieta «Iniciar sesión».
        p.anotar("miBA pide un captcha. Resolvelo en la ventana de Chrome y apretá «Iniciar sesión»: el bot espera 5 minutos.", "aviso")
    else:
        seguro.clic(pagina.get_by_role("button", name=re.compile("iniciar sesi", re.I)).first, "Iniciar sesión")
    _esperar_ingreso(pagina, p, pidio)
    p.anotar("Sesión iniciada en miBA.", "ok")


def _esperar_ingreso(pagina, p: Proceso, pidio: bool) -> None:
    """Espera a salir del login. Si aparece un captcha o un código, se lo pide a la persona."""
    inicio = time.monotonic()
    limite = inicio + (ESPERA_PERSONA if pidio else ESPERA_INGRESO)
    while en_login(pagina):
        if _pide_verificacion(pagina, p):
            if not pidio:
                pidio = True
                limite = time.monotonic() + ESPERA_PERSONA
                p.anotar("miBA pide verificar que sos una persona (captcha o código). Resolvelo en la ventana de Chrome: el bot espera 5 minutos.", "aviso")
        elif not pidio and time.monotonic() - inicio > 3:
            mensaje = _mensaje_error(pagina)
            if mensaje:
                raise ErrorDeUso(f"miBA no dejó entrar: «{mensaje}». Revisá la cuenta en Configuración.")
        if time.monotonic() > limite:
            raise ErrorDeUso("No se pudo iniciar sesión en miBA a tiempo. Revisá la cuenta en Configuración o mirá la ventana de Chrome.")
        p.esperar(1)


def _pide_verificacion(pagina, p: Proceso) -> bool:
    if not pagina.locator(_VERIFICACION).count():
        return False
    if navegador.oculto():
        raise seguro.Frenado("miBA pide un captcha o un código y el bot corre sin ventana: correlo con la ventana visible.")
    return True


def _mensaje_error(pagina) -> str:
    error = pagina.locator(_ERROR)
    for i in range(min(error.count(), 5)):
        texto = " ".join(error.nth(i).inner_text().split())
        if texto:
            return texto[:120].rstrip(".")
    return ""


def elegir_representado(pagina, p: Proceso, recargar: bool = False) -> str:
    """En el menú principal, elige la empresa por la que se opera. Devuelve el texto elegido."""
    texto = reintentar(p, "elegir la empresa", lambda intento: _elegir(pagina, recargar or intento > 1))
    p.anotar(f"Opera por {texto}.", "ok")
    return texto


def _elegir(pagina, recargar: bool) -> str:
    from playwright.sync_api import Error

    if recargar or "menu_principal" not in pagina.url:
        ir(pagina, PORTAL + "menu_principal.php")
    lista = pagina.locator("select#cuit_representado")
    lista.wait_for(state="attached")
    opciones = [(o.get_attribute("value") or "", " ".join(o.inner_text().split())) for o in lista.locator("option").all()]
    _guardar_representados(opciones)
    buscado = ajustes.leer()["representado"].strip()
    if not buscado:
        if len(opciones) == 1:
            return opciones[0][1]
        raise ErrorDeUso("La cuenta miBA representa a varios: poné en Configuración cuál es la empresa (CUIT o nombre). "
                         "Opciones: " + "; ".join(t for _, t in opciones) + ".")
    digitos = arciba.solo_digitos(buscado)
    elegidas = [(v, t) for v, t in opciones
                if (len(digitos) == 11 and digitos in arciba.solo_digitos(t + v)) or (len(digitos) != 11 and buscado.lower() in t.lower())]
    if len(elegidas) != 1:
        que = "ninguna opción" if not elegidas else "más de una opción"
        raise ErrorDeUso(f"«{buscado}» coincide con {que} de «Seleccione un representado»: "
                         + "; ".join(t for _, t in opciones) + ". Corregilo en Configuración.")
    valor, texto = elegidas[0]
    if lista.input_value() != valor:
        lista.select_option(valor)
    for _ in range(3):
        if pagina.wait_for_function(_SERVICIOS, arg=valor).json_value() == "ok":
            return texto
        # Falló solo esa parte: se vuelve a pedir sin recargar toda la página, que es lo que más tarda.
        pagina.wait_for_timeout(1000)
        lista.dispatch_event("change")
    raise Error("no cargaron los servicios de la empresa")


def _guardar_representados(opciones: list[tuple[str, str]]) -> None:
    lista = [{"cuit": arciba.solo_digitos(v) or arciba.solo_digitos(t)[-11:], "nombre": t.split("[")[0].strip()} for v, t in opciones]
    datos = {"actualizado": datetime.now().isoformat(timespec="seconds"), "opciones": lista}
    REPRESENTADOS.write_text(json.dumps(datos, ensure_ascii=False, indent=1), encoding="utf-8")


def representados() -> dict:
    try:
        return json.loads(REPRESENTADOS.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"actualizado": None, "opciones": []}


def probar_ingreso(p: Proceso) -> dict:
    """Entra con la cuenta cargada, guarda una captura de dónde llega y cierra."""
    p.avance("Abrir Chrome", 1, 3)
    with navegador.abrir() as pagina:
        p.avance("Entrar con la cuenta miBA", 2, 3)
        ingresar(pagina, p)
        elegir_representado(pagina, p)
        p.seguir()
        p.avance("Guardar dónde llegó", 3, 3)
        carpeta = navegador.guardar_captura(pagina, "despues-del-ingreso")
        titulo = pagina.title()
        p.anotar(f"Llegó a «{titulo}» ({pagina.url.split('?')[0]}).", "ok")
        p.anotar("Se guardó una captura de la pantalla.")
    return {"pagina": titulo, "captura": str(carpeta)}
