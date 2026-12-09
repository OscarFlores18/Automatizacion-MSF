"""API de ARCIBA. Pensada para correr solo en esta PC (127.0.0.1), sin login."""

from __future__ import annotations

import os
from collections import Counter
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import ajustes, arciba, cuenta, ejecucion, planilla, procesos, servicio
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


# --- Configuración: credenciales (para los bots) y ajustes ------------------------------


class DatosCuenta(BaseModel):
    usuario: str = Field(max_length=100)
    clave: str = Field(max_length=200)


class Ajustes(BaseModel):
    pausa_agip_s: float | None = Field(None, ge=0.5, le=60)
    representado: str | None = Field(None, max_length=120)
    navegador_oculto: bool | None = None
    comparar_earciba: bool | None = None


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
    return ajustes.guardar(cambios)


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
async def detectar_periodo(tipo: Literal["P", "R", "RP", "NC"], request: Request):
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
async def subir(periodo_id: str, tipo: Literal["P", "R", "RP", "NC"], nombre: str, request: Request):
    """El cuerpo del pedido es el archivo tal cual: Excel o TXT para «P» y «R», TXT para el resto."""
    contenido = await request.body()

    def guardar() -> dict:
        with Sesion() as s:
            return servicio.cargar_archivo(s, periodo_id, tipo, nombre, contenido)

    return await run_in_threadpool(guardar)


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
        **{c: n.registro[c] for c in campos},
        "a_deducir": str(arciba.a_importe(n.registro["a_deducir"]) or 0),
    }


@app.get("/api/periodos/{periodo_id}/notas")
def notas(
    periodo_id: str,
    s: BD,
    filtro: Literal["todas", "pendientes", "no_encontradas", "conciliadas", "parciales", "sin_conciliar"] = "todas",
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
            or (filtro == "sin_conciliar" and n.estado == servicio.NO_ENCONTRADA))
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


def _ver_contribuyente(c: Contribuyente) -> dict:
    campos = ("documento", "razon_social", "situacion", "inscripcion", "verificado")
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
    return _ver_contribuyente(servicio.verificar_contribuyente(s, documento, datos.situacion, datos.inscripcion))


# --- Excel y generación ------------------------------------------------------------------


@app.get("/api/periodos/{periodo_id}/excel")
def excel(periodo_id: str, s: BD):
    ev = servicio.evaluar(s, periodo_id)
    contenido = armar_excel(periodo_id, ev, servicio.contribuyentes_de(s, ev.documentos))
    nombre = f'attachment; filename="Revision_{periodo_id}.xlsx"'
    return Response(contenido, media_type=XLSX, headers={"Content-Disposition": nombre})


@app.get("/api/periodos/{periodo_id}/clientes-a-corregir")
def clientes_a_corregir(periodo_id: str, s: BD):
    """El listado para que San Fernando corrija sus datos maestros en SAP (nosotros no los tocamos)."""
    ev = servicio.evaluar(s, periodo_id)
    filas = servicio.clientes_a_corregir(ev, servicio.contribuyentes_de(s, ev.documentos))
    nombre = f'attachment; filename="Clientes_a_corregir_{periodo_id}.xlsx"'
    return Response(armar_a_corregir(filas), media_type=XLSX, headers={"Content-Disposition": nombre})


@app.post("/api/periodos/{periodo_id}/generar", status_code=201)
def generar(periodo_id: str, s: BD):
    return {"carpeta": servicio.generar(s, periodo_id)}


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
