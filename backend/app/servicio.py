"""Reglas del período: carga, contribuyentes, cruce de NC, totales y generación."""

from __future__ import annotations

import hashlib
import json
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
from .db import DATOS, Archivo, CambioContribuyente, Contribuyente, Operacion, Periodo, usuario_actual

ENCONTRADA, CON_DIFERENCIAS, NO_ENCONTRADA = "encontrada", "con_diferencias", "no_encontrada"
# De qué mes es la operación que anula una NC, contra el período que se presenta.
MISMO, ANTERIOR, ANTIGUA, POSTERIOR = "mismo", "anterior", "antigua", "posterior"
ANTIGUEDADES = {MISMO: "Mismo período", ANTERIOR: "Período inmediato anterior",
                ANTIGUA: "Períodos anteriores", POSTERIOR: "Período posterior"}
MANIFIESTO = "manifiesto.json"
TIPOS_RP = ("RP", "P", "R")  # archivos que traen percepciones o retenciones
MAYOR = "LM"  # Libro Mayor de ARCIBA (Excel de SAP): no va al TXT, es un control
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
    antiguedad: str | None = None
    periodo_factura: str | None = None  # «AAAA-MM» de la operación que anula

    @property
    def incluida(self) -> bool | None:
        """True/False si ya está resuelto; None si falta que alguien decida.

        Una NC sobre una operación anterior al período inmediato anterior la decide siempre
        una persona: e-ARCIBA no admite algunas de esas.
        """
        if self.decision:
            return self.decision == "incluir"
        return True if self.estado == ENCONTRADA and self.antiguedad != ANTIGUA else None


@dataclass
class Evaluacion:
    operaciones: list[tuple[int, Registro]] = field(default_factory=list)  # (línea, registro corregido)
    notas: list[NotaCredito] = field(default_factory=list)
    problemas: list[dict] = field(default_factory=list)
    documentos: set[str] = field(default_factory=set)
    reemplazos: int = 0
    # Cada campo del TXT que se cambió: línea, valor original, valor corregido y motivo.
    cambios: list[dict] = field(default_factory=list)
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
    if tipo == MAYOR:
        return _periodo_del_mayor(contenido)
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


def _periodo_del_mayor(contenido: bytes) -> dict:
    """El mes con más movimientos del Libro Mayor (puede traer el mes anterior o el saldo)."""
    from . import ajustes, mayor

    try:
        libro = mayor.leer(contenido, ajustes.leer()["columnas_mayor"])
    except arciba.ArchivoInvalido:
        return {"lineas": 0, "periodo": None, "meses": [], "sin_fecha": 0}  # columnas a elegir después
    meses = Counter(f"{m.fecha:%Y-%m}" for m in libro.movimientos)
    # Con empate gana el más nuevo: el mayor del mes suele arrastrar movimientos del anterior.
    periodo = max(meses, key=lambda m: (meses[m], m)) if meses else None
    return {"lineas": len(libro.movimientos), "periodo": periodo,
            "meses": [{"periodo": m, "lineas": n} for m, n in sorted(meses.items())], "sin_fecha": 0}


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
    carpeta = carpeta_originales(periodo_id)
    carpeta.mkdir(parents=True, exist_ok=True)
    guardado = f"{datetime.now():%Y-%m-%d_%H%M%S_%f}_{tipo}_{nombre}"
    (carpeta / guardado).write_bytes(contenido)
    huella = hashlib.sha256(contenido).hexdigest()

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
                Archivo.tipo != MAYOR,  # el Libro Mayor no tiene líneas en el TXT
                ~select(Operacion.id).where(Operacion.archivo_id == Archivo.id).exists(),
            )
        ).all():
            s.delete(vacio)
        archivo = Archivo(periodo_id=periodo_id, tipo=tipo, nombre=nombre, sha256=huella, tamanio=len(contenido),
                          usuario=usuario_actual(), guardado=guardado)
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
            _registrar_contribuyentes(s, [r for _, _, r in registros], f"Archivo {nombre}")
        _guardar(s)
    return {"lineas": len(registros), "ignoradas": ignoradas, "sha256": huella}


def cargar_mayor(s: Session, periodo_id: str, nombre: str, contenido: bytes) -> dict:
    """Guarda el Libro Mayor tal cual y reemplaza el anterior del período.

    Se guarda aunque no se reconozcan las columnas: después se eligen a mano en la pantalla."""
    from . import mayor

    buscar_periodo(s, periodo_id)
    if contenido[:4] not in (b"PK\x03\x04", b"\xd0\xcf\x11\xe0"):
        raise arciba.ArchivoInvalido("El Libro Mayor tiene que ser un Excel (.xlsx).")
    nombre = re.sub(r"[^\w.\- ]", "_", Path(nombre).name)[-120:] or "libro_mayor.xlsx"
    carpeta = carpeta_originales(periodo_id)
    carpeta.mkdir(parents=True, exist_ok=True)
    guardado = f"{datetime.now():%Y-%m-%d_%H%M%S_%f}_{MAYOR}_{nombre}"
    (carpeta / guardado).write_bytes(contenido)
    huella = hashlib.sha256(contenido).hexdigest()
    with candado:
        for viejo in s.scalars(select(Archivo).where(Archivo.periodo_id == periodo_id, Archivo.tipo == MAYOR)).all():
            s.delete(viejo)
        s.add(Archivo(periodo_id=periodo_id, tipo=MAYOR, nombre=nombre, sha256=huella, tamanio=len(contenido),
                      usuario=usuario_actual(), guardado=guardado))
        _guardar(s)
    mayor.elegir_pago(periodo_id, None)  # otro mayor: el pago se vuelve a confirmar
    mayor.decidir(periodo_id, "descuento", None)  # y las líneas del cliente se vuelven a buscar
    try:
        movimientos = len(leer_mayor(s, periodo_id).movimientos)
    except arciba.ArchivoInvalido:
        movimientos = None  # faltan elegir las columnas
    return {"lineas": movimientos or 0, "ignoradas": 0, "sha256": huella, "columnas_reconocidas": movimientos is not None}


def leer_mayor(s: Session, periodo_id: str):
    from . import ajustes, mayor

    a = s.scalar(select(Archivo).where(Archivo.periodo_id == periodo_id, Archivo.tipo == MAYOR).order_by(Archivo.id.desc()))
    if not a:
        raise NoExiste("Todavía no se cargó el Libro Mayor de este período.")
    ruta, _ = original(s, periodo_id, a.id)
    return mayor.leer(ruta.read_bytes(), ajustes.leer()["columnas_mayor"])


def analizar_mayor(s: Session, periodo_id: str) -> dict:
    """El cruce del Libro Mayor con el TXT, o el error de lectura con los títulos para elegir columnas."""
    from . import mayor

    a = s.scalar(select(Archivo).where(Archivo.periodo_id == periodo_id, Archivo.tipo == MAYOR).order_by(Archivo.id.desc()))
    if not a:
        return {"cargado": False}
    archivo = {"id": a.id, "nombre": a.nombre, "cargado": a.cargado, "sha256": a.sha256, "usuario": a.usuario}
    try:
        libro = leer_mayor(s, periodo_id)
    except mayor.MayorInvalido as e:
        return {"cargado": True, "archivo": archivo, "error": str(e), "detalles": e.detalles, "titulos": e.titulos}
    except arciba.ArchivoInvalido as e:
        return {"cargado": True, "archivo": archivo, "error": str(e), "detalles": e.detalles, "titulos": []}
    ev = evaluar(s, periodo_id)
    anterior = periodo_anterior(periodo_id)
    total_anterior = None
    if s.scalar(select(Archivo.id).where(Archivo.periodo_id == anterior, Archivo.tipo != MAYOR).limit(1)):
        total_anterior = totales(evaluar(s, anterior))["estimado"]
    analisis = mayor.analizar(libro, periodo_id, ev.operaciones, ev.notas, total_anterior,
                              mayor.decisiones(periodo_id).get("pago"))
    return {"cargado": True, "archivo": archivo, "error": None, **analisis}


def lineas_en_mayor(s: Session, periodo_id: str) -> set[tuple[str, int]] | None:
    """(archivo, línea) del TXT que aparecen en el Libro Mayor; None si no hay mayor para cruzar."""
    analisis = analizar_mayor(s, periodo_id)
    if not analisis.get("cargado") or analisis.get("error"):
        return None
    return {tuple(x) for x in analisis["lineas_en_mayor"]}


def importe_ar(texto: str) -> str:
    """«1510000.00» -> «1.510.000,00»."""
    return f"{Decimal(texto):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def depurar(s: Session, periodo_id: str) -> dict:
    """El TXT depurado con el Libro Mayor (ver depuracion.py). Necesita el mayor leído."""
    from . import ajustes, depuracion, mayor

    analisis = analizar_mayor(s, periodo_id)
    if not analisis.get("cargado"):
        raise ErrorDeUso("Primero cargá el Libro Mayor de este período.")
    if analisis.get("error"):
        raise ErrorDeUso("El Libro Mayor no se pudo leer: elegí las columnas en la pantalla del Libro Mayor.")
    ev = evaluar(s, periodo_id)
    decisiones = mayor.decisiones(periodo_id)
    resultado = depuracion.depurar(analisis, ev, contribuyentes_de(s, ev.documentos),
                                   ajustes.leer()["cliente_descuento_nc"], decisiones.get("descuento"),
                                   decisiones.get("lineas_resueltas"))
    resultado["lineas_resueltas"] = decisiones.get("lineas_resueltas") or {}
    aceptada = decisiones.get("diferencia_aceptada")
    resultado["descuento"]["diferencia_aceptada"] = bool(aceptada) and aceptada == _diferencia(resultado)
    avisos = []
    if analisis["pago"]["elegido"] is None:
        avisos.append("Falta confirmar cuál es el pago del mes anterior en el Libro Mayor.")
    d = resultado["descuento"]
    if d["estado"] == "sin_combinacion":
        avisos.append(f"Ninguna combinación de líneas de {resultado['cliente']} suma exactamente "
                      f"{importe_ar(d['objetivo'])}: elegilas a mano.")
    elif d["estado"] == "sin_lineas":
        avisos.append(f"En el TXT no hay líneas de «{resultado['cliente']}» para descontar las notas de crédito.")
    elif d["estado"] == "manual" and d["diferencia"] != "0.00":
        avisos.append(f"Las líneas elegidas a mano suman {importe_ar(d['suma_elegidas'])} y las notas no encontradas "
                      f"{importe_ar(d['objetivo'])}.")
    if resultado["a_verificar"]:
        avisos.append(f"{len(resultado['a_verificar'])} contribuyentes locales (1) sin verificar en AGIP.")
    if resultado["totales"]["notas_pendientes"]:
        avisos.append(f"{resultado['totales']['notas_pendientes']} notas de crédito del TXT sin decidir: no van al TXT final.")
    if ev.errores:
        avisos.append(f"El TXT tiene {ev.errores} errores de formato (ver Validaciones).")
    resultado["avisos"] = avisos
    resultado["pago"] = analisis["pago"]
    resultado["control_mayor"] = {**analisis["a_pagar"], "saldo_anterior": analisis["saldo_anterior"]}
    return resultado


def _diferencia(resultado: dict) -> dict:
    """Lo que una persona acepta al seguir con una diferencia: vale solo para estas líneas y este importe."""
    d = resultado["descuento"]
    return {"elegidas": d["elegidas"], "objetivo": d["objetivo"], "diferencia": d["diferencia"]}


def lineas_con_error(resultado: dict) -> list[dict]:
    """Las líneas del TXT final con error de formato, y las que una persona ya resolvió."""
    from .depuracion import clave_linea

    def fila(linea: int, r: dict, clave: str, campo: str, mensaje: str, decision: str | None) -> dict:
        iva, otros = (arciba.a_importe(r[c]) for c in ("iva", "otros_conceptos"))
        return {"clave": clave, "linea": linea, "campo": campo, "mensaje": mensaje, "decision": decision,
                "documento": r["documento"], "razon_social": r["razon_social"].strip(),
                "comprobante": _comprobante(r), "operacion": "Retención" if r["tipo_operacion"] == "1" else "Percepción",
                "monto": str(arciba.a_importe(r["monto_comprobante"]) or 0), "iva": str(iva or 0), "otros": str(otros or 0),
                "total": str(arciba.a_importe(r["total"]) or 0), "se_puede_mover": campo == "iva" and bool(iva) and otros is not None}

    salida = [fila(m["linea"], m["registro"], m["clave"], "iva", next(
        (p.mensaje for p in arciba.validar_rp(m["registro"]) if p.campo == "iva"), ""), "mover") for m in resultado["iva_movido"]]
    for linea, r in resultado["final_rp"]:
        for p in arciba.validar_rp(r):
            if p.nivel == "error":
                clave = clave_linea(linea, r, p.campo)
                decision = "dejar" if resultado["lineas_resueltas"].get(clave) == "dejar" else None
                salida.append(fila(linea, r, clave, p.campo, p.mensaje, decision))
    return sorted(salida, key=lambda f: (f["linea"], f["campo"]))


def impedimentos_depurado(resultado: dict) -> list[str]:
    """Por qué el TXT final todavía no se puede subir a e-ARCIBA (vacío = se puede)."""
    motivos = []
    errores = list(dict.fromkeys(f"Línea {f['linea']}: {f['mensaje']}" for f in lineas_con_error(resultado) if not f["decision"]))
    if errores:
        motivos.append(f"El TXT final tiene {len(errores)} {'error' if len(errores) == 1 else 'errores'} de formato. " + " · ".join(errores[:3]))
    if resultado["a_verificar"]:
        motivos.append(f"Faltan verificar en AGIP {len(resultado['a_verificar'])} contribuyentes locales (1).")
    d = resultado["descuento"]
    if not d["diferencia_aceptada"] and (
            d["estado"] == "sin_combinacion" or (d["estado"] in ("exacta", "manual") and d["diferencia"] != "0.00")):
        motivos.append("Las líneas descontadas al cliente no suman lo mismo que las notas de crédito no encontradas.")
    if resultado["totales"]["notas_pendientes"]:
        motivos.append("Hay notas de crédito del TXT sin decidir (Conciliación).")
    if not resultado["final_rp"]:
        motivos.append("El TXT final no tiene líneas.")
    return motivos


def propuesta_descuento(resultado: dict) -> dict | None:
    """Las líneas del cliente que más se acercan al total a descontar sin pasarse. Solo se propone."""
    from .depuracion import mas_cercana

    d = resultado["descuento"]
    cerca = mas_cercana([(x["indice"], Decimal(x["total"])) for x in d["lineas"]], Decimal(d["objetivo"]))
    if not cerca:
        return None
    indices, suma = cerca
    return {"indices": indices, "lineas": [x["linea"] for x in d["lineas"] if x["indice"] in indices],
            "suma": f"{suma:.2f}", "diferencia": f"{Decimal(d['objetivo']) - suma:.2f}"}


def _resolver(s: Session, periodo_id: str, cambios: dict) -> None:
    """Guarda una decisión tomada en Aprobación. Los OK de los pasos siguen valiendo: lo único que
    cambió es lo que la persona acaba de decidir viendo su efecto. La aprobación sí se pide de nuevo."""
    from . import mayor

    valian = all(r["vigente"] for r in revision(periodo_id, depurar(s, periodo_id)).values())
    for clave, valor in cambios.items():
        mayor.decidir(periodo_id, clave, valor)
    if valian:
        huellas = huellas_pasos(depurar(s, periodo_id))
        guardadas = mayor.decisiones(periodo_id)["revision"]
        mayor.decidir(periodo_id, "revision", {p: {**g, "huella": huellas[p]} for p, g in guardadas.items()})


def resolver_linea(s: Session, periodo_id: str, clave: str, accion: str | None) -> None:
    resultado = depurar(s, periodo_id)
    f = next((f for f in lineas_con_error(resultado) if f["clave"] == clave), None)
    if not f:
        raise ErrorDeUso("Esa línea ya no tiene ese error: actualizá la pantalla.")
    if accion == "mover" and not f["se_puede_mover"]:
        raise ErrorDeUso("En esa línea no hay un IVA para pasar a Otros conceptos.")
    resueltas = {k: v for k, v in resultado["lineas_resueltas"].items() if k != clave}
    _resolver(s, periodo_id, {"lineas_resueltas": {**resueltas, clave: accion} if accion else resueltas})


def resolver_descuento(s: Session, periodo_id: str, accion: str) -> None:
    """propuesta | nada (no se descuenta nada) | actual (lo que está elegido) | deshacer."""
    if accion == "deshacer":
        return _resolver(s, periodo_id, {"descuento": None, "diferencia_aceptada": None})
    resultado = depurar(s, periodo_id)
    d = resultado["descuento"]
    if accion == "propuesta":
        propuesta = propuesta_descuento(resultado)
        if not propuesta:
            raise ErrorDeUso("No hay una combinación para proponer: elegí las líneas en Conciliación.")
        elegidas = propuesta["indices"]
    else:
        elegidas = [] if accion == "nada" else d["elegidas"]
    suma = sum((Decimal(x["total"]) for x in d["lineas"] if x["indice"] in elegidas), Decimal("0.00"))
    diferencia = Decimal(d["objetivo"]) - suma
    if diferencia < 0:
        raise ErrorDeUso(f"Las líneas elegidas suman {importe_ar(f'{-diferencia:.2f}')} de más: se declararía menos de lo que corresponde. "
                         "Sacá alguna en Conciliación.")
    _resolver(s, periodo_id, {"descuento": elegidas, "diferencia_aceptada": {
        "elegidas": sorted(elegidas), "objetivo": d["objetivo"], "diferencia": f"{diferencia:.2f}"}})


def huella_depurado(resultado: dict) -> str:
    """Identifica el TXT final (percepciones/retenciones y notas): cambia si cambia cualquier byte."""
    rp = arciba.armar_archivo([r for _, r in resultado["final_rp"]], "RP") if resultado["final_rp"] else b""
    nc = arciba.armar_archivo([r for _, r in resultado["final_nc"]], "NC") if resultado["final_nc"] else b""
    return hashlib.sha256(rp + b"\0" + nc).hexdigest()


def aprobacion(periodo_id: str, resultado: dict) -> dict:
    """La aprobación de una persona vale solo para el TXT final que vio: si después cambia algo
    (una categoría, el descuento, el pago, otro archivo), deja de valer y hay que aprobar de nuevo."""
    from . import mayor

    guardada = mayor.decisiones(periodo_id).get("aprobacion")
    actual = huella_depurado(resultado)
    return {
        "aprobada": bool(guardada),
        "vigente": bool(guardada) and guardada.get("huella") == actual,
        "fecha": guardada.get("fecha") if guardada else None,
        "usuario": guardada.get("usuario") if guardada else None,
        "huella": actual[:12],
        "lineas": guardada.get("lineas") if guardada else None,
        "total": guardada.get("total") if guardada else None,
    }


# --- El OK de cada paso de la revisión ---------------------------------------------------------
# Una persona revisa cada paso y da el OK; recién ahí se habilita el siguiente. El OK vale para lo
# que vio: si después cambia algo de ese paso (o de uno anterior), deja de valer.

PASOS_REVISION = ("conciliacion", "calculo", "clasificacion", "archivos")
NOMBRE_PASO = {"conciliacion": "Conciliación", "calculo": "Cálculo del período",
               "clasificacion": "Clasificación", "archivos": "Archivos finales"}


def _hash(*partes) -> str:
    return hashlib.sha256(json.dumps(partes, sort_keys=True, default=str).encode()).hexdigest()


def huellas_pasos(resultado: dict) -> dict[str, str]:
    marcas = sorted((e["archivo"], e["linea"], e["color"]) for e in resultado["eliminadas"])
    mayor = sorted((m["fila"], m["color"]) for m in resultado.get("mayor", []) if m["color"])
    conciliacion = _hash(marcas, mayor, resultado["pago"]["elegido"], resultado["descuento"]["elegidas"])
    t = resultado["totales"]
    return {
        "conciliacion": conciliacion,
        "calculo": _hash(conciliacion, t["final_rp"], t["final_nc"], t["final_a_pagar"]),
        "clasificacion": _hash([(d["linea"], d["situacion"], d["inscripcion"]) for d in resultado["final_detalle"]]),
        "archivos": huella_depurado(resultado),
    }


def revision(periodo_id: str, resultado: dict) -> dict:
    """Por paso: si tiene OK, si sigue valiendo (nada cambió y el anterior también vale), cuándo y quién."""
    from . import mayor

    guardadas = mayor.decisiones(periodo_id).get("revision") or {}
    huellas = huellas_pasos(resultado)
    salida, anterior = {}, True
    for paso in PASOS_REVISION:
        g = guardadas.get(paso)
        vigente = bool(g) and anterior and g.get("huella") == huellas[paso]
        salida[paso] = {"ok": bool(g), "vigente": vigente, "fecha": g.get("fecha") if g else None,
                        "usuario": g.get("usuario") if g else None}
        anterior = vigente
    return salida


def dar_ok(s: Session, periodo_id: str, paso: str) -> dict:
    from . import mayor

    resultado = depurar(s, periodo_id)
    actual = revision(periodo_id, resultado)
    i = PASOS_REVISION.index(paso)
    if i and not actual[PASOS_REVISION[i - 1]]["vigente"]:
        raise ErrorDeUso(f"Primero revisá {NOMBRE_PASO[PASOS_REVISION[i - 1]]} y dale el OK.")
    guardadas = mayor.decisiones(periodo_id).get("revision") or {}
    guardadas[paso] = {"huella": huellas_pasos(resultado)[paso], "fecha": datetime.now().isoformat(timespec="seconds"),
                       "usuario": usuario_actual()}
    mayor.decidir(periodo_id, "revision", guardadas)
    return revision(periodo_id, resultado)


def retirar_ok(periodo_id: str, paso: str) -> None:
    from . import mayor

    guardadas = mayor.decisiones(periodo_id).get("revision") or {}
    guardadas.pop(paso, None)
    mayor.decidir(periodo_id, "revision", guardadas)


def aprobar_depurado(s: Session, periodo_id: str) -> dict:
    from . import mayor

    resultado = depurar(s, periodo_id)
    sin_ok = [NOMBRE_PASO[p] for p, r in revision(periodo_id, resultado).items() if not r["vigente"]]
    if sin_ok:
        raise ErrorDeUso("Todavía no se puede aprobar: falta el OK de " + ", ".join(sin_ok) + ".")
    motivos = impedimentos_depurado(resultado)
    if motivos:
        raise ErrorDeUso("Todavía no se puede aprobar: " + " ".join(motivos))
    mayor.decidir(periodo_id, "aprobacion", {
        "huella": huella_depurado(resultado), "fecha": datetime.now().isoformat(timespec="seconds"),
        "usuario": usuario_actual(), "lineas": resultado["totales"]["lineas_rp"], "total": resultado["totales"]["final_a_pagar"],
    })
    return aprobacion(periodo_id, resultado)


def retirar_aprobacion(periodo_id: str) -> None:
    from . import mayor

    mayor.decidir(periodo_id, "aprobacion", None)


def mayor_original(s: Session, periodo_id: str) -> tuple[bytes, str]:
    a = s.scalar(select(Archivo).where(Archivo.periodo_id == periodo_id, Archivo.tipo == MAYOR).order_by(Archivo.id.desc()))
    if not a:
        raise NoExiste("Todavía no se cargó el Libro Mayor de este período.")
    ruta, nombre = original(s, periodo_id, a.id)
    return ruta.read_bytes(), nombre


def guardar_depurado(s: Session, periodo_id: str) -> dict:
    """Escribe el TXT final y el Excel en una carpeta nueva de salidas (nunca pisa otra)."""
    from .excel import armar_depuracion

    resultado = depurar(s, periodo_id)
    carpeta = carpeta_salidas(periodo_id) / f"depurado_{datetime.now():%Y-%m-%d_%H%M%S_%f}"
    carpeta.mkdir(parents=True)
    rp = carpeta / f"ARCIBA_RP_{periodo_id}_depurado.txt"
    rp.write_bytes(arciba.armar_archivo([r for _, r in resultado["final_rp"]], "RP"))
    nc = None
    if resultado["final_nc"]:
        nc = carpeta / f"ARCIBA_NC_{periodo_id}_depurado.txt"
        nc.write_bytes(arciba.armar_archivo([r for _, r in resultado["final_nc"]], "NC"))
    (carpeta / f"Depuracion_{periodo_id}.xlsx").write_bytes(armar_depuracion(periodo_id, resultado))
    return {"carpeta": carpeta, "rp": rp, "nc": nc, "resultado": resultado}


def carpeta_originales(periodo_id: str) -> Path:
    return DATOS / "originales" / periodo_id


def original(s: Session, periodo_id: str, archivo_id: int) -> tuple[Path, str]:
    """El archivo tal como se cargó (ruta y nombre), si sigue en uso en el período."""
    a = s.get(Archivo, archivo_id)
    if not a or a.periodo_id != periodo_id or not a.guardado:
        raise NoExiste("Ese archivo no existe.")
    ruta = carpeta_originales(periodo_id) / a.guardado
    if not ruta.is_file():
        raise NoExiste("El original ya no está en la carpeta de datos.")
    return ruta, a.nombre


# --- Contribuyentes ------------------------------------------------------------------------


def contribuyentes_de(s: Session, documentos) -> dict[str, Contribuyente]:
    encontrados: dict[str, Contribuyente] = {}
    for lote in _por_lotes(documentos):
        for c in s.scalars(select(Contribuyente).where(Contribuyente.documento.in_(lote))):
            encontrados[c.documento] = c
    return encontrados


def _anotar_cambios(s: Session, c: Contribuyente, nuevos: dict[str, str | None], motivo: str, fuente: str | None) -> bool:
    """Guarda en el historial cada valor que cambia y lo aplica. True si cambió algo."""
    ahora, usuario, cambio = datetime.now(), usuario_actual(), False
    for campo, nuevo in nuevos.items():
        anterior = getattr(c, campo)
        if anterior == nuevo:
            continue
        s.add(CambioContribuyente(documento=c.documento, fecha=ahora, usuario=usuario, campo=campo,
                                  anterior=anterior, nuevo=nuevo, motivo=motivo, fuente=fuente))
        setattr(c, campo, nuevo)
        cambio = True
    if cambio:
        c.modificado = ahora
    return cambio


def _registrar_contribuyentes(s: Session, registros: list[Registro], origen: str = "Archivo") -> None:
    """Toma del archivo lo que sirva. Nunca pisa lo que una persona ya verificó."""
    por_documento: dict[str, list[Registro]] = defaultdict(list)
    for r in registros:
        por_documento[r["documento"]].append(r)
    existentes = contribuyentes_de(s, por_documento)

    for documento, suyos in por_documento.items():
        c = existentes.get(documento)
        if c is None:
            c = Contribuyente(documento=documento, situacion=None, inscripcion=None)
            s.add(c)
        c.razon_social = suyos[-1]["razon_social"].strip() or c.razon_social or ""
        if c.verificado:
            continue
        situaciones = {arciba.situacion_real(r["situacion_ib"], r["inscripcion_ib"], documento) for r in suyos}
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
        if _anotar_cambios(s, c, {"situacion": situacion, "inscripcion": inscripcion},
                           "Tomado del archivo (sin aprobar)", origen):
            c.fuente = origen


def verificar_contribuyente(
    s: Session,
    documento: str,
    situacion: str,
    inscripcion: str | None,
    fuente: str | None = None,
    motivo: str | None = None,
    consultado: datetime | None = None,
) -> Contribuyente:
    """Una persona confirma el dato: queda aprobado y se usa en todos los períodos."""
    with candado:
        c = s.get(Contribuyente, documento)
        if not c:
            raise NoExiste("Ese contribuyente no existe.")
        if arciba.es_generica(inscripcion):
            raise ErrorDeUso(f"«{inscripcion}» es un número genérico, no una inscripción. Cargá el número real de AGIP.")
        pedida = situacion
        situacion = arciba.situacion_real(situacion, inscripcion, documento)
        numero = arciba.inscripcion_para(situacion, documento, inscripcion)
        if numero is None:
            raise ErrorDeUso(
                "Falta el «Nro. inscrip. IB» que figura en AGIP (se completa con ceros hasta 11)."
                if situacion == arciba.LOCAL
                else "El CUIT no es válido, así que no se puede usar como inscripción."
            )
        fuente = (fuente or "").strip() or "Carga manual"
        motivo = (motivo or "").strip() or "Verificado por una persona"
        if pedida != situacion:
            motivo += " (cargado como Local con número 900 o con su CUIT: se informa como Convenio)"
        _anotar_cambios(s, c, {"situacion": situacion, "inscripcion": numero}, motivo, fuente)
        if not c.verificado:
            s.add(CambioContribuyente(documento=documento, usuario=usuario_actual(), campo="estado",
                                      anterior="sin aprobar", nuevo="aprobado", motivo=motivo, fuente=fuente))
        ahora = datetime.now()
        c.verificado, c.fuente, c.responsable = ahora, fuente[:120], usuario_actual()
        c.consultado, c.modificado = consultado or ahora, ahora
        _guardar(s)
        return c


def historial_contribuyente(s: Session, documento: str) -> list[dict]:
    if not s.get(Contribuyente, documento):
        raise NoExiste("Ese contribuyente no existe.")
    consulta = (select(CambioContribuyente).where(CambioContribuyente.documento == documento)
                .order_by(CambioContribuyente.fecha.desc(), CambioContribuyente.id.desc()))
    campos = ("fecha", "usuario", "campo", "anterior", "nuevo", "motivo", "fuente")
    return [{campo: getattr(x, campo) for campo in campos} for x in s.scalars(consulta)]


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


def _comprobante(r: Registro) -> str:
    return f"{r['letra']} {r['nro_comprobante'].lstrip('0') or '0'}".strip()


def antiguedad(fecha: str, periodo_id: str) -> tuple[str | None, str | None]:
    """(MISMO/ANTERIOR/ANTIGUA/POSTERIOR, «AAAA-MM») de una fecha dd/mm/aaaa contra el período."""
    if not arciba.a_fecha(fecha):
        return None, None
    mes = f"{fecha[6:]}-{fecha[3:5]}"
    if mes == periodo_id:
        return MISMO, mes
    if mes == periodo_anterior(periodo_id):
        return ANTERIOR, mes
    return (ANTIGUA if mes < periodo_id else POSTERIOR), mes


def _motivo_cambio(c: Contribuyente, original: dict) -> str:
    if c.verificado:
        return f"Padrón aprobado el {c.verificado:%d/%m/%Y}" + (f" ({c.fuente})" if c.fuente else "")
    if (original["situacion"] == arciba.LOCAL and c.situacion == arciba.CONVENIO
            and arciba.es_numero_convenio(original["inscripcion"])):
        return "Regla del 900: figura Local con número de Convenio (padrón sin aprobar)"
    return f"Formato del diseño para {arciba.SITUACIONES.get(c.situacion or '', 'la situación')} (padrón sin aprobar)"


def _evaluar(s: Session, periodo_id: str) -> Evaluacion:
    ev = Evaluacion()

    def anotar(archivo: str, linea: int, r: Registro, problemas: list[Problema]) -> None:
        if archivo == "NC":
            comprobante, importe = r["nro_nc"].lstrip("0") or "0", r["a_deducir"]
        else:
            comprobante, importe = _comprobante(r), r["total"]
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
    avisados: set[str] = set()
    for linea, r in filas:
        c = contribuyentes.get(r["documento"])
        original = {"situacion": r["situacion_ib"], "inscripcion": r["inscripcion_ib"], "razon_social": r["razon_social"].strip()}
        archivo = "R" if r["tipo_operacion"] == planilla.RETENCION else "P"
        if c and c.situacion and c.inscripcion:
            problemas = []
            if (r["situacion_ib"], r["inscripcion_ib"]) != (c.situacion, c.inscripcion):
                ev.del_archivo.setdefault(r["documento"], original)
                motivo = _motivo_cambio(c, original)
                for campo, nuevo in (("situacion_ib", c.situacion), ("inscripcion_ib", c.inscripcion)):
                    if r[campo] != nuevo:
                        ev.cambios.append({"archivo": archivo, "linea": linea, "documento": r["documento"],
                                           "comprobante": _comprobante(r), "campo": campo,
                                           "original": r[campo], "corregido": nuevo, "motivo": motivo})
                r["situacion_ib"], r["inscripcion_ib"] = c.situacion, c.inscripcion
                ev.reemplazos += 1
                if motivo.startswith("Regla del 900") and r["documento"] not in avisados:
                    avisados.add(r["documento"])
                    problemas.append(Problema(
                        "aviso", "situacion_ib",
                        "Figura Local (1) con número de Convenio (900…): se informa como Convenio (2) por regla. "
                        "Confirmalo en Contribuyentes."))
            problemas = arciba.validar_rp(r) + problemas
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
        anotar(archivo, linea, r, problemas)
        ev.operaciones.append((linea, r))

    # Notas de crédito: se buscan contra los comprobantes de todos los períodos cargados.
    notas = [(f, arciba.separar(f.texto, "NC")) for f in _operaciones(s, periodo_id, "NC")]
    originales = _originales(s, {arciba.clave_comprobante(r) for _, r in notas})
    acreditado: defaultdict[str, Decimal] = defaultdict(Decimal)
    numeros: Counter[tuple[str, str]] = Counter()
    for f, r in notas:
        estado, detalle, sujeto = _cruzar(r, originales.get(arciba.clave_comprobante(r), []))
        cuando, mes = antiguedad(r["fecha"], periodo_id)
        if cuando == ANTIGUA:
            detalle = " ".join(filter(None, [
                detalle, f"Anula una operación de {mes}, anterior al período inmediato anterior: "
                         "e-ARCIBA puede no admitirla."]))
        nota = NotaCredito(f.id, f.linea, r, estado, detalle, f.decision, f.nota, cuando, mes)
        ev.notas.append(nota)
        if nota.detalle or nota.decision:
            anotar("NC", f.linea, r, [Problema("aviso", "nota_credito", _situacion_nota(nota))])
            if nota.incluida is not None:
                ev.problemas[-1]["recomendacion"] = "Ya está decidida. Si hay que cambiarla, se hace en Conciliación."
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


def _situacion_nota(n: NotaCredito) -> str:
    """El texto del hallazgo: qué tiene, de qué período es la factura y cómo quedó resuelta."""
    r = n.registro
    partes = [n.detalle or "Nota de crédito decidida a mano."]
    partes.append(f"Factura {_comprobante(r)} del {r['fecha']} ({ANTIGUEDADES.get(n.antiguedad or '', 'sin fecha')}).")
    if n.incluida is None:
        partes.append("Pendiente: falta decidir si se incluye.")
    else:
        partes.append(f"Resuelta: {'incluida' if n.incluida else 'excluida'}" + (f" ({n.nota})." if n.nota else "."))
    return " ".join(partes)


TIPOS_DE_PROBLEMA = {
    "nota": "Nota de crédito",
    "contribuyente": "Contribuyente",
    "importe": "Importe",
    "fecha": "Fecha",
    "comprobante": "Comprobante",
    "cuit": "CUIT",
    "formato": "Formato",
}


def tipo_de_problema(campo: str) -> str:
    """En qué grupo cae un problema, según el campo del diseño de registro."""
    if campo == "nota_credito":
        return "nota"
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
    if campo == "nota_credito":
        return "Decidí en Conciliación si la nota de crédito se incluye."
    if campo == "situacion_ib" and nivel == "aviso":
        return "Confirmá la situación del CUIT en Contribuyentes."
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
    vistos = {a.tipo: {"id": a.id, "nombre": a.nombre, "cargado": a.cargado, "sha256": a.sha256,
                       "tamanio": a.tamanio, "usuario": a.usuario} for a in archivos}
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
        "notas_por_antiguedad": Counter(n.antiguedad for n in ev.notas if n.antiguedad),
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
        archivos[f"Revision_{periodo_id}.xlsx"] = armar_excel(periodo_id, ev, contribuyentes_de(s, ev.documentos),
                                                              analizar_mayor(s, periodo_id))

        previas = listar_salidas(periodo_id)
        base = nombre = f"{datetime.now():%Y-%m-%d_%H%M%S}"
        numero = 1
        while (carpeta_salidas(periodo_id) / nombre).exists():  # dos en el mismo segundo
            numero += 1
            nombre = f"{base}_{numero}"
        carpeta = carpeta_salidas(periodo_id) / nombre
        carpeta.mkdir(parents=True)
        for archivo, contenido in archivos.items():
            (carpeta / archivo).write_bytes(contenido)
        # Cada generación es una versión nueva: nunca se pisa una carpeta anterior.
        fallas = controlar_salida(periodo_id, nombre, ev)
        anterior = previas[0]["carpeta"] if previas else None
        cargados = s.scalars(select(Archivo).where(Archivo.periodo_id == periodo_id).order_by(Archivo.id)).all()
        manifiesto = {
            "periodo": periodo_id,
            "generado": datetime.now().isoformat(timespec="seconds"),
            "usuario": usuario_actual(),
            "originales": [{"tipo": a.tipo, "nombre": a.nombre, "sha256": a.sha256} for a in cargados],
            "archivos": {
                archivo: {"sha256": hashlib.sha256(contenido).hexdigest(), "bytes": len(contenido),
                          "registros": contenido.count(b"\n") if archivo.endswith(".txt") else None}
                for archivo, contenido in archivos.items()
            },
            "cambios": len(ev.cambios),
            "control": fallas,
            "bloqueado": bool(fallas),
            "anterior": anterior,
            "diferencias": _diferencias(periodo_id, anterior, archivos) if anterior else {},
        }
        (carpeta / MANIFIESTO).write_text(json.dumps(manifiesto, ensure_ascii=False, indent=2), encoding="utf-8")
    return nombre


def _diferencias(periodo_id: str, anterior: str, archivos: dict[str, bytes]) -> dict[str, dict]:
    """Por TXT: cuántas líneas se agregaron y cuántas se quitaron respecto de la versión anterior."""
    resultado = {}
    for archivo, contenido in archivos.items():
        previo = carpeta_salidas(periodo_id) / anterior / archivo
        if not archivo.endswith(".txt"):
            continue
        antes = Counter(previo.read_bytes().splitlines()) if previo.is_file() else Counter()
        ahora = Counter(contenido.splitlines())
        resultado[archivo] = {"agregadas": sum((ahora - antes).values()), "quitadas": sum((antes - ahora).values())}
    return resultado


def leer_manifiesto(periodo_id: str, carpeta: str) -> dict | None:
    ruta = carpeta_salidas(periodo_id) / carpeta / MANIFIESTO
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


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
            return datetime.strptime(salida["carpeta"][:17], "%Y-%m-%d_%H%M%S").isoformat()
        except ValueError:
            continue
    return None


def _orden_version(carpeta: Path) -> tuple[str, int]:
    numero = carpeta.name[18:]
    return carpeta.name[:17], int(numero) if numero.isdigit() else 1


def listar_salidas(periodo_id: str) -> list[dict]:
    carpeta = carpeta_salidas(periodo_id)
    if not carpeta.is_dir():
        return []
    return [
        {"carpeta": c.name, "archivos": sorted(a.name for a in c.iterdir() if a.name != MANIFIESTO),
         "manifiesto": leer_manifiesto(periodo_id, c.name)}
        for c in sorted((c for c in carpeta.iterdir() if c.is_dir() and not c.name.startswith("depurado_")),
                        key=_orden_version, reverse=True)
    ]
