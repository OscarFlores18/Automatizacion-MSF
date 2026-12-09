"""Reglas del período: carga, contribuyentes, cruce de NC, totales y generación."""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from threading import RLock

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from . import arciba, planilla
from .arciba import Problema, Registro
from .db import DATOS, Archivo, Contribuyente, Operacion, Periodo

ENCONTRADA, CON_DIFERENCIAS, NO_ENCONTRADA = "encontrada", "con_diferencias", "no_encontrada"
TIPOS_RP = ("RP", "P", "R")  # archivos que traen percepciones o retenciones
LOTE = 500  # SQLite limita la cantidad de parámetros por consulta


class ErrorDeUso(Exception):
    """Algo que el usuario puede corregir; el mensaje se muestra tal cual."""


class NoExiste(Exception):
    pass


@dataclass
class NotaCredito:
    id: int
    linea: int
    registro: Registro
    estado: str
    detalle: str
    decision: str | None
    nota: str | None

    @property
    def incluida(self) -> bool | None:
        """True/False si ya está resuelto; None si falta que alguien decida."""
        if self.decision:
            return self.decision == "incluir"
        return True if self.estado == ENCONTRADA else None


@dataclass
class Evaluacion:
    operaciones: list[tuple[int, Registro]] = field(default_factory=list)  # (línea, registro corregido)
    notas: list[NotaCredito] = field(default_factory=list)
    problemas: list[dict] = field(default_factory=list)
    documentos: set[str] = field(default_factory=set)
    reemplazos: int = 0
    # Lo que vino del archivo (SAP) para cada CUIT con datos que no coinciden o sin verificar.
    del_archivo: dict[str, dict] = field(default_factory=dict)

    @property
    def errores(self) -> int:
        return sum(p["nivel"] == "error" for p in self.problemas)

    @property
    def pendientes(self) -> int:
        return sum(n.incluida is None for n in self.notas)


# Evaluar un archivo grande tarda; el resultado vale hasta el próximo cambio.
# El candado también evita que dos pedidos simultáneos guarden a la vez.
candado = RLock()
_cache: dict[str, Evaluacion] = {}


def _guardar(s: Session) -> None:
    s.commit()
    _cache.clear()


def _por_lotes(valores) -> list[list]:
    lista = list(valores)
    return [lista[i : i + LOTE] for i in range(0, len(lista), LOTE)]


# --- Períodos y archivos -----------------------------------------------------------------


def buscar_periodo(s: Session, periodo_id: str) -> Periodo:
    periodo = s.get(Periodo, periodo_id)
    if not periodo:
        raise NoExiste("Ese período no existe.")
    return periodo


def crear_periodo(s: Session, anio: int, mes: int) -> str:
    periodo_id = f"{anio:04d}-{mes:02d}"
    with candado:
        if s.get(Periodo, periodo_id):
            raise ErrorDeUso("Ese período ya existe.")
        s.add(Periodo(id=periodo_id))
        _guardar(s)
    return periodo_id


def asegurar_periodo(s: Session, periodo_id: str) -> str:
    """Crea el período si no existe (para la ejecución completa, que no pide crearlo antes)."""
    m = re.fullmatch(r"(\d{4})-(\d{2})", periodo_id)
    if not m or not 1 <= int(m[2]) <= 12:
        raise ErrorDeUso("El período tiene que ser AAAA-MM.")
    if int(m[1]) < 2022:
        raise ErrorDeUso("El diseño de registro implementado rige desde enero de 2022.")
    if periodo_id > f"{datetime.now():%Y-%m}":
        raise ErrorDeUso("No se puede procesar un período futuro.")
    with candado:
        if not s.get(Periodo, periodo_id):
            s.add(Periodo(id=periodo_id))
            _guardar(s)
    return periodo_id


def detectar_periodo(contenido: bytes, tipo: str) -> dict:
    """De qué mes es un archivo, según las fechas de sus líneas. No guarda nada.

    Si trae fechas de más de un mes, se devuelven todos: decide la persona.
    """
    lineas, _ = _lineas_de(contenido, tipo)
    campo = "fecha_nc" if tipo == "NC" else "fecha"
    meses: Counter[str] = Counter()
    sin_fecha = 0
    for _, texto in lineas:
        fecha = arciba.separar(texto, "NC" if tipo == "NC" else "RP")[campo]
        if arciba.a_fecha(fecha):
            meses[f"{fecha[6:]}-{fecha[3:5]}"] += 1
        else:
            sin_fecha += 1
    return {
        "lineas": len(lineas),
        "periodo": meses.most_common(1)[0][0] if meses else None,
        "meses": [{"periodo": m, "lineas": n} for m, n in sorted(meses.items())],
        "sin_fecha": sin_fecha,
    }


def _lineas_de(contenido: bytes, tipo: str) -> tuple[list[tuple[int, str]], int]:
    """(líneas AGIP, cuántas se dejaron de lado por ser del otro tipo de operación)."""
    if tipo in ("RP", "NC"):
        return arciba.leer_lineas(contenido, tipo), 0
    operacion = planilla.OPERACIONES[tipo]
    if planilla.es_excel(contenido):
        return planilla.leer(contenido, operacion), 0
    # Un TXT de AGIP trae las dos cosas juntas: de este cuadro solo se toma lo suyo.
    todas = arciba.leer_lineas(contenido, "RP")
    propias = [(n, texto) for n, texto in todas if texto[0] == operacion]
    if not propias:
        raise arciba.ArchivoInvalido(f"El TXT no tiene {planilla.NOMBRES[operacion]}.")
    return propias, len(todas) - len(propias)


def cargar_archivo(s: Session, periodo_id: str, tipo: str, nombre: str, contenido: bytes) -> dict:
    """Guarda el original y reemplaza lo cargado antes de ese tipo en el período.

    ``tipo``: «P» o «R» (Excel o TXT de percepciones o de retenciones), «RP» (TXT con las
    dos cosas) o «NC». Percepciones y retenciones terminan siempre como líneas «RP».
    """
    buscar_periodo(s, periodo_id)
    lineas, ignoradas = _lineas_de(contenido, tipo)
    registros = [(n, texto, arciba.separar(texto, "RP" if tipo != "NC" else "NC")) for n, texto in lineas]

    nombre = re.sub(r"[^\w.\- ]", "_", Path(nombre).name)[-120:] or "archivo.txt"
    carpeta = DATOS / "originales" / periodo_id
    carpeta.mkdir(parents=True, exist_ok=True)
    (carpeta / f"{datetime.now():%Y-%m-%d_%H%M%S_%f}_{tipo}_{nombre}").write_bytes(contenido)

    with candado:
        del_periodo = select(Archivo.id).where(Archivo.periodo_id == periodo_id)
        if tipo == "NC":
            s.execute(delete(Operacion).where(Operacion.archivo_id.in_(del_periodo.where(Archivo.tipo == "NC"))))
        else:
            reemplazadas = delete(Operacion).where(
                Operacion.archivo_id.in_(del_periodo.where(Archivo.tipo.in_(TIPOS_RP))), Operacion.tipo == "RP"
            )
            if tipo != "RP":
                reemplazadas = reemplazadas.where(Operacion.texto.startswith(planilla.OPERACIONES[tipo]))
            s.execute(reemplazadas)
        # Un archivo que se quedó sin líneas ya no está cargado.
        for vacio in s.scalars(
            select(Archivo).where(
                Archivo.periodo_id == periodo_id,
                ~select(Operacion.id).where(Operacion.archivo_id == Archivo.id).exists(),
            )
        ).all():
            s.delete(vacio)
        archivo = Archivo(periodo_id=periodo_id, tipo=tipo, nombre=nombre)
        s.add(archivo)
        s.flush()
        s.execute(
            insert(Operacion),
            [
                {"archivo_id": archivo.id, "tipo": "NC" if tipo == "NC" else "RP", "linea": numero, "texto": texto,
                 "clave": arciba.clave_comprobante(r)}
                for numero, texto, r in registros
            ],
        )
        if tipo != "NC":
            _registrar_contribuyentes(s, [r for _, _, r in registros])
        _guardar(s)
    return {"lineas": len(registros), "ignoradas": ignoradas}


# --- Contribuyentes ------------------------------------------------------------------------


def contribuyentes_de(s: Session, documentos) -> dict[str, Contribuyente]:
    encontrados: dict[str, Contribuyente] = {}
    for lote in _por_lotes(documentos):
        for c in s.scalars(select(Contribuyente).where(Contribuyente.documento.in_(lote))):
            encontrados[c.documento] = c
    return encontrados


def _registrar_contribuyentes(s: Session, registros: list[Registro]) -> None:
    """Toma del archivo lo que sirva. Nunca pisa lo que una persona ya verificó."""
    por_documento: dict[str, list[Registro]] = defaultdict(list)
    for r in registros:
        por_documento[r["documento"]].append(r)
    existentes = contribuyentes_de(s, por_documento)

    for documento, suyos in por_documento.items():
        c = existentes.get(documento)
        if c is None:
            c = Contribuyente(documento=documento)
            s.add(c)
        c.razon_social = suyos[-1]["razon_social"].strip() or c.razon_social or ""
        if c.verificado:
            continue
        situaciones = {arciba.situacion_real(r["situacion_ib"], r["inscripcion_ib"]) for r in suyos}
        situacion = situaciones.pop() if len(situaciones) == 1 else None
        if situacion not in (arciba.LOCAL, arciba.CONVENIO, arciba.NO_INSCRIPTO, arciba.REG_SIMPLIFICADO):
            situacion = None  # código raro o contradictorio: lo define una persona
        numeros = {arciba.inscripcion_para(situacion, documento, r["inscripcion_ib"]) for r in suyos} - {None}
        if len(numeros) == 1:
            inscripcion = numeros.pop()
        elif not numeros and c.situacion == situacion:
            inscripcion = c.inscripcion  # este archivo no lo trae, pero ya lo conocíamos
        else:
            inscripcion = None
        c.situacion, c.inscripcion = situacion, inscripcion


def verificar_contribuyente(s: Session, documento: str, situacion: str, inscripcion: str | None) -> Contribuyente:
    with candado:
        c = s.get(Contribuyente, documento)
        if not c:
            raise NoExiste("Ese contribuyente no existe.")
        situacion = arciba.situacion_real(situacion, inscripcion)
        numero = arciba.inscripcion_para(situacion, documento, inscripcion)
        if numero is None:
            raise ErrorDeUso(
                "El número de inscripción local lleva 10 dígitos (o el CUIT, si en AGIP figura como RS)."
                if situacion == arciba.LOCAL
                else "El CUIT no es válido, así que no se puede usar como inscripción."
            )
        c.situacion, c.inscripcion, c.verificado = situacion, numero, datetime.now()
        _guardar(s)
        return c


# --- Evaluación ------------------------------------------------------------------------------


def _operaciones(s: Session, periodo_id: str, tipo: str):
    return s.execute(
        select(Operacion.id, Operacion.linea, Operacion.texto, Operacion.decision, Operacion.nota)
        .join(Archivo, Archivo.id == Operacion.archivo_id)
        .where(Archivo.periodo_id == periodo_id, Operacion.tipo == tipo)
        .order_by(Operacion.archivo_id, Operacion.linea)
    ).all()


def evaluar(s: Session, periodo_id: str) -> Evaluacion:
    buscar_periodo(s, periodo_id)
    with candado:
        if periodo_id not in _cache:
            _cache[periodo_id] = _evaluar(s, periodo_id)
        return _cache[periodo_id]


def _evaluar(s: Session, periodo_id: str) -> Evaluacion:
    ev = Evaluacion()

    def anotar(archivo: str, linea: int, r: Registro, problemas: list[Problema]) -> None:
        if archivo == "NC":
            comprobante, importe = r["nro_nc"].lstrip("0") or "0", r["a_deducir"]
        else:
            comprobante, importe = f"{r['letra']} {r['nro_comprobante'].lstrip('0') or '0'}", r["total"]
        valor = arciba.a_importe(importe)
        for p in problemas:
            tipo = tipo_de_problema(p.campo)
            ev.problemas.append(
                {"archivo": archivo, "linea": linea, "documento": r["documento"], "comprobante": comprobante,
                 "importe": str(valor) if valor is not None else None,
                 "nivel": p.nivel, "campo": p.campo, "tipo": tipo, "mensaje": p.mensaje,
                 "recomendacion": recomendacion(tipo, p.nivel, p.campo)}
            )

    # Percepciones y retenciones: se corrige la identificación y después se valida.
    filas = [(f.linea, arciba.separar(f.texto, "RP")) for f in _operaciones(s, periodo_id, "RP")]
    ev.documentos = {r["documento"] for _, r in filas}
    contribuyentes = contribuyentes_de(s, ev.documentos)
    vistas: Counter[str] = Counter()
    for linea, r in filas:
        c = contribuyentes.get(r["documento"])
        original = {"situacion": r["situacion_ib"], "inscripcion": r["inscripcion_ib"], "razon_social": r["razon_social"].strip()}
        if c and c.situacion and c.inscripcion:
            if (r["situacion_ib"], r["inscripcion_ib"]) != (c.situacion, c.inscripcion):
                ev.del_archivo.setdefault(r["documento"], original)
                r["situacion_ib"], r["inscripcion_ib"] = c.situacion, c.inscripcion
                ev.reemplazos += 1
            problemas = arciba.validar_rp(r)
        else:
            ev.del_archivo.setdefault(r["documento"], original)
            # Un solo mensaje claro en lugar de los errores de esos dos campos.
            problemas = [p for p in arciba.validar_rp(r) if p.campo not in ("situacion_ib", "inscripcion_ib")]
            problemas.append(Problema("error", "inscripcion_ib", "Falta completar el contribuyente."))
        if arciba.a_fecha(r["fecha"]) and f"{r['fecha'][6:]}-{r['fecha'][3:5]}" != periodo_id:
            problemas.append(Problema("aviso", "fecha", f"La fecha {r['fecha']} no es de este período."))
        clave = arciba.clave_exacta(r)
        vistas[clave] += 1
        if vistas[clave] == 2:
            problemas.append(Problema("aviso", "nro_comprobante", "El comprobante está repetido en el archivo."))
        anotar("R" if r["tipo_operacion"] == planilla.RETENCION else "P", linea, r, problemas)
        ev.operaciones.append((linea, r))

    # Notas de crédito: se buscan contra los comprobantes de todos los períodos cargados.
    notas = [(f, arciba.separar(f.texto, "NC")) for f in _operaciones(s, periodo_id, "NC")]
    originales = _originales(s, {arciba.clave_comprobante(r) for _, r in notas})
    acreditado: defaultdict[str, Decimal] = defaultdict(Decimal)
    numeros: Counter[tuple[str, str]] = Counter()
    for f, r in notas:
        estado, detalle, sujeto = _cruzar(r, originales.get(arciba.clave_comprobante(r), []))
        nota = NotaCredito(f.id, f.linea, r, estado, detalle, f.decision, f.nota)
        ev.notas.append(nota)
        if nota.incluida is False:
            continue
        problemas = arciba.validar_nc(r)
        numeros[r["nro_nc"], r["documento"]] += 1
        if numeros[r["nro_nc"], r["documento"]] == 2:
            problemas.append(Problema("aviso", "nro_nc", "La nota de crédito está repetida en el archivo."))
        if sujeto is not None:
            clave = arciba.clave_exacta(r)
            acreditado[clave] += arciba.a_importe(r["monto_nc"]) or Decimal(0)
            if acreditado[clave] > sujeto:
                problemas.append(
                    Problema("aviso", "monto_nc",
                             f"Las NC suman {acreditado[clave]} y el comprobante original es de {sujeto}.")
                )
        anotar("NC", f.linea, r, problemas)
    ev.problemas.sort(key=lambda p: p["nivel"] != "error")
    return ev


TIPOS_DE_PROBLEMA = {
    "contribuyente": "Contribuyente",
    "importe": "Importe",
    "fecha": "Fecha",
    "comprobante": "Comprobante",
    "cuit": "CUIT",
    "formato": "Formato",
}


def tipo_de_problema(campo: str) -> str:
    """En qué grupo cae un problema, según el campo del diseño de registro."""
    if campo in ("situacion_ib", "inscripcion_ib", "situacion_iva", "razon_social"):
        return "contribuyente"
    if campo in ("documento", "tipo_documento"):
        return "cuit"
    if campo.startswith("fecha"):
        return "fecha"
    if campo in ("monto_comprobante", "otros_conceptos", "iva", "monto_sujeto", "alicuota", "practicada", "total",
                 "monto_nc", "a_deducir"):
        return "importe"
    if campo in ("nro_comprobante", "nro_nc", "letra", "tipo_comprobante", "certificado", "norma"):
        return "comprobante"
    return "formato"


def recomendacion(tipo: str, nivel: str, campo: str) -> str:
    """Qué hacer con un problema. Solo dice dónde se resuelve: no decide criterios contables."""
    if campo == "inscripcion_ib" and tipo == "contribuyente":
        return "Completá la situación y la inscripción del CUIT en Contribuyentes."
    if tipo == "contribuyente":
        return "Revisá los datos del contribuyente en Contribuyentes."
    if nivel == "aviso" and campo == "fecha":
        return "Confirmá que la operación corresponda a este período."
    if nivel == "aviso" and campo in ("nro_comprobante", "nro_nc"):
        return "Fijate si el comprobante se cargó dos veces en SAP."
    if nivel == "aviso" and campo == "monto_nc":
        return "Revisá las notas de crédito de ese comprobante en Conciliación."
    if tipo == "importe":
        return "Corregí el importe en SAP y volvé a cargar el archivo."
    if tipo == "cuit":
        return "Corregí el CUIT en SAP y volvé a cargar el archivo."
    return "Corregí el dato en el archivo de origen y volvé a cargarlo." if nivel == "error" else "Revisalo antes de presentar."


def _originales(s: Session, claves: set[str]) -> dict[str, list[Registro]]:
    resultado: dict[str, list[Registro]] = defaultdict(list)
    for lote in _por_lotes(claves):
        consulta = select(Operacion.clave, Operacion.texto).where(Operacion.tipo == "RP", Operacion.clave.in_(lote))
        for clave, texto in s.execute(consulta):
            resultado[clave].append(arciba.separar(texto, "RP"))
    return resultado


def _cruzar(r: Registro, candidatos: list[Registro]) -> tuple[str, str, Decimal | None]:
    """Nunca cruza por importe ni por contribuyente solo: tiene que ser el mismo comprobante."""
    if not candidatos:
        return NO_ENCONTRADA, "El comprobante original no está en ningún período cargado.", None
    exactos = [o for o in candidatos if arciba.clave_exacta(o) == arciba.clave_exacta(r)]
    if exactos:
        return ENCONTRADA, "", _suma(o["monto_sujeto"] for o in exactos)
    o = candidatos[0]
    return (
        CON_DIFERENCIAS,
        f"El comprobante existe con norma {o['norma']} y fecha {o['fecha']}; la NC dice {r['norma']} y {r['fecha']}.",
        None,
    )


def decidir_notas(s: Session, periodo_id: str, ids: list[int], decision: str | None, nota: str) -> None:
    with candado:
        propias = {f.id for f in _operaciones(s, periodo_id, "NC")}
        if not set(ids) <= propias:
            raise ErrorDeUso("Alguna de esas notas ya no existe. Actualizá la página.")
        for lote in _por_lotes(ids):
            for op in s.scalars(select(Operacion).where(Operacion.id.in_(lote))):
                op.decision, op.nota = decision, (nota.strip() or None) if decision else None
        _guardar(s)


# --- Totales --------------------------------------------------------------------------------


def _suma(valores) -> Decimal:
    return sum((arciba.a_importe(v) or Decimal(0) for v in valores), Decimal("0.00"))


def totales(ev: Evaluacion) -> dict[str, Decimal]:
    percepciones = _suma(r["total"] for _, r in ev.operaciones if r["tipo_operacion"] == "2")
    retenciones = _suma(r["total"] for _, r in ev.operaciones if r["tipo_operacion"] == "1")
    notas = _suma(n.registro["a_deducir"] for n in ev.notas if n.incluida)
    return {
        "percepciones": percepciones,
        "retenciones": retenciones,
        "notas_incluidas": notas,
        "notas_no_encontradas": _suma(n.registro["a_deducir"] for n in ev.notas if n.estado != ENCONTRADA),
        "estimado": percepciones + retenciones - notas,
    }


def periodo_anterior(periodo_id: str) -> str:
    anio, mes = map(int, periodo_id.split("-"))
    return f"{anio - 1}-12" if mes == 1 else f"{anio}-{mes - 1:02d}"


def _archivos(archivos) -> dict:
    """Por cuadro: «P», «R» y «NC». Un TXT con las dos cosas («RP») ocupa los dos primeros."""
    vistos = {a.tipo: {"nombre": a.nombre, "cargado": a.cargado} for a in archivos}
    if "RP" in vistos:
        junto = vistos.pop("RP")
        vistos.setdefault("P", junto)
        vistos.setdefault("R", junto)
    return vistos


def resumen(s: Session, periodo_id: str) -> dict:
    ev = evaluar(s, periodo_id)
    por_documento = contribuyentes_de(s, ev.documentos)
    contribuyentes = por_documento.values()
    archivos = s.scalars(select(Archivo).where(Archivo.periodo_id == periodo_id)).all()
    anterior = periodo_anterior(periodo_id)
    total_anterior = None
    if s.scalar(select(Archivo.id).where(Archivo.periodo_id == anterior).limit(1)):
        total_anterior = str(totales(evaluar(s, anterior))["estimado"])
    return {
        "id": periodo_id,
        "archivos": _archivos(archivos),
        "percepciones": sum(r["tipo_operacion"] == planilla.PERCEPCION for _, r in ev.operaciones),
        "retenciones": sum(r["tipo_operacion"] == planilla.RETENCION for _, r in ev.operaciones),
        "operaciones": len(ev.operaciones),
        "notas": len(ev.notas),
        "notas_por_estado": Counter(n.estado for n in ev.notas),
        "notas_pendientes": ev.pendientes,
        "errores": ev.errores,
        "avisos": len(ev.problemas) - ev.errores,
        "reemplazos": ev.reemplazos,
        "contribuyentes": len(ev.documentos),
        "contribuyentes_incompletos": sum(not (c.situacion and c.inscripcion) for c in contribuyentes),
        "contribuyentes_sin_verificar": sum(c.verificado is None for c in contribuyentes),
        "clientes_a_corregir": len(clientes_a_corregir(ev, por_documento)),
        "totales": {k: str(v) for k, v in totales(ev).items()},
        "anterior": {"id": anterior, "estimado": total_anterior},
        "impedimento": impedimento(ev),
        "generado": ultima_generacion(periodo_id),
    }


# --- Generación -------------------------------------------------------------------------------


def impedimento(ev: Evaluacion) -> str | None:
    if not ev.operaciones and not ev.notas:
        return "Todavía no hay archivos cargados."
    motivos = []
    if ev.errores:
        motivos.append(f"corregir {ev.errores} {'error' if ev.errores == 1 else 'errores'}")
    if ev.pendientes:
        motivos.append(f"decidir {ev.pendientes} {'nota' if ev.pendientes == 1 else 'notas'} de crédito")
    return f"Falta {' y '.join(motivos)}." if motivos else None


def carpeta_salidas(periodo_id: str) -> Path:
    return DATOS / "salidas" / periodo_id


def generar(s: Session, periodo_id: str) -> str:
    from .excel import armar_excel

    with candado:
        ev = evaluar(s, periodo_id)
        motivo = impedimento(ev)
        if motivo:
            raise ErrorDeUso(motivo)
        archivos: dict[str, bytes] = {}
        if ev.operaciones:
            archivos[f"ARCIBA_RP_{periodo_id}.txt"] = arciba.armar_archivo([r for _, r in ev.operaciones], "RP")
        incluidas = [n.registro for n in ev.notas if n.incluida]
        if incluidas:
            archivos[f"ARCIBA_NC_{periodo_id}.txt"] = arciba.armar_archivo(incluidas, "NC")
        archivos[f"Revision_{periodo_id}.xlsx"] = armar_excel(periodo_id, ev, contribuyentes_de(s, ev.documentos))

        nombre = f"{datetime.now():%Y-%m-%d_%H%M%S}"
        carpeta = carpeta_salidas(periodo_id) / nombre
        carpeta.mkdir(parents=True, exist_ok=True)
        for archivo, contenido in archivos.items():
            (carpeta / archivo).write_bytes(contenido)
    return nombre


def controlar_salida(periodo_id: str, carpeta: str, ev: Evaluacion) -> list[str]:
    """Vuelve a leer los TXT generados como los leería AGIP y los compara con lo evaluado."""
    fallas: list[str] = []
    salida = carpeta_salidas(periodo_id) / carpeta
    incluidas = [n.registro for n in ev.notas if n.incluida]
    for tipo, esperados in (("RP", [r for _, r in ev.operaciones]), ("NC", incluidas)):
        archivo = salida / f"ARCIBA_{tipo}_{periodo_id}.txt"
        if not esperados:
            if archivo.exists():
                fallas.append(f"Sobra el TXT de {tipo}.")
            continue
        try:
            leidos = [arciba.separar(t, tipo) for _, t in arciba.leer_lineas(archivo.read_bytes(), tipo)]
        except (OSError, arciba.ArchivoInvalido) as e:
            fallas.append(f"El TXT de {tipo} no se puede leer ({e}).")
            continue
        if len(leidos) != len(esperados):
            fallas.append(f"El TXT de {tipo} tiene {len(leidos)} líneas y tendría que tener {len(esperados)}.")
            continue
        if any(dict(a) != dict(b) for a, b in zip(leidos, esperados)):
            fallas.append(f"El TXT de {tipo} no coincide campo por campo con lo revisado.")
        validar = arciba.validar_rp if tipo == "RP" else arciba.validar_nc
        errores = sum(p.nivel == "error" for r in leidos for p in validar(r))
        if errores:
            fallas.append(f"El TXT de {tipo} tiene {errores} errores de formato.")
        campo = "total" if tipo == "RP" else "a_deducir"
        if _suma(r[campo] for r in leidos) != _suma(r[campo] for r in esperados):
            fallas.append(f"El total del TXT de {tipo} no coincide.")
    return fallas


def clientes_a_corregir(ev: Evaluacion, contribuyentes: dict[str, Contribuyente]) -> list[dict]:
    """Los CUIT cuya situación o inscripción viene mal desde SAP, con lo correcto si ya se sabe.

    No se corrige nada en SAP: es el listado para que lo corrija quien carga los datos maestros.
    """
    filas = []
    for documento, o in sorted(ev.del_archivo.items()):
        c = contribuyentes.get(documento)
        sabido = bool(c and c.situacion and c.inscripcion)
        if sabido and o["situacion"] == c.situacion and c.situacion != arciba.LOCAL:
            # Convenio va con el CUIT y No inscripto con ceros: es el formato del TXT, no un
            # error de SAP (SAP guarda bien el número de IIBB de Convenio).
            continue
        if not sabido:
            motivo = "Falta verificarlo en AGIP."
            if o["situacion"] == arciba.LOCAL and arciba.es_numero_convenio(o["inscripcion"]):
                motivo = "Figura Local con un número de Convenio (900…). Falta verificarlo en AGIP."
        elif o["situacion"] != c.situacion:
            motivo = f"Figura {arciba.SITUACIONES.get(o['situacion'], o['situacion'] or 'sin situación')} y es {arciba.SITUACIONES[c.situacion]}."
        else:
            motivo = "El número de inscripción no es el correcto."
        if sabido and not c.verificado:
            motivo += " Corregido por regla: falta confirmarlo en AGIP."
        filas.append({
            "documento": documento,
            "razon_social": (c.razon_social if c else "") or o["razon_social"],
            "situacion": o["situacion"],
            "inscripcion": o["inscripcion"],
            "situacion_correcta": c.situacion if sabido else None,
            "inscripcion_correcta": c.inscripcion if sabido else None,
            "motivo": motivo,
        })
    return filas


def ultima_generacion(periodo_id: str) -> str | None:
    """Cuándo se generaron por última vez los TXT del período (ISO), o None."""
    for salida in listar_salidas(periodo_id):
        try:
            return datetime.strptime(salida["carpeta"], "%Y-%m-%d_%H%M%S").isoformat()
        except ValueError:
            continue
    return None


def listar_salidas(periodo_id: str) -> list[dict]:
    carpeta = carpeta_salidas(periodo_id)
    if not carpeta.is_dir():
        return []
    return [
        {"carpeta": c.name, "archivos": sorted(a.name for a in c.iterdir())}
        for c in sorted(carpeta.iterdir(), reverse=True)
        if c.is_dir()
    ]
