"""API de ARCIBA. Pensada para correr solo en esta PC (127.0.0.1), sin login."""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import arciba, cuenta, planilla, servicio
from .db import Contribuyente, Periodo, Sesion, crear_tablas, sesion
from .excel import armar_excel

LOCALES = ["localhost", "127.0.0.1"]
POR_PAGINA = 50
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@asynccontextmanager
async def inicio(_: FastAPI):
    crear_tablas()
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


# --- Cuenta de AGIP (para el bot) -------------------------------------------------------


class DatosCuenta(BaseModel):
    cuit: str = Field(max_length=20)
    clave: str = Field(max_length=200)


@app.exception_handler(cuenta.CuentaInvalida)
async def cuenta_invalida(_, e: cuenta.CuentaInvalida):
    return JSONResponse({"detail": str(e)}, status_code=409)


@app.get("/api/cuenta")
def ver_cuenta():
    return cuenta.estado()


@app.put("/api/cuenta")
def guardar_cuenta(datos: DatosCuenta):
    return cuenta.guardar(datos.cuit, datos.clave)


@app.delete("/api/cuenta")
def borrar_cuenta():
    return cuenta.borrar()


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
def problemas(periodo_id: str, s: BD, pagina: Pagina = 1):
    return paginar(servicio.evaluar(s, periodo_id).problemas, pagina)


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
    filtro: Literal["todas", "pendientes", "no_encontradas"] = "todas",
    pagina: Pagina = 1,
):
    elegidas = [
        n
        for n in servicio.evaluar(s, periodo_id).notas
        if filtro == "todas"
        or (filtro == "pendientes" and n.incluida is None)
        or (filtro == "no_encontradas" and n.estado != servicio.ENCONTRADA)
    ]
    resultado = paginar(elegidas, pagina)
    resultado["filas"] = [_ver_nota(n) for n in resultado["filas"]]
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
