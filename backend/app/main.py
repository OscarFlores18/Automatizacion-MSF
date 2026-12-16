"""API de ARCIBA. Pensada para correr solo en esta PC (127.0.0.1), sin login."""

from __future__ import annotations

import base64
import json
import os
import zipfile
from collections import Counter
from contextlib import asynccontextmanager
from datetime import date, datetime
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote, urlsplit

from fastapi import Depends, FastAPI, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import actualizacion, ajustes, arciba, cuenta, debito_credito, ejecucion, mayor, percepciones, planilla, procesos, retenciones, servicio, version
from .db import Contribuyente, Periodo, Sesion, crear_tablas, sesion
from .excel import armar_a_corregir, armar_excel

LOCALES = ["localhost", "127.0.0.1"]
POR_PAGINA = 50
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@asynccontextmanager
async def inicio(_: FastAPI):
    crear_tablas()
    procesos.marcar_cortados()
    yield


app = FastAPI(title="ARCIBA", lifespan=inicio)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=LOCALES)


@app.middleware("http")
async def solo_esta_pagina(request: Request, siguiente):
    """Sin login, otra web abierta en el navegador no tiene que poder usar la API."""
    origen = request.headers.get("origin")
    if origen and urlsplit(origen).hostname not in LOCALES:
        return JSONResponse({"detail": "Origen no permitido."}, status_code=403)
    return await siguiente(request)


@app.exception_handler(servicio.ErrorDeUso)
async def error_de_uso(_, e: servicio.ErrorDeUso):
    return JSONResponse({"detail": str(e)}, status_code=409)


@app.exception_handler(servicio.NoExiste)
async def no_existe(_, e: servicio.NoExiste):
    return JSONResponse({"detail": str(e)}, status_code=404)


@app.exception_handler(arciba.ArchivoInvalido)
async def archivo_invalido(_, e: arciba.ArchivoInvalido):
    return JSONResponse({"detail": str(e), "detalles": e.detalles}, status_code=422)


BD = Annotated[Session, Depends(sesion)]
Pagina = Annotated[int, Query(ge=1)]


def paginar(filas: list, pagina: int) -> dict:
    desde = (pagina - 1) * POR_PAGINA
    return {"total": len(filas), "por_pagina": POR_PAGINA, "filas": filas[desde : desde + POR_PAGINA]}


@app.get("/api/salud")
def salud():
    return {"ok": True}


@app.get("/api/version")
def ver_version():
    return {"version": version.VERSION, "compilado": version.COMPILADO}


@app.get("/api/actualizacion")
def buscar_actualizacion():
    """¿Hay un release más nuevo en GitHub? Sin internet, dice que no."""
    return actualizacion.buscar()


@app.get("/api/actualizacion/estado")
def estado_actualizacion():
    return actualizacion.estado()


@app.post("/api/actualizacion/instalar")
def instalar_actualizacion():
    p = procesos.actual()
    return actualizacion.instalar(hay_proceso=bool(p and p.estado == "corriendo"))


# --- Configuración: credenciales (para los bots) y ajustes ------------------------------


class DatosCuenta(BaseModel):
    usuario: str = Field(max_length=100)
    clave: str = Field(max_length=200)


class Ajustes(BaseModel):
    pausa_agip_s: float | None = Field(None, ge=0.5, le=60)
    representado: str | None = Field(None, max_length=120)
    navegador_oculto: bool | None = None
    comparar_earciba: bool | None = None
    cuit_agente_arba: str | None = Field(None, max_length=20)
    alicuotas_percepcion_arba: str | None = Field(None, max_length=1000)


@app.exception_handler(cuenta.CuentaInvalida)
async def cuenta_invalida(_, e: cuenta.CuentaInvalida):
    return JSONResponse({"detail": str(e)}, status_code=409)


@app.get("/api/credenciales")
def credenciales():
    return cuenta.todas()


@app.put("/api/credenciales/{sistema}")
def guardar_credencial(sistema: str, datos: DatosCuenta):
    return cuenta.guardar(sistema, datos.usuario, datos.clave)


@app.delete("/api/credenciales/{sistema}")
def borrar_credencial(sistema: str):
    return cuenta.borrar(sistema)


@app.get("/api/ajustes")
def ver_ajustes():
    return ajustes.leer()


@app.put("/api/ajustes")
def guardar_ajustes(datos: Ajustes):
    cambios = datos.model_dump(exclude_none=True)
    if "representado" in cambios:
        cambios["representado"] = " ".join(cambios["representado"].split())
    if "cuit_agente_arba" in cambios:
        cuit = arciba.solo_digitos(cambios["cuit_agente_arba"])
        if cuit and not arciba.cuit_valido(cuit):
            raise servicio.ErrorDeUso("El CUIT del agente de ARBA no es válido: revisá los 11 números.")
        cambios["cuit_agente_arba"] = cuit
    if "alicuotas_percepcion_arba" in cambios:
        lista = percepciones.alicuotas(cambios["alicuotas_percepcion_arba"])
        cambios["alicuotas_percepcion_arba"] = " ".join(f"{a}".replace(".", ",") for a in lista)
    return ajustes.guardar(cambios)


# --- Retenciones de ARBA (quincenales) ------------------------------------------------------


@app.post("/api/retenciones/revisar")
async def revisar_retenciones(request: Request):
    """Lee el TXT y dice de qué quincena es y cuánto da. No guarda nada."""
    return await run_in_threadpool(retenciones.revisar, await request.body())


@app.post("/api/retenciones", status_code=201)
async def generar_retenciones(
    request: Request,
    nombre: str = Query(max_length=200),
    periodo: str = Query(pattern=r"^\d{7}$"),
    lote: int = Query(1, ge=1, le=99),
):
    """Guarda el original, el TXT con el nombre de ARBA, el ZIP y el Excel.

    El cuerpo es el TXT tal cual, o un JSON {"original": texto del TXT, "filas": [...]} con
    las líneas como quedaron en la página (editadas, agregadas o sacadas)."""
    cuerpo = await request.body()
    filas = None
    if request.headers.get("content-type", "").startswith("application/json"):
        try:
            datos = json.loads(cuerpo)
            contenido, filas = datos["original"].encode("utf-8"), datos["filas"]
            if not isinstance(filas, list):
                raise TypeError
        except (ValueError, KeyError, TypeError, AttributeError):
            raise servicio.ErrorDeUso("Faltan el TXT original o las filas.") from None
    else:
        contenido = cuerpo
    cuit = ajustes.leer()["cuit_agente_arba"]
    return await run_in_threadpool(retenciones.generar, contenido, nombre, cuit, periodo, lote, filas)


@app.get("/api/retenciones")
def listar_retenciones():
    return retenciones.listar()


@app.get("/api/retenciones/{periodo}/{carpeta}/{archivo}")
def descargar_retencion(periodo: str, carpeta: str, archivo: str):
    camino = retenciones.ruta(periodo, carpeta, archivo)
    if not camino:
        raise servicio.NoExiste("Ese archivo no existe.")
    return FileResponse(camino, filename=archivo)


# --- Percepciones de ARBA (actividad 7) ------------------------------------------------------------


def _excel(texto: str | None) -> bytes | None:
    """El Excel viaja en base64 dentro del JSON."""
    if not texto:
        return None
    try:
        return base64.b64decode(texto.split(",", 1)[-1], validate=True)
    except ValueError:
        raise servicio.ErrorDeUso("El Excel no llegó bien: volvé a cargarlo.") from None


@app.post("/api/percepciones/revisar")
async def revisar_percepciones(request: Request):
    """Lee el TXT, controla cada línea con el diseño de ARBA y calcula las alícuotas. No guarda nada.
    Con JSON {original, excel}: además corrige la alícuota de cada registro con el Excel."""
    cuerpo = await request.body()
    excel = None
    if request.headers.get("content-type", "").startswith("application/json"):
        try:
            datos = json.loads(cuerpo)
            cuerpo, excel = datos["original"].encode("utf-8"), _excel(datos.get("excel"))
        except (ValueError, KeyError, TypeError, AttributeError):
            raise servicio.ErrorDeUso("Falta el TXT.") from None
    return await run_in_threadpool(percepciones.revisar, cuerpo, ajustes.leer()["alicuotas_percepcion_arba"], excel)


class FilasPercepciones(BaseModel):
    filas: list[dict] = Field(max_length=100_000)
    periodo: str | None = Field(None, pattern=r"^\d{7}$")


@app.post("/api/percepciones/validar")
def validar_percepciones(datos: FilasPercepciones):
    """Las observaciones de cada fila, mientras se edita en la página."""
    return percepciones.validar(datos.filas, datos.periodo, ajustes.leer()["alicuotas_percepcion_arba"])


class GenerarPercepciones(BaseModel):
    original: str = Field(max_length=50_000_000)
    filas: list[dict] | None = Field(None, max_length=100_000)
    excel: str | None = Field(None, max_length=70_000_000)  # base64


@app.post("/api/percepciones", status_code=201)
def generar_percepciones(
    datos: GenerarPercepciones,
    nombre: str = Query(max_length=200),
    periodo: str = Query(pattern=r"^\d{7}$"),
    actividad: str = Query("P7", pattern=r"^[PD]7$"),
    lote: int = Query(1, ge=1, le=99),
):
    """Guarda el original, el TXT con el nombre de ARBA, los ZIP (con y sin hash) y el Excel."""
    a = ajustes.leer()
    return percepciones.generar(datos.original.encode("utf-8"), nombre, a["cuit_agente_arba"], periodo, actividad, lote,
                                datos.filas, a["alicuotas_percepcion_arba"], _excel(datos.excel))


@app.get("/api/percepciones")
def listar_percepciones():
    return percepciones.listar()


@app.get("/api/percepciones/{periodo}/{carpeta}/{archivo}")
def descargar_percepcion(periodo: str, carpeta: str, archivo: str):
    camino = percepciones.ruta(periodo, carpeta, archivo)
    if not camino:
        raise servicio.NoExiste("Ese archivo no existe.")
    return FileResponse(camino, filename=archivo)


@app.post("/api/bots/arba/recorrer", status_code=202)
def recorrer_arba(periodo: str = Query(pattern=r"^\d{7}$")):
    """Muestra en ARBA el recorrido hasta el formulario de la quincena y frena.
    No crea, no inicia, no sube ni modifica nada en ARBA."""
    from .bots import arba

    retenciones.validar_periodo(periodo)
    if not cuenta.leer("arba"):
        raise servicio.ErrorDeUso("Falta la credencial de ARBA: cargala en Configuración.")
    return procesos.iniciar(procesos.GENERAL, arba.titulo(periodo), lambda p: arba.recorrer(p, periodo), "retenciones").a_dict()


@app.post("/api/bots/arba/percepciones", status_code=202)
def recorrer_arba_percepciones(periodo: str = Query(pattern=r"^\d{7}$")):
    """Recorrido hasta el formulario de la actividad 7 (año, mes, quincena): espera 5 segundos y
    frena. No sube ni genera nada en ARBA."""
    from .bots import arba

    percepciones.validar_periodo(periodo)
    if not cuenta.leer("arba"):
        raise servicio.ErrorDeUso("Falta la credencial de ARBA: cargala en Configuración.")
    return procesos.iniciar(procesos.GENERAL, arba.titulo_percepciones(periodo),
                            lambda p: arba.recorrer_percepciones(p, periodo), "percepciones").a_dict()


# --- Débito y Crédito (Xubio + ARCA) -----------------------------------------------------------


class OtroMes(BaseModel):
    periodo: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")


class BancoDeMovimiento(BaseModel):
    fila: int
    banco: str | None = Field(None, max_length=60)


class AsientoRevisado(BaseModel):
    respuesta: Literal["si", "no"]


class Compensacion(BaseModel):
    anticipo: str = Field(min_length=1, max_length=20)
    numero: str = Field(min_length=1, max_length=60)


@app.get("/api/debito-credito")
def listar_debito_credito():
    """Los meses cargados, del más nuevo al más viejo."""
    return debito_credito.historial()


@app.get("/api/debito-credito/{periodo}")
def ver_debito_credito(periodo: str):
    return debito_credito.resumen(periodo)


@app.put("/api/debito-credito/archivos/papel")
async def subir_papeles(nombre: str, request: Request):
    """Los papeles de trabajo: el mes se detecta solo. Devuelve ese mes."""
    contenido = await request.body()
    return await run_in_threadpool(debito_credito.cargar_papel, nombre, contenido)


@app.put("/api/debito-credito/{periodo}/mes")
def cambiar_mes(periodo: str, datos: OtroMes):
    return debito_credito.cambiar_mes(periodo, datos.periodo)


@app.put("/api/debito-credito/{periodo}/archivos/{cual}")
async def subir_debito_credito(periodo: str, cual: Literal["papel"], nombre: str, request: Request):
    """Los papeles de trabajo. El Libro Mayor no se sube: lo trae el bot de Xubio."""
    contenido = await request.body()
    return await run_in_threadpool(debito_credito.cargar, periodo, cual, nombre, contenido)


@app.get("/api/debito-credito/{periodo}/archivos/{cual}")
def bajar_debito_credito(periodo: str, cual: str):
    """mayor, papel, actualizado (los papeles con el mes completo) o comprobante:<banco>."""
    nombre, contenido = debito_credito.archivo(periodo, cual)
    tipo = "application/pdf" if cual.startswith("comprobante:") else XLSX
    return Response(contenido, media_type=tipo, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(nombre)}"})


@app.delete("/api/debito-credito/{periodo}/archivos/{cual}")
def quitar_debito_credito(periodo: str, cual: Literal["mayor", "papel"]):
    """Saca ese Excel del mes (no borra el archivo de la carpeta)."""
    return debito_credito.quitar(periodo, cual)


@app.get("/api/debito-credito/{periodo}/vista/{cual}")
def vista_debito_credito(periodo: str, cual: Literal["mayor", "papel", "actualizado"]):
    """La vista previa de cada archivo, con lo que se usó y lo que se completó en color."""
    return debito_credito.vista(periodo, cual)


@app.put("/api/debito-credito/{periodo}/banco")
def elegir_banco(periodo: str, datos: BancoDeMovimiento):
    return debito_credito.elegir_banco(periodo, datos.fila, datos.banco)


@app.put("/api/debito-credito/{periodo}/asiento")
def revisar_asiento(periodo: str, datos: AsientoRevisado):
    return debito_credito.confirmar_asiento(periodo, datos.respuesta)


@app.put("/api/debito-credito/{periodo}/compensaciones/{banco}")
def registrar_compensacion(periodo: str, banco: str, datos: Compensacion):
    """Solo anota lo que la persona ya hizo en ARCA."""
    return debito_credito.registrar_compensacion(periodo, banco, datos.anticipo, datos.numero)


@app.delete("/api/debito-credito/{periodo}/compensaciones/{banco}")
def sacar_compensacion(periodo: str, banco: str):
    return debito_credito.sacar_compensacion(periodo, banco)


@app.put("/api/debito-credito/{periodo}/compensaciones/{banco}/comprobante")
async def subir_comprobante(periodo: str, banco: str, nombre: str, request: Request):
    contenido = await request.body()
    return await run_in_threadpool(debito_credito.guardar_comprobante, periodo, banco, nombre, contenido)


@app.post("/api/debito-credito/{periodo}/bot/mayor", status_code=202)
def bajar_mayor_xubio(periodo: str):
    """Baja el Libro Mayor de Xubio. Solo lee."""
    from .bots import xubio

    if any(c["hecha"] for c in debito_credito.resumen(periodo)["compensaciones"]):
        raise servicio.ErrorDeUso("Ya hay compensaciones registradas: no se puede cambiar el Libro Mayor.")
    if not cuenta.leer("xubio"):
        raise servicio.ErrorDeUso("Falta la credencial de Xubio: cargala en Credenciales.")
    return procesos.iniciar(procesos.GENERAL, f"{xubio.TITULO} {periodo}", lambda p: xubio.bajar_mayor(p, periodo), "debito-credito").a_dict()


@app.post("/api/debito-credito/{periodo}/bot/asiento", status_code=202)
def controlar_asiento_xubio(periodo: str):
    """Mira en el Libro Mayor de Xubio si las dos cuentas quedaron en cero y se queda en esa pantalla. Solo lee."""
    from .bots import xubio

    if not debito_credito.resumen(periodo)["listo"]:
        raise servicio.ErrorDeUso("Primero resolvé lo que falta en los papeles de trabajo.")
    if not cuenta.leer("xubio"):
        raise servicio.ErrorDeUso("Falta la credencial de Xubio: cargala en Credenciales.")
    return procesos.iniciar(procesos.GENERAL, f"{xubio.TITULO_CONTROL} {periodo}", lambda p: xubio.controlar_asiento(p, periodo), "debito-credito").a_dict()


@app.post("/api/debito-credito/{periodo}/bot/arca", status_code=202)
def abrir_arca(periodo: str):
    """Entra a ARCA y deja abierta «Utilización de Créditos Especiales»: la persona completa y confirma."""
    from .bots import arca

    r = debito_credito.resumen(periodo)
    if not r["listo"] or (r["asiento"]["revision"] or {}).get("respuesta") != "si":
        raise servicio.ErrorDeUso("Antes de compensar confirmá que las dos cuentas quedaron en cero en Xubio.")
    if all(c["hecha"] for c in r["compensaciones"]):
        raise servicio.ErrorDeUso("Las compensaciones de este mes ya están registradas: no las hagas dos veces.")
    if not cuenta.leer("arca"):
        raise servicio.ErrorDeUso("Falta la credencial de ARCA: cargala en Credenciales.")
    return procesos.iniciar(procesos.GENERAL, f"{arca.TITULO} {periodo}", lambda p: arca.compensar(p, periodo), "debito-credito").a_dict()


@app.get("/api/bots/arba/recorridos")
def recorridos_arba():
    """Los recorridos del bot de ARBA, del más nuevo al más viejo (para retomar desde la página)."""
    from .bots import arba

    lista = []
    for p in procesos.historial(procesos.GENERAL):
        if p["titulo"].startswith(arba.titulo("")):
            periodo = p["titulo"].rsplit(" ", 1)[-1]
            ultimo = next((l for l in reversed(p["registro"]) if l["nivel"] in ("error", "aviso", "ok")), None)
            lista.append({"id": p["id"], "periodo": periodo,
                          "periodo_nombre": retenciones.nombre_periodo(periodo) if retenciones.PERIODO_RE.match(periodo) else periodo,
                          "estado": p["estado"], "inicio": p["inicio"], "fin": p["fin"],
                          "llego": any(arba.LLEGO in l["texto"] for l in p["registro"]),
                          "ultimo": ultimo["texto"] if ultimo else ""})
    return lista


# --- Procesos en segundo plano (uno a la vez) -------------------------------------------


@app.exception_handler(procesos.Ocupado)
async def ocupado(_, e: procesos.Ocupado):
    return JSONResponse({"detail": str(e)}, status_code=409)


class Ejecutar(BaseModel):
    # Abrir Chrome y leer e-ARCIBA para comparar (solo lee). Sin cuenta de AGIP se saltea.
    comparar: bool = True


@app.post("/api/periodos/{periodo_id}/procesar", status_code=202)
def procesar(periodo_id: str, s: BD, datos: Ejecutar | None = None):
    """La ejecución completa del período, por etapas (ver ejecucion.py). Nunca presenta."""
    servicio.buscar_periodo(s, periodo_id)
    comparar = (datos or Ejecutar()).comparar
    return procesos.iniciar(periodo_id, "Ejecución completa", lambda p: ejecucion.ejecutar(p, comparar)).a_dict()


@app.get("/api/ejecuciones")
def ejecuciones(limite: int = Query(50, ge=1, le=500)):
    """Las últimas ejecuciones de todos los períodos."""
    return procesos.ejecuciones(limite)


@app.get("/api/ejecuciones/{ejecucion_id}")
def ejecucion_por_id(ejecucion_id: str):
    p = procesos.buscar(ejecucion_id)
    if not p:
        raise servicio.NoExiste("Esa ejecución no existe.")
    return p


# --- Evidencias de los bots (capturas de lo que vio el navegador) -------------------------


@app.get("/api/evidencias")
def evidencias(desde: str | None = None, hasta: str | None = None):
    """Las capturas guardadas por los bots, de la más nueva a la más vieja (opcional: entre dos fechas ISO)."""
    from .bots import navegador

    return navegador.capturas(desde, hasta)


@app.get("/api/evidencias/{carpeta}/{archivo}")
def evidencia(carpeta: str, archivo: str):
    from .bots import navegador

    ruta = navegador.captura(carpeta, archivo)
    if not ruta:
        raise servicio.NoExiste("Esa captura no existe.")
    return FileResponse(ruta, media_type="image/png")


@app.post("/api/detectar-periodo")
async def detectar_periodo(tipo: Literal["P", "R", "RP", "NC", "LM"], request: Request):
    """De qué mes es un archivo (por las fechas de sus líneas). No guarda nada."""
    contenido = await request.body()
    return await run_in_threadpool(servicio.detectar_periodo, contenido, tipo)


@app.post("/api/bots/agip/probar", status_code=202)
def probar_agip():
    """Abre Chrome, entra a AGIP con la cuenta miBA y guarda una captura. No toca nada más."""
    from .bots import miba

    if not cuenta.leer("agip"):
        raise servicio.ErrorDeUso("Falta la cuenta miBA de AGIP: cargala en Configuración.")
    return procesos.iniciar(procesos.GENERAL, "Probar el ingreso a AGIP", miba.probar_ingreso).a_dict()


@app.post("/api/bots/earciba/consultar", status_code=202)
def consultar_earciba():
    """Lee las DDJJ de e-ARCIBA (estado y totales). Solo lee: no crea, no importa, no presenta."""
    from .bots import earciba

    if not cuenta.leer("agip"):
        raise servicio.ErrorDeUso("Falta la cuenta miBA de AGIP: cargala en Configuración.")
    return procesos.iniciar(procesos.GENERAL, "Consultar e-ARCIBA", earciba.consultar).a_dict()


@app.get("/api/periodos/{periodo_id}/earciba")
def periodo_en_earciba(periodo_id: str, s: BD):
    """Lo presentado en e-ARCIBA para el período (según la última consulta) contra lo nuestro."""
    from .bots import earciba

    ev = servicio.evaluar(s, periodo_id)
    t = servicio.totales(ev)
    incluidas = [n for n in ev.notas if n.incluida]
    ddjj, consultado = earciba.del_periodo(periodo_id)
    return {
        "consultado": consultado,
        "ddjj": ddjj,
        "nuestro": {
            "operaciones": len(ev.operaciones),
            "importe_operaciones": t["percepciones"] + t["retenciones"],
            "notas": len(incluidas),
            "importe_notas": t["notas_incluidas"],
            "a_pagar": t["estimado"],
        },
    }


@app.get("/api/representados")
def ver_representados():
    """A quiénes puede representar la cuenta miBA (los lee el bot al entrar)."""
    from .bots import miba

    return miba.representados()


@app.get("/api/bots/procesos")
def procesos_de_bots():
    return procesos.historial(procesos.GENERAL)


@app.get("/api/proceso")
def proceso_actual():
    p = procesos.actual()
    return p.a_dict() if p else None


@app.post("/api/proceso/cancelar")
def cancelar_proceso():
    p = procesos.cancelar()
    return p.a_dict() if p else None


@app.get("/api/periodos/{periodo_id}/procesos")
def historial_procesos(periodo_id: str, s: BD):
    servicio.buscar_periodo(s, periodo_id)
    return procesos.historial(periodo_id)


# --- Períodos ------------------------------------------------------------------------


class NuevoPeriodo(BaseModel):
    anio: int = Field(ge=2022, le=2100)  # el diseño implementado rige desde enero de 2022
    mes: int = Field(ge=1, le=12)


@app.get("/api/periodos")
def periodos(s: BD):
    ids = s.scalars(select(Periodo.id).order_by(Periodo.id.desc())).all()
    return [servicio.resumen(s, periodo_id) for periodo_id in ids]


@app.post("/api/periodos", status_code=201)
def crear_periodo(datos: NuevoPeriodo, s: BD):
    return {"id": servicio.crear_periodo(s, datos.anio, datos.mes)}


@app.put("/api/periodos/{periodo_id}")
def asegurar_periodo(periodo_id: str, s: BD):
    """Crea el período si todavía no existe. Para la ejecución completa."""
    return {"id": servicio.asegurar_periodo(s, periodo_id)}


@app.get("/api/periodos/{periodo_id}")
def periodo(periodo_id: str, s: BD):
    return servicio.resumen(s, periodo_id)


@app.put("/api/periodos/{periodo_id}/archivos/{tipo}")
async def subir(periodo_id: str, tipo: Literal["P", "R", "RP", "NC", "LM"], nombre: str, request: Request):
    """El cuerpo del pedido es el archivo tal cual: Excel o TXT para «P» y «R», TXT para «RP» y «NC»,
    Excel para «LM» (Libro Mayor)."""
    contenido = await request.body()

    def guardar() -> dict:
        with Sesion() as s:
            if tipo == servicio.MAYOR:
                return servicio.cargar_mayor(s, periodo_id, nombre, contenido)
            return servicio.cargar_archivo(s, periodo_id, tipo, nombre, contenido)

    return await run_in_threadpool(guardar)


# --- Libro Mayor de ARCIBA ---------------------------------------------------------------------


@app.get("/api/periodos/{periodo_id}/mayor")
def ver_mayor(periodo_id: str, s: BD, pagina: Pagina = 1, ver: Literal["mes", "todos", "amarillo", "en_txt", "neutralizadas", "sin_txt", "cargos", "distintas"] = "mes"):
    datos = servicio.analizar_mayor(s, periodo_id)
    if datos.get("movimientos") is not None:
        filas = datos.pop("movimientos")
        elegir = {
            "mes": lambda m: m["del_mes"],
            "todos": lambda m: True,
            "amarillo": lambda m: m["amarillo"],
            "en_txt": lambda m: m["en_txt"],
            "neutralizadas": lambda m: m["neutraliza_con"] is not None,
            "sin_txt": lambda m: m["del_mes"] and not m["en_txt"] and not m["amarillo"] and m["tipo"] != "pago",
            "cargos": lambda m: m["del_mes"] and (m["tipo"] in ("nota", "cargo", "pago") or Decimal(m["cargo"]) > 0),
            "distintas": lambda m: (m["neutraliza_con"] is not None) != m["marcado_original"],
        }[ver]
        datos["pagina"] = paginar([m for m in filas if elegir(m)], pagina)
        datos.pop("lineas_en_mayor", None)
    return datos


class PagoMayor(BaseModel):
    fila: int | None = Field(None, ge=0)  # 0 = en este mayor no está el pago


@app.put("/api/periodos/{periodo_id}/mayor/pago", status_code=204)
def elegir_pago_mayor(periodo_id: str, datos: PagoMayor, s: BD):
    servicio.buscar_periodo(s, periodo_id)
    mayor.elegir_pago(periodo_id, datos.fila)


class ColumnasMayor(BaseModel):
    fecha: str = Field(max_length=200)
    cargo: str = Field(max_length=200)
    abono: str = Field(max_length=200)
    descripcion: str | None = Field(None, max_length=200)
    comprobante: str | None = Field(None, max_length=200)
    saldo: str | None = Field(None, max_length=200)


@app.put("/api/mayor/columnas")
def columnas_mayor(datos: ColumnasMayor):
    """Qué título del Excel es cada columna. Vale para todos los meses."""
    elegidas = {k: v.strip() for k, v in datos.model_dump(exclude_none=True).items() if v.strip()}
    if len(set(elegidas.values())) != len(elegidas):
        raise servicio.ErrorDeUso("Elegiste la misma columna para dos cosas distintas.")
    return ajustes.guardar({"columnas_mayor": elegidas})["columnas_mayor"]


@app.get("/api/periodos/{periodo_id}/depuracion")
def ver_depuracion(periodo_id: str, s: BD, pagina: Pagina = 1,
                   ver: Literal["todos", "amarillo", "naranja", "quedan", "mes"] = "mes"):
    """Naranja, amarillo, lo que se saca del TXT y del mayor, y el TXT final (resumido)."""
    datos = servicio.depurar(s, periodo_id)
    elegir = {
        "todos": lambda m: True,
        "mes": lambda m: m["del_mes"],
        "amarillo": lambda m: m["color"] == "amarillo",
        "naranja": lambda m: m["color"] == "naranja",
        "quedan": lambda m: not m["se_saca"] and m["del_mes"],
    }[ver]
    movimientos = datos.pop("mayor")
    del_mes = [m for m in movimientos if m["del_mes"]]
    datos["conteo"] = {
        "registros_txt": len(datos["final_detalle"]) + sum(1 for e in datos["eliminadas"] if e["archivo"] == "RP"),
        "movimientos_mayor": len(del_mes),
        "nc_detectadas": sum(1 for m in del_mes if m["tipo"] != "pago" and Decimal(m["cargo"]) - Decimal(m["abono"]) > 0),
        "neutralizaciones": sum(1 for m in movimientos if m["color"] == "amarillo") // 2,
        "no_encontradas": datos["notas_no_encontradas"]["cantidad"],
    }
    datos["pagina"] = paginar([m for m in movimientos if elegir(m)], pagina)
    datos["impedimentos"] = servicio.impedimentos_depurado(datos)
    datos["lineas_con_error"] = servicio.lineas_con_error(datos)
    datos["descuento"]["propuesta"] = servicio.propuesta_descuento(datos) if datos["descuento"]["diferencia"] != "0.00" else None
    datos["aprobacion"] = servicio.aprobacion(periodo_id, datos)
    datos["revision"] = servicio.revision(periodo_id, {**datos, "mayor": movimientos})
    datos["cambiadas"] = sum(1 for d in datos["final_detalle"] if d["estado"] == "corregido")
    datos.pop("final_rp"), datos.pop("final_nc"), datos.pop("final_detalle"), datos.pop("txt_original")
    datos.pop("iva_movido"), datos.pop("lineas_resueltas")
    return datos


@app.get("/api/periodos/{periodo_id}/depuracion/txt-final")
def ver_txt_final(periodo_id: str, s: BD, pagina: Pagina = 1,
                  filtro: Literal["todas", "corregido", "revisar", "agip", "1", "2", "4"] = "todas",
                  buscar: str = Query("", max_length=60)):
    """El TXT final línea por línea: categoría y código antes y después, por qué cambió y qué dice AGIP."""
    filas = servicio.depurar(s, periodo_id)["final_detalle"]
    if filtro in ("corregido", "revisar"):
        filas = [f for f in filas if f["estado"] == filtro]
    elif filtro == "agip":  # los que ya se buscaron en AGIP
        filas = [f for f in filas if f["agip"] in ("IB", "CM", "RS", "NI")]
    elif filtro != "todas":
        filas = [f for f in filas if f["situacion"] == filtro]
    texto = buscar.strip().lower()
    if texto:
        digitos = "".join(ch for ch in texto if ch.isdigit())
        filas = [f for f in filas if texto in f["razon_social"].lower() or (digitos and digitos in f["documento"])]
    return paginar(filas, pagina)


PasoRevision = Literal["conciliacion", "calculo", "clasificacion", "archivos"]


@app.post("/api/periodos/{periodo_id}/depuracion/revision/{paso}")
def ok_de_paso(periodo_id: str, paso: PasoRevision, s: BD):
    """Una persona revisó el paso y da el OK: se habilita el siguiente. Si cambia algo, deja de valer."""
    return servicio.dar_ok(s, periodo_id, paso)


@app.delete("/api/periodos/{periodo_id}/depuracion/revision/{paso}", status_code=204)
def retirar_ok_de_paso(periodo_id: str, paso: PasoRevision, s: BD):
    servicio.buscar_periodo(s, periodo_id)
    servicio.retirar_ok(periodo_id, paso)


def _excel_de_paso(s, periodo_id: str, paso: str) -> tuple[bytes, str, dict]:
    from .excel import NOMBRES_PASO, excel_paso

    datos = servicio.depurar(s, periodo_id)
    original, _ = servicio.mayor_original(s, periodo_id)
    return excel_paso(paso, original, datos), f"ARCIBA_{NOMBRES_PASO[paso]}_{periodo_id}.xlsx", datos


@app.get("/api/periodos/{periodo_id}/depuracion/excel/{paso}")
def excel_de_paso(periodo_id: str, paso: PasoRevision, s: BD):
    """El Excel de ese paso: hoja «Libro Mayor» con colores y hoja «TXT» (copias: los originales no se tocan)."""
    contenido, nombre, _ = _excel_de_paso(s, periodo_id, paso)
    return Response(contenido, media_type=XLSX, headers={"Content-Disposition": f'attachment; filename="{nombre}"'})


@app.get("/api/periodos/{periodo_id}/depuracion/excel/{paso}/vista")
def vista_excel_de_paso(periodo_id: str, paso: PasoRevision, s: BD):
    """La vista previa de ese Excel: las dos hojas enteras («Libro Mayor» y «TXT»), con sus colores."""
    from .excel import vista_excel

    contenido, nombre, datos = _excel_de_paso(s, periodo_id, paso)
    titulos = [1] if paso == "archivos" else [datos.get("fila_titulos_mayor") or 1, 1]
    return {"nombre": nombre, "hojas": vista_excel(contenido, titulos)}


@app.get("/api/periodos/{periodo_id}/depuracion/txt-final-vista")
def vista_txt_final(periodo_id: str, s: BD):
    """La vista previa del TXT final tal cual se baja: línea por línea, en el orden del archivo, con
    dónde está cada campo y qué línea era en el TXT de SAP."""
    from .excel import _titulo

    datos = servicio.depurar(s, periodo_id)
    archivos = []
    for tipo, clave, nombre in (("RP", "final_rp", f"ARCIBA_RP_{periodo_id}_final.txt"), ("NC", "final_nc", f"ARCIBA_NC_{periodo_id}_final.txt")):
        if tipo == "NC" and not datos[clave]:
            continue
        texto = arciba.armar_archivo([r for _, r in datos[clave]], tipo).decode("utf-8")
        lineas = texto.splitlines()
        campos, desde = [], 0
        for campo, largo in arciba.DISENOS[tipo]:
            campos.append({"titulo": _titulo(campo), "desde": desde, "largo": largo})
            desde += largo
        fecha = "fecha" if tipo == "RP" else "fecha_nc"
        sap = [n for n, _ in sorted(datos[clave], key=lambda x: arciba.a_fecha(x[1][fecha]) or date.max)]  # el orden del TXT final
        archivos.append({"tipo": tipo, "nombre": nombre, "lineas": lineas, "largo": max(map(len, lineas), default=0),
                         "campos": campos, "sap": sap})
    return {"archivos": archivos}


class ResolverLinea(BaseModel):
    clave: str = Field(max_length=200)
    accion: Literal["mover", "dejar"] | None = None  # None = deshacer


@app.put("/api/periodos/{periodo_id}/depuracion/resolver/linea", status_code=204)
def resolver_linea(periodo_id: str, datos: ResolverLinea, s: BD):
    """Qué hacer con una línea con error de formato: pasar el IVA a Otros conceptos o dejarla como está."""
    servicio.resolver_linea(s, periodo_id, datos.clave, datos.accion)


class ResolverDescuento(BaseModel):
    accion: Literal["propuesta", "nada", "actual", "deshacer"]


@app.put("/api/periodos/{periodo_id}/depuracion/resolver/descuento", status_code=204)
def resolver_descuento(periodo_id: str, datos: ResolverDescuento, s: BD):
    """Cómo seguir cuando ninguna combinación de líneas del cliente suma justo las notas de crédito."""
    servicio.resolver_descuento(s, periodo_id, datos.accion)


@app.post("/api/periodos/{periodo_id}/depuracion/aprobar")
def aprobar_depuracion(periodo_id: str, s: BD):
    """Una persona aprueba el TXT final que está viendo. Si después cambia algo, deja de valer."""
    return servicio.aprobar_depurado(s, periodo_id)


@app.delete("/api/periodos/{periodo_id}/depuracion/aprobar", status_code=204)
def retirar_aprobacion(periodo_id: str, s: BD):
    servicio.buscar_periodo(s, periodo_id)
    servicio.retirar_aprobacion(periodo_id)


@app.get("/api/periodos/{periodo_id}/depuracion/archivo/{cual}")
def archivo_depuracion(periodo_id: str, cual: Literal["txt", "txt_nc", "excel_final", "eliminados", "mayor"], s: BD):
    """Cada archivo final por separado. Son copias nuevas: el TXT y el mayor originales no se tocan."""
    from .excel import HOJAS_ELIMINADOS, HOJAS_EXCEL_FINAL, armar_depuracion, mayor_marcado

    datos = servicio.depurar(s, periodo_id)
    if cual == "txt":
        contenido, nombre, tipo = arciba.armar_archivo([r for _, r in datos["final_rp"]], "RP"), f"ARCIBA_RP_{periodo_id}_final.txt", "text/plain"
    elif cual == "txt_nc":
        if not datos["final_nc"]:
            raise servicio.NoExiste("El TXT final no tiene notas de crédito.")
        contenido, nombre, tipo = arciba.armar_archivo([r for _, r in datos["final_nc"]], "NC"), f"ARCIBA_NC_{periodo_id}_final.txt", "text/plain"
    elif cual == "excel_final":
        contenido, nombre, tipo = armar_depuracion(periodo_id, datos, HOJAS_EXCEL_FINAL), f"TXT_final_{periodo_id}.xlsx", XLSX
    elif cual == "eliminados":
        contenido, nombre, tipo = armar_depuracion(periodo_id, datos, HOJAS_ELIMINADOS), f"Eliminados_{periodo_id}.xlsx", XLSX
    else:
        original, _ = servicio.mayor_original(s, periodo_id)
        contenido, nombre, tipo = mayor_marcado(original, datos), f"Libro_Mayor_marcado_{periodo_id}.xlsx", XLSX
    return Response(contenido, media_type=tipo, headers={"Content-Disposition": f'attachment; filename="{nombre}"'})


class Descuento(BaseModel):
    indices: list[int] | None = Field(None, max_length=10_000)  # None = que lo busque solo


@app.put("/api/periodos/{periodo_id}/depuracion/descuento", status_code=204)
def elegir_descuento(periodo_id: str, datos: Descuento, s: BD):
    servicio.buscar_periodo(s, periodo_id)
    mayor.decidir(periodo_id, "descuento", None if datos.indices is None else sorted(set(datos.indices)))


class ClienteDescuento(BaseModel):
    cliente: str = Field(min_length=3, max_length=80)


@app.put("/api/depuracion/cliente")
def cliente_descuento(datos: ClienteDescuento):
    return {"cliente": ajustes.guardar({"cliente_descuento_nc": datos.cliente.strip()})["cliente_descuento_nc"]}


@app.get("/api/periodos/{periodo_id}/depuracion/descargar")
def descargar_depuracion(periodo_id: str, s: BD):
    """Un .zip con el TXT final (RP y NC), el Excel de lo que se sacó y el mayor con colores."""
    from .excel import armar_depuracion

    datos = servicio.depurar(s, periodo_id)
    salida = BytesIO()
    with zipfile.ZipFile(salida, "w", zipfile.ZIP_DEFLATED) as z:
        if datos["final_rp"]:
            z.writestr(f"ARCIBA_RP_{periodo_id}_depurado.txt", arciba.armar_archivo([r for _, r in datos["final_rp"]], "RP"))
        if datos["final_nc"]:
            z.writestr(f"ARCIBA_NC_{periodo_id}_depurado.txt", arciba.armar_archivo([r for _, r in datos["final_nc"]], "NC"))
        z.writestr(f"Depuracion_{periodo_id}.xlsx", armar_depuracion(periodo_id, datos))
    nombre = f'attachment; filename="Depuracion_ARCIBA_{periodo_id}.zip"'
    return Response(salida.getvalue(), media_type="application/zip", headers={"Content-Disposition": nombre})


class CargaEarciba(BaseModel):
    ensayo: bool = True  # el ensayo recorre hasta los botones y no toca nada


@app.post("/api/periodos/{periodo_id}/earciba/cargar", status_code=202)
def cargar_en_earciba(periodo_id: str, datos: CargaEarciba, s: BD):
    """Sube el TXT final a la DDJJ abierta de e-ARCIBA (elimina la carga anterior). Nunca presenta."""
    from .bots import earciba_carga

    if not cuenta.leer("agip"):
        raise servicio.ErrorDeUso("Falta la cuenta miBA de AGIP: cargala en Configuración.")
    if datos.ensayo:
        trabajo = lambda p: earciba_carga.cargar(p, periodo_id, None, True)  # noqa: E731
        return procesos.iniciar(periodo_id, "Ensayo de carga en e-ARCIBA", trabajo).a_dict()
    resultado = servicio.depurar(s, periodo_id)
    motivos = servicio.impedimentos_depurado(resultado)
    if motivos:
        raise servicio.ErrorDeUso("Todavía no se puede subir el TXT final: " + " ".join(motivos))
    ap = servicio.aprobacion(periodo_id, resultado)
    if not ap["aprobada"]:
        raise servicio.ErrorDeUso("Falta que una persona apruebe el TXT final (paso Aprobación).")
    if not ap["vigente"]:
        raise servicio.ErrorDeUso("El TXT final cambió después de la aprobación: revisalo y aprobalo de nuevo.")
    # «Eliminar» de e-ARCIBA borra la DDJJ entera y no solo la carga, y la pantalla de importación
    # todavía no se vio. Hasta que el bot cree y controle su propia DDJJ, el TXT lo sube una persona.
    raise servicio.ErrorDeUso("La carga automática está apagada: en e-ARCIBA, «Eliminar» borra la declaración entera y no solo la carga. "
                              "Bajá el TXT final y subilo a mano.")


class ConsultaEarciba(BaseModel):
    aunque_haya_ddjj: bool = False  # la persona confirmó agregar otra DDJJ en un período que ya tiene una
    de_nuevo: bool = False  # además de los pendientes, volver a buscar los que el bot ya había buscado


@app.post("/api/periodos/{periodo_id}/earciba/consultar-cuit", status_code=202)
def consultar_cuit_en_earciba(periodo_id: str, datos: ConsultaEarciba, s: BD):
    """El bot busca en AGIP los CUIT que figuran como 1 y los corrige. Al final elimina la carga de
    Retenciones/Percepciones que hizo para consultar."""
    from .bots import earciba_consulta

    if not cuenta.leer("agip"):
        raise servicio.ErrorDeUso("Falta la cuenta miBA de AGIP: cargala en Configuración.")
    dep = servicio.depurar(s, periodo_id)
    # Lo que corrigió una persona a mano no se vuelve a buscar: no se le pisa su decisión.
    buscar = dep["a_verificar"] + (dep["ya_buscados"] if datos.de_nuevo else [])
    cuits = [{"documento": v["documento"], "razon_social": v["razon_social"]} for v in buscar]
    if not cuits:
        raise servicio.ErrorDeUso("No hay CUIT con categoría 1 para buscar en AGIP.")
    trabajo = lambda p: earciba_consulta.consultar(p, periodo_id, cuits, datos.aunque_haya_ddjj)  # noqa: E731
    return procesos.iniciar(periodo_id, "Consulta de CUIT en e-ARCIBA", trabajo).a_dict()


@app.get("/api/periodos/{periodo_id}/txt")
def ver_txt(
    periodo_id: str,
    s: BD,
    pagina: Pagina = 1,
    archivo: Literal["RP", "NC"] = "RP",
    buscar: str = "",
    cruce: Literal["todos", "en_mayor", "sin_mayor"] = "todos",
):
    """El TXT separado en columnas (ya corregido), con la marca de si aparece en el Libro Mayor."""
    ev = servicio.evaluar(s, periodo_id)
    en_mayor = servicio.lineas_en_mayor(s, periodo_id)
    if archivo == "RP":
        filas = [{"linea": linea, "registro": r} for linea, r in ev.operaciones]
    else:
        filas = [{"linea": n.linea, "registro": n.registro, "incluida": n.incluida} for n in ev.notas]
    for f in filas:
        f["en_mayor"] = None if en_mayor is None else (archivo, f["linea"]) in en_mayor
    buscar = buscar.strip().lower()
    if buscar:
        filas = [f for f in filas if any(buscar in v.lower() for v in f["registro"].values())]
    if cruce != "todos" and en_mayor is not None:
        filas = [f for f in filas if f["en_mayor"] == (cruce == "en_mayor")]
    return {"hay_mayor": en_mayor is not None, **paginar(filas, pagina)}


@app.get("/api/plantillas/{tipo}")
def plantilla(tipo: Literal["P", "R"]):
    nombre = f"Plantilla_{planilla.NOMBRES[planilla.OPERACIONES[tipo]]}.xlsx"
    return Response(planilla.plantilla(planilla.OPERACIONES[tipo]), media_type=XLSX,
                    headers={"Content-Disposition": f'attachment; filename="{nombre}"'})


@app.get("/api/periodos/{periodo_id}/problemas")
def problemas(
    periodo_id: str,
    s: BD,
    pagina: Pagina = 1,
    nivel: Literal["todos", "error", "aviso"] = "todos",
    tipo: str = "todos",
    archivo: Literal["todos", "P", "R", "NC"] = "todos",
    buscar: str = "",
):
    lista = servicio.evaluar(s, periodo_id).problemas
    buscar = buscar.strip().lower()
    elegidos = [
        p for p in lista
        if (nivel == "todos" or p["nivel"] == nivel)
        and (tipo == "todos" or p["tipo"] == tipo)
        and (archivo == "todos" or p["archivo"] == archivo)
        and (not buscar or buscar in f"{p['documento']} {p['comprobante']} {p['mensaje']}".lower())
    ]
    resultado = paginar(elegidos, pagina)
    resultado["por_tipo"] = dict(Counter(p["tipo"] for p in lista))
    resultado["por_nivel"] = dict(Counter(p["nivel"] for p in lista))
    resultado["errores_por_tipo"] = dict(Counter(p["tipo"] for p in lista if p["nivel"] == "error"))
    resultado["tipos"] = servicio.TIPOS_DE_PROBLEMA
    return resultado


# --- Notas de crédito ------------------------------------------------------------------


class Decision(BaseModel):
    ids: list[int] = Field(min_length=1)
    decision: Literal["incluir", "excluir"] | None
    nota: str = Field("", max_length=300)


def _ver_nota(n: servicio.NotaCredito) -> dict:
    campos = ("nro_nc", "fecha_nc", "documento", "letra", "nro_comprobante", "fecha")
    return {
        "id": n.id, "linea": n.linea, "estado": n.estado, "detalle": n.detalle,
        "decision": n.decision, "nota": n.nota, "incluida": n.incluida,
        "antiguedad": n.antiguedad, "periodo_factura": n.periodo_factura,
        **{c: n.registro[c] for c in campos},
        "a_deducir": str(arciba.a_importe(n.registro["a_deducir"]) or 0),
    }


@app.get("/api/periodos/{periodo_id}/notas")
def notas(
    periodo_id: str,
    s: BD,
    filtro: Literal["todas", "pendientes", "no_encontradas", "conciliadas", "parciales", "sin_conciliar", "antiguas"] = "todas",
    pagina: Pagina = 1,
    buscar: str = "",
):
    buscar = "".join(buscar.split()).lower()
    elegidas = [
        n
        for n in servicio.evaluar(s, periodo_id).notas
        if (filtro == "todas"
            or (filtro == "pendientes" and n.incluida is None)
            or (filtro == "no_encontradas" and n.estado != servicio.ENCONTRADA)
            or (filtro == "conciliadas" and n.estado == servicio.ENCONTRADA)
            or (filtro == "parciales" and n.estado == servicio.CON_DIFERENCIAS)
            or (filtro == "sin_conciliar" and n.estado == servicio.NO_ENCONTRADA)
            or (filtro == "antiguas" and n.antiguedad == servicio.ANTIGUA))
        and (not buscar or buscar in f"{n.registro['documento']}{n.registro['nro_nc']}{n.registro['nro_comprobante']}".lower()
             or buscar.lstrip("0") in n.registro["nro_comprobante"].lstrip("0"))
    ]
    resultado = paginar(elegidas, pagina)
    nombres = servicio.contribuyentes_de(s, {n.registro["documento"] for n in resultado["filas"]})
    resultado["filas"] = [
        _ver_nota(n) | {"razon_social": (nombres[n.registro["documento"]].razon_social if n.registro["documento"] in nombres else "")}
        for n in resultado["filas"]
    ]
    return resultado


@app.post("/api/periodos/{periodo_id}/notas/decision", status_code=204)
def decidir(periodo_id: str, datos: Decision, s: BD):
    servicio.decidir_notas(s, periodo_id, datos.ids, datos.decision, datos.nota)


# --- Contribuyentes ---------------------------------------------------------------------


class DatosContribuyente(BaseModel):
    situacion: Literal["1", "2", "4", "5"]
    inscripcion: str | None = Field(None, max_length=20)
    fuente: str | None = Field(None, max_length=120)  # dónde se verificó (ej.: padrón de AGIP)
    motivo: str | None = Field(None, max_length=300)
    consultado: date | None = None  # cuándo se consultó en esa fuente


def _ver_contribuyente(c: Contribuyente) -> dict:
    campos = ("documento", "razon_social", "situacion", "inscripcion", "verificado",
              "fuente", "responsable", "consultado", "modificado")
    return {campo: getattr(c, campo) for campo in campos}


@app.get("/api/contribuyentes")
def contribuyentes(
    s: BD,
    filtro: Literal["todos", "incompletos", "sin_verificar"] = "todos",
    buscar: str = "",
    pagina: Pagina = 1,
):
    consulta = select(Contribuyente)
    if filtro == "incompletos":
        consulta = consulta.where(or_(Contribuyente.situacion.is_(None), Contribuyente.inscripcion.is_(None)))
    elif filtro == "sin_verificar":
        consulta = consulta.where(Contribuyente.verificado.is_(None))
    if texto := buscar.strip():
        consulta = consulta.where(
            or_(
                Contribuyente.documento.contains(texto.replace("-", ""), autoescape=True),
                Contribuyente.razon_social.icontains(texto, autoescape=True),
            )
        )
    total = s.scalar(select(func.count()).select_from(consulta.subquery()))
    orden = consulta.order_by(Contribuyente.razon_social, Contribuyente.documento)
    filas = s.scalars(orden.offset((pagina - 1) * POR_PAGINA).limit(POR_PAGINA))
    return {"total": total, "por_pagina": POR_PAGINA, "filas": [_ver_contribuyente(c) for c in filas]}


@app.put("/api/contribuyentes/{documento}")
def verificar(documento: str, datos: DatosContribuyente, s: BD):
    consultado = datetime.combine(datos.consultado, datetime.min.time()) if datos.consultado else None
    return _ver_contribuyente(servicio.verificar_contribuyente(
        s, documento, datos.situacion, datos.inscripcion, datos.fuente, datos.motivo, consultado))


@app.get("/api/contribuyentes/{documento}/historial")
def historial_contribuyente(documento: str, s: BD):
    return servicio.historial_contribuyente(s, documento)


# --- Excel y generación ------------------------------------------------------------------


@app.get("/api/periodos/{periodo_id}/excel")
def excel(periodo_id: str, s: BD):
    ev = servicio.evaluar(s, periodo_id)
    contenido = armar_excel(periodo_id, ev, servicio.contribuyentes_de(s, ev.documentos), servicio.analizar_mayor(s, periodo_id))
    nombre = f'attachment; filename="Revision_{periodo_id}.xlsx"'
    return Response(contenido, media_type=XLSX, headers={"Content-Disposition": nombre})


@app.get("/api/periodos/{periodo_id}/clientes-a-corregir")
def clientes_a_corregir(periodo_id: str, s: BD):
    """El listado para que San Fernando corrija sus datos maestros en SAP (nosotros no los tocamos)."""
    ev = servicio.evaluar(s, periodo_id)
    filas = servicio.clientes_a_corregir(ev, servicio.contribuyentes_de(s, ev.documentos))
    nombre = f'attachment; filename="Clientes_a_corregir_{periodo_id}.xlsx"'
    return Response(armar_a_corregir(filas), media_type=XLSX, headers={"Content-Disposition": nombre})


@app.get("/api/periodos/{periodo_id}/cambios")
def cambios(periodo_id: str, s: BD, pagina: Pagina = 1, buscar: str = ""):
    """Cada campo del TXT que se corrige al generar: valor original, corregido y motivo."""
    lista = servicio.evaluar(s, periodo_id).cambios
    buscar = "".join(buscar.split()).lower()
    elegidos = [c for c in lista if not buscar or buscar in f"{c['documento']}{c['comprobante']}".replace(" ", "").lower()]
    resultado = paginar(elegidos, pagina)
    resultado["por_motivo"] = dict(Counter(c["motivo"].split(" (")[0].split(":")[0] for c in lista))
    return resultado


@app.get("/api/periodos/{periodo_id}/originales/{archivo_id}")
def descargar_original(periodo_id: str, archivo_id: int, s: BD):
    ruta, nombre = servicio.original(s, periodo_id, archivo_id)
    return FileResponse(ruta, filename=nombre)


@app.post("/api/periodos/{periodo_id}/generar", status_code=201)
def generar(periodo_id: str, s: BD):
    carpeta = servicio.generar(s, periodo_id)
    manifiesto = servicio.leer_manifiesto(periodo_id, carpeta) or {}
    return {"carpeta": carpeta, "bloqueado": manifiesto.get("bloqueado", False), "control": manifiesto.get("control", [])}


@app.get("/api/periodos/{periodo_id}/salidas")
def salidas(periodo_id: str, s: BD):
    servicio.buscar_periodo(s, periodo_id)
    return servicio.listar_salidas(periodo_id)


@app.get("/api/periodos/{periodo_id}/salidas/{carpeta}/{archivo}")
def descargar(periodo_id: str, carpeta: str, archivo: str, s: BD):
    servicio.buscar_periodo(s, periodo_id)
    # Solo lo que está en el listado: así no hay forma de pedir otra ruta.
    if not any(x["carpeta"] == carpeta and archivo in x["archivos"] for x in servicio.listar_salidas(periodo_id)):
        raise servicio.NoExiste("Ese archivo no existe.")
    return FileResponse(servicio.carpeta_salidas(periodo_id) / carpeta / archivo, filename=archivo)


# --- Página (solo en la app de escritorio) ------------------------------------------------------
# desktop.py sirve el build de Angular desde acá, en la misma dirección que la API.
# En desarrollo la página la sirve `ng serve` y esto no se activa.
_PAGINA = os.environ.get("ARCIBA_PAGINA")
if _PAGINA:
    _raiz_pagina = Path(_PAGINA).resolve()

    @app.get("/{ruta:path}", include_in_schema=False)
    def pagina(ruta: str):
        if ruta.startswith("api/"):
            raise servicio.NoExiste("Esa dirección de la API no existe.")
        archivo = (_raiz_pagina / ruta).resolve()
        if ruta and archivo.is_file() and archivo.is_relative_to(_raiz_pagina):
            return FileResponse(archivo)
        # Las rutas de Angular (/periodo/2026-10, /contribuyentes) son la misma página.
        return FileResponse(_raiz_pagina / "index.html", headers={"Cache-Control": "no-cache"})
