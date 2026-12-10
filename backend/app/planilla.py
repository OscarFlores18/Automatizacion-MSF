"""Excel de percepciones o de retenciones que carga el usuario.

Cada fila se convierte en una línea con el diseño de AGIP (226 caracteres): a partir de
ahí todo sigue igual que con el TXT (validación, contribuyentes, cruce de NC, generación).

Las columnas se reconocen por el título de la primera fila, no por la posición. Sirven
los títulos de la hoja «Movimientos» del Excel de revisión y algunos sinónimos comunes.
"""

from __future__ import annotations

import re
import unicodedata
import zipfile
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from io import BytesIO

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font

from . import arciba

PERCEPCION, RETENCION = "2", "1"
OPERACIONES = {"P": PERCEPCION, "R": RETENCION}
NOMBRES = {PERCEPCION: "percepciones", RETENCION: "retenciones"}
LARGO = dict(arciba.CAMPOS_RP)
FILAS_DE_TITULO = 10  # el título puede no estar en la primera fila

# Título de la columna (sin tildes, mayúsculas ni signos) -> campo del diseño.
SINONIMOS: dict[str, list[str]] = {
    "tipo_operacion": ["tipo operacion", "operacion"],
    "norma": ["norma", "codigo de norma", "cod norma"],
    "fecha": ["fecha", "fecha retencion", "fecha percepcion", "fecha retencion percepcion"],
    "tipo_comprobante": ["tipo comprobante", "tipo de comprobante", "tipo cbte"],
    "letra": ["letra", "letra comprobante"],
    "nro_comprobante": ["nro comprobante", "numero comprobante", "numero de comprobante", "nro de comprobante",
                        "comprobante", "nro cbte"],
    "fecha_comprobante": ["fecha comprobante", "fecha de comprobante", "fecha emision", "fecha cbte"],
    "monto_comprobante": ["monto comprobante", "importe comprobante", "monto del comprobante", "total comprobante"],
    "certificado": ["certificado", "nro certificado", "numero de certificado", "certificado propio"],
    "tipo_documento": ["tipo documento", "tipo de documento", "tipo doc"],
    "documento": ["documento", "cuit", "nro documento", "numero de documento", "cuit cuil cdi"],
    "situacion_ib": ["situacion ib", "situacion iibb", "situacion ingresos brutos"],
    "inscripcion_ib": ["inscripcion ib", "nro inscripcion ib", "numero de inscripcion", "nro inscripcion",
                       "nro iibb", "inscripcion iibb"],
    "situacion_iva": ["situacion iva", "condicion iva", "situacion frente al iva"],
    "razon_social": ["razon social", "denominacion", "nombre", "apellido y nombre"],
    "otros_conceptos": ["otros conceptos", "importe otros conceptos"],
    "iva": ["iva", "importe iva"],
    "monto_sujeto": ["monto sujeto", "monto sujeto a retencion", "monto sujeto a percepcion",
                     "monto sujeto a retencion percepcion", "base imponible"],
    "alicuota": ["alicuota", "alicuota %"],
    "practicada": ["practicada", "retencion practicada", "percepcion practicada",
                   "retencion percepcion practicada", "importe retenido", "importe percibido"],
    "total": ["total", "monto total retenido percibido", "total retenido", "total percibido"],
    "aceptacion": ["aceptacion"],
    "fecha_aceptacion": ["fecha aceptacion", "fecha de aceptacion"],
}
OBLIGATORIOS = ["norma", "fecha", "tipo_comprobante", "nro_comprobante", "monto_comprobante", "documento",
                "situacion_iva", "razon_social", "alicuota", "practicada"]
IMPORTES = {"monto_comprobante", "otros_conceptos", "iva", "monto_sujeto", "practicada", "total"}
FECHAS = {"fecha", "fecha_comprobante", "fecha_aceptacion"}
NUMEROS = {"norma", "tipo_comprobante", "nro_comprobante", "documento", "inscripcion_ib"}  # con ceros adelante
CODIGOS = {"tipo_operacion", "tipo_documento", "situacion_ib", "situacion_iva"}


def _normalizar(texto: str) -> str:
    texto = re.sub(r"\bn\s*\.?\s*[º°]", "nro ", texto.lower())  # «N.º», «Nº», «N°»
    sin_tildes = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode()
    return " ".join(re.sub(r"[^a-z0-9%]+", " ", sin_tildes).split())


TITULOS = {_normalizar(s): campo for campo, lista in SINONIMOS.items() for s in lista}


class _FilaMala(Exception):
    pass


def _texto(valor) -> str:
    if valor is None:
        return ""
    if isinstance(valor, float) and valor.is_integer():
        valor = int(valor)
    return str(valor).strip()


def _fecha(valor) -> str:
    if isinstance(valor, datetime):
        valor = valor.date()
    if isinstance(valor, date):
        return f"{valor:%d/%m/%Y}"
    texto = _texto(valor)
    if m := re.fullmatch(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})", texto):
        dia, mes, anio = map(int, m.groups())
    elif m := re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?", texto):
        anio, mes, dia = map(int, m.groups())
    else:
        raise _FilaMala(f"«{texto}» no es una fecha")
    try:
        return f"{date(anio, mes, dia):%d/%m/%Y}"
    except ValueError:
        raise _FilaMala(f"«{texto}» no es una fecha") from None


def a_decimal(valor) -> Decimal:
    """Número de la celda, o texto como «1.234,56», «1234.56» o «$ 1.234»."""
    if isinstance(valor, bool):
        raise _FilaMala(f"«{valor}» no es un importe")
    if isinstance(valor, (int, float, Decimal)):
        return Decimal(str(valor))
    texto = re.sub(r"[\s$%]", "", _texto(valor))
    if "," in texto:
        texto = texto.replace(".", "").replace(",", ".")
    elif texto.count(".") > 1:
        texto = texto.replace(".", "")
    try:
        return Decimal(texto)
    except InvalidOperation:
        raise _FilaMala(f"«{_texto(valor)}» no es un importe") from None


def _importe(valor, largo: int) -> str:
    """Con dos decimales y coma, completado con ceros: «0000000001234,56»."""
    numero = a_decimal(valor).quantize(arciba.CENTAVO, ROUND_HALF_UP)
    if numero < 0:
        raise _FilaMala(f"el importe {numero} es negativo")
    texto = f"{numero:.2f}".replace(".", ",").zfill(largo)
    if len(texto) > largo:
        raise _FilaMala(f"el importe {numero} es demasiado grande")
    return texto


def _celda(campo: str, valor) -> str:
    largo = LARGO[campo]
    if campo in FECHAS:
        return _fecha(valor)
    if campo in IMPORTES or campo == "alicuota":
        return _importe(valor, largo)
    texto = _texto(valor)
    if campo in NUMEROS:
        digitos = arciba.solo_digitos(texto)
        if not digitos.isdigit():
            raise _FilaMala(f"«{texto}» tiene que ser un número")
        if campo == "inscripcion_ib" and arciba.es_generica(digitos):
            raise _FilaMala(f"«{texto}» es un número genérico, no una inscripción: verificá el CUIT y cargalo en Contribuyentes")
        texto = digitos.zfill(largo)
    elif campo in CODIGOS:
        texto = texto[:1] if re.fullmatch(r"\d(\s*[-–].*)?", texto) else texto  # «1 - Local» -> 1
    elif campo == "razon_social":
        texto = unicodedata.normalize("NFC", " ".join(texto.split()))[:largo]
    elif campo == "letra":
        texto = texto.upper()
    if len(texto) > largo:
        raise _FilaMala(f"«{texto}» tiene más de {largo} caracteres")
    return texto.ljust(largo)


def _registro(datos: dict[str, object], operacion: str) -> arciba.Registro:
    r: arciba.Registro = {}
    for campo, valor in datos.items():
        if campo == "tipo_operacion" or _texto(valor) == "":
            continue
        try:
            r[campo] = _celda(campo, valor)
        except _FilaMala as e:
            raise _FilaMala(f"{campo.replace('_', ' ').capitalize()}: {e}.") from None
    faltan = [c for c in OBLIGATORIOS if c not in r]
    if faltan:
        raise _FilaMala(f"Falta {', '.join(c.replace('_', ' ') for c in faltan)}.")

    # Lo que no vino se completa como en un TXT típico; la validación de siempre lo controla.
    r["tipo_operacion"] = operacion
    r.setdefault("letra", " ")
    r.setdefault("fecha_comprobante", r["fecha"])
    r.setdefault("certificado", " " * LARGO["certificado"])
    r.setdefault("tipo_documento", "3")
    r.setdefault("situacion_ib", " ")
    r.setdefault("inscripcion_ib", " " * LARGO["inscripcion_ib"])
    r.setdefault("otros_conceptos", _importe(0, LARGO["otros_conceptos"]))
    r.setdefault("iva", _importe(0, LARGO["iva"]))
    if "monto_sujeto" not in r:
        monto, iva, otros = (arciba.a_importe(r[c]) for c in ("monto_comprobante", "iva", "otros_conceptos"))
        r["monto_sujeto"] = _importe(max(monto - iva - otros, Decimal(0)), LARGO["monto_sujeto"])
    r.setdefault("total", r["practicada"])
    r.setdefault("aceptacion", " ")
    r.setdefault("fecha_aceptacion", " " * LARGO["fecha_aceptacion"])
    return r


def _columnas(filas: list[tuple]) -> tuple[int, dict[int, str]]:
    """Busca la fila de títulos: la primera que nombra la mayoría de los obligatorios."""
    for numero, fila in enumerate(filas, start=1):
        columnas: dict[int, str] = {}
        for i, titulo in enumerate(fila):
            campo = TITULOS.get(_normalizar(_texto(titulo)))
            if campo and campo not in columnas.values():
                columnas[i] = campo
        if sum(c in columnas.values() for c in OBLIGATORIOS) >= len(OBLIGATORIOS) // 2:
            return numero, columnas
    raise arciba.ArchivoInvalido(
        "No encontré los títulos de las columnas en las primeras filas.",
        ["La primera fila tiene que tener los títulos: Norma, Fecha, Tipo comprobante, Nro comprobante, "
         "Monto comprobante, Documento, Situacion iva, Razon social, Alicuota, Practicada…",
         "Descargá la plantilla para ver todas las columnas."],
    )


def es_excel(contenido: bytes) -> bool:
    return contenido[:4] == b"PK\x03\x04"


def leer(contenido: bytes, operacion: str) -> list[tuple[int, str]]:
    """(fila del Excel, línea AGIP). Si alguna fila no sirve, rechaza todo, como con el TXT."""
    if contenido[:4] == b"\xd0\xcf\x11\xe0":
        raise arciba.ArchivoInvalido("Es un Excel viejo (.xls): abrilo y guardalo como .xlsx.")
    try:
        libro = load_workbook(BytesIO(contenido), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError, OSError, ValueError) as e:
        raise arciba.ArchivoInvalido("No se pudo abrir el Excel.", [str(e)[:200]]) from None
    try:
        hoja = libro.worksheets[0]
        filas = hoja.iter_rows(values_only=True)
        primeras = [fila for _, fila in zip(range(FILAS_DE_TITULO), filas)]
        fila_titulos, columnas = _columnas(primeras)
        faltan = [c for c in OBLIGATORIOS if c not in columnas.values()]
        if faltan:
            raise arciba.ArchivoInvalido(
                f"Faltan columnas: {', '.join(c.replace('_', ' ').capitalize() for c in faltan)}.",
                [f"Fila {fila_titulos}: es la fila de títulos que encontré."],
            )
        lineas: list[tuple[int, str]] = []
        malas: list[str] = []
        otra = 0
        resto = primeras[fila_titulos:]
        todas = [*resto, *filas]
        for numero, fila in enumerate(todas, start=fila_titulos + 1):
            datos = {campo: fila[i] if i < len(fila) else None for i, campo in columnas.items()}
            if all(_texto(v) == "" for v in datos.values()):
                continue
            propia = _texto(datos.get("tipo_operacion"))[:1]
            if propia in (PERCEPCION, RETENCION) and propia != operacion:
                otra += 1
                continue
            try:
                lineas.append((numero, arciba.unir(_registro(datos, operacion), "RP")))
            except _FilaMala as e:
                malas.append(f"Fila {numero}: {e}")
    finally:
        libro.close()
    if otra:
        raise arciba.ArchivoInvalido(
            f"Hay {otra} {'fila' if otra == 1 else 'filas'} de {NOMBRES[RETENCION if operacion == PERCEPCION else PERCEPCION]} "
            f"en el Excel de {NOMBRES[operacion]}.",
            ["Cada Excel lleva un solo tipo: cargá percepciones y retenciones en su propio cuadro."],
        )
    if malas:
        raise arciba.ArchivoInvalido(
            f"El Excel tiene {len(malas)} {'fila' if len(malas) == 1 else 'filas'} con problemas.", malas[:20]
        )
    if not lineas:
        raise arciba.ArchivoInvalido("El Excel no tiene filas con datos.")
    return lineas


def plantilla(operacion: str) -> bytes:
    """Excel vacío con los títulos que se reconocen, para que el usuario sepa qué columnas van."""
    libro = Workbook()
    hoja = libro.active
    hoja.title = NOMBRES[operacion].capitalize()
    campos = [c for c, _ in arciba.CAMPOS_RP if c != "tipo_operacion"]
    hoja.append([c.replace("_", " ").capitalize() for c in campos])
    for i, campo in enumerate(campos, start=1):
        celda = hoja.cell(1, i)
        celda.font = Font(bold=campo in OBLIGATORIOS)
        hoja.column_dimensions[celda.column_letter].width = max(14, len(str(celda.value)) + 4)
    hoja.freeze_panes = "A2"
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()
