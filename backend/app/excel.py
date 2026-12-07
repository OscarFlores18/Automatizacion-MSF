"""Excel de revisión. El proceso nunca lo vuelve a leer: el TXT no sale de acá."""

from __future__ import annotations

from copy import copy
from io import BytesIO

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from . import arciba
from .db import Contribuyente
from .servicio import ENCONTRADA, Evaluacion, totales

AMARILLO = PatternFill("solid", fgColor="FFF2CC")
NARANJA = PatternFill("solid", fgColor="F8CBAD")
AZUL = PatternFill("solid", fgColor="1B2F57")
FILAS_POR_HOJA = 1_000_000  # el tope de Excel es 1.048.576
IMPORTES = {"monto_comprobante", "otros_conceptos", "iva", "monto_sujeto", "alicuota",
            "practicada", "total", "monto_nc", "a_deducir"}
ARCHIVOS = {"P": "Percepciones", "R": "Retenciones", "NC": "Notas de crédito"}
SITUACIONES = {"1": "Local", "2": "Convenio Multilateral", "4": "No inscripto", "5": "Reg. Simplificado"}


def _celda(hoja, valor, relleno=None):
    texto = isinstance(valor, str)
    celda = WriteOnlyCell(hoja, value=ILLEGAL_CHARACTERS_RE.sub("", valor) if texto else valor)
    if texto:
        celda.data_type = "s"  # texto siempre: ni fórmulas ni CUIT convertidos en número
    importe = not texto and not isinstance(valor, int)
    # Armar un estilo es lo más lento de openpyxl y hay muy pocos distintos:
    # se arma uno por combinación y se comparte dentro del libro.
    estilos = hoja.parent.__dict__.setdefault("_estilos_arciba", {})
    clave = (relleno.fgColor.rgb if relleno else None, importe)
    if clave not in estilos:
        if importe:
            celda.number_format = "#,##0.00"
        if relleno:
            celda.fill = relleno
        estilos[clave] = copy(celda._style)
    celda._style = estilos[clave]
    return celda


def _nueva(libro: Workbook, titulo: str, columnas: list[str]):
    hoja = libro.create_sheet(titulo)
    hoja.freeze_panes = "A2"
    for i, columna in enumerate(columnas, start=1):
        hoja.column_dimensions[get_column_letter(i)].width = max(16, len(columna) + 4)
    encabezado = [_celda(hoja, columna, AZUL) for columna in columnas]
    for celda in encabezado:
        celda._style = copy(celda._style)  # es compartido: no tocar el original
        celda.font = Font(bold=True, color="FFFFFF")
    hoja.append(encabezado)
    return hoja


def _hoja(libro: Workbook, titulo: str, columnas: list[str], filas) -> None:
    """``filas``: pares (valores, relleno o None). Si no entran, sigue en otra hoja."""
    hoja, escritas, parte = _nueva(libro, titulo, columnas), 0, 1
    for valores, relleno in filas:
        if escritas == FILAS_POR_HOJA:
            parte += 1
            hoja, escritas = _nueva(libro, f"{titulo} {parte}", columnas), 0
        hoja.append([_celda(hoja, v, relleno) for v in valores])
        escritas += 1


def _valor(registro: arciba.Registro, campo: str):
    texto = registro[campo]
    if campo in IMPORTES:
        importe = arciba.a_importe(texto)
        return texto if importe is None else importe
    return texto.strip()


def _titulo(campo: str) -> str:
    return campo.replace("_", " ").capitalize()


def armar_excel(periodo_id: str, ev: Evaluacion, contribuyentes: dict[str, Contribuyente]) -> bytes:
    libro = Workbook(write_only=True)
    t = totales(ev)
    _hoja(libro, "Resumen", ["Concepto", "Valor"], [
        (["Período", periodo_id], None),
        (["Percepciones", t["percepciones"]], None),
        (["Retenciones", t["retenciones"]], None),
        (["Notas de crédito incluidas", t["notas_incluidas"]], None),
        (["Estimado a pagar (fórmula a confirmar)", t["estimado"]], None),
        (["Notas de crédito no encontradas", t["notas_no_encontradas"]], NARANJA),
        (["Errores", ev.errores], None),
        (["Identificaciones reemplazadas", ev.reemplazos], None),
    ])

    campos = [c for c, _ in arciba.CAMPOS_RP]
    _hoja(libro, "Movimientos", ["Línea", *map(_titulo, campos)],
          (([linea, *(_valor(r, c) for c in campos)], AMARILLO) for linea, r in ev.operaciones))

    campos_nc = [c for c, _ in arciba.CAMPOS_NC]
    decision = {True: "Incluida", False: "Excluida", None: "Pendiente"}
    _hoja(libro, "Notas de crédito", ["Línea", "Estado", "Decisión", "Detalle", "Nota", *map(_titulo, campos_nc)], (
        ([n.linea, _titulo(n.estado), decision[n.incluida], n.detalle, n.nota or "",
          *(_valor(n.registro, c) for c in campos_nc)],
         AMARILLO if n.estado == ENCONTRADA else NARANJA)
        for n in ev.notas
    ))

    _hoja(libro, "Contribuyentes", ["Documento", "Razón social", "Situación IB", "N.º inscripción", "Verificado"], (
        ([c.documento, c.razon_social, SITUACIONES.get(c.situacion or "", "Sin definir"), c.inscripcion or "",
          f"{c.verificado:%d/%m/%Y}" if c.verificado else "No"],
         None if c.situacion and c.inscripcion else NARANJA)
        for c in sorted(contribuyentes.values(), key=lambda c: c.documento)
    ))

    _hoja(libro, "Errores y avisos", ["Nivel", "Archivo", "Línea", "Documento", "Campo", "Mensaje"], (
        ([p["nivel"].capitalize(), ARCHIVOS.get(p["archivo"], p["archivo"]), p["linea"], p["documento"], _titulo(p["campo"]), p["mensaje"]], None)
        for p in ev.problemas
    ))
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()
