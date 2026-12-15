"""Excel de revisión. El proceso nunca lo vuelve a leer: el TXT no sale de acá."""

from __future__ import annotations

from copy import copy
from datetime import date
from decimal import Decimal
from io import BytesIO

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from . import arciba
from .db import Contribuyente
from .servicio import ANTIGUEDADES, ENCONTRADA, Evaluacion, clientes_a_corregir, totales

AMARILLO = PatternFill("solid", fgColor="FFF2CC")
NARANJA = PatternFill("solid", fgColor="F8CBAD")
AZUL = PatternFill("solid", fgColor="1B2F57")
FILAS_POR_HOJA = 1_000_000  # el tope de Excel es 1.048.576
IMPORTES = {"monto_comprobante", "otros_conceptos", "iva", "monto_sujeto", "alicuota",
            "practicada", "total", "monto_nc", "a_deducir"}
ARCHIVOS = {"P": "Percepciones", "R": "Retenciones", "NC": "Notas de crédito"}
SITUACIONES = arciba.SITUACIONES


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
        # ``relleno`` puede ser uno para toda la fila o una lista, uno por celda.
        hoja.append([_celda(hoja, v, relleno[i] if isinstance(relleno, list) else relleno) for i, v in enumerate(valores)])
        escritas += 1


def _valor(registro: arciba.Registro, campo: str):
    texto = registro[campo]
    if campo in IMPORTES:
        importe = arciba.a_importe(texto)
        return texto if importe is None else importe
    return texto.strip()


def _titulo(campo: str) -> str:
    return campo.replace("_", " ").capitalize()


def _d(texto: str | None):
    return Decimal(texto) if texto is not None else ""


def armar_excel(periodo_id: str, ev: Evaluacion, contribuyentes: dict[str, Contribuyente], mayor: dict | None = None) -> bytes:
    """``mayor``: el cruce con el Libro Mayor (servicio.analizar_mayor). En amarillo, lo que está en los dos."""
    libro = Workbook(write_only=True)
    t = totales(ev)
    cruzado = bool(mayor and mayor.get("cargado") and not mayor.get("error"))
    en_mayor = {tuple(x) for x in mayor["lineas_en_mayor"]} if cruzado else set()
    resumen_mayor = []
    if cruzado:
        p, a = mayor["pago"], mayor["a_pagar"]
        resumen_mayor = [
            (["Libro Mayor: saldo al cierre del mes anterior", _d(mayor["saldo_anterior"])], None),
            (["Libro Mayor: pago del mes anterior" + ("" if p["elegido"] else " (sin confirmar)"), _d(p["importe"])],
             None if p["elegido"] is not None else NARANJA),
            (["A pagar del mes según el TXT", _d(a["segun_txt"])], None),
            (["A pagar del mes según el Libro Mayor", _d(a["segun_mayor"])], None),
            (["Diferencia TXT − Libro Mayor", _d(a["diferencia"])], None if a["diferencia"] == "0.00" else NARANJA),
            (["Movimientos en el TXT y en el Libro Mayor", mayor["cruce"]["en_los_dos"]], AMARILLO),
            (["Movimientos del mes solo en el Libro Mayor", mayor["cruce"]["solo_mayor"]], None),
            (["Movimientos que se neutralizan dentro del mayor", mayor["cruce"]["neutralizadas"]], AMARILLO),
        ]
    elif mayor and mayor.get("cargado"):
        resumen_mayor = [(["Libro Mayor", "No se pudo leer: " + mayor["error"]], NARANJA)]
    _hoja(libro, "Resumen", ["Concepto", "Valor"], [
        (["Período", periodo_id], None),
        (["Percepciones", t["percepciones"]], None),
        (["Retenciones", t["retenciones"]], None),
        (["Notas de crédito incluidas", t["notas_incluidas"]], None),
        (["Estimado a pagar (fórmula a confirmar)", t["estimado"]], None),
        (["Notas de crédito no encontradas", t["notas_no_encontradas"]], NARANJA),
        (["Errores", ev.errores], None),
        (["Identificaciones reemplazadas", ev.reemplazos], None),
        *resumen_mayor,
    ])

    campos = [c for c, _ in arciba.CAMPOS_RP]
    _hoja(libro, "Movimientos", ["Línea", "En el Libro Mayor", *map(_titulo, campos)],
          (([linea, ("Sí" if ("RP", linea) in en_mayor else "No") if cruzado else "Sin mayor",
             *(_valor(r, c) for c in campos)], AMARILLO if ("RP", linea) in en_mayor else None)
           for linea, r in ev.operaciones))

    campos_nc = [c for c, _ in arciba.CAMPOS_NC]
    decision = {True: "Incluida", False: "Excluida", None: "Pendiente"}
    _hoja(libro, "Notas de crédito", ["Línea", "Estado", "Período de la factura", "Decisión", "Detalle", "Nota",
                                      "En el Libro Mayor", *map(_titulo, campos_nc)], (
        ([n.linea, _titulo(n.estado), ANTIGUEDADES.get(n.antiguedad or "", "Sin fecha"), decision[n.incluida],
          n.detalle, n.nota or "", ("Sí" if ("NC", n.linea) in en_mayor else "No") if cruzado else "Sin mayor",
          *(_valor(n.registro, c) for c in campos_nc)],
         AMARILLO if n.estado == ENCONTRADA else NARANJA)
        for n in ev.notas
    ))

    if cruzado:
        tipos = {"pago": "Pago del mes anterior", "nota": "Nota de crédito", "operacion": "Percepción o retención",
                 "neutralizada": "Se neutraliza", "cargo": "Cargo sin cruzar", "abono": "Abono sin cruzar",
                 "fuera": "De otro mes"}
        _hoja(libro, "Libro Mayor", ["Fila", "Fecha", "Descripción", "Comprobante", "Cargo", "Abono", "Saldo",
                                     "Tipo", "En el TXT", "Línea del TXT", "CUIT", "Comprobante del TXT",
                                     "Se neutraliza con la fila", "Amarillo en el original"], (
            ([m["fila"], m["fecha"], m["descripcion"], m["comprobante"], _d(m["cargo"]), _d(m["abono"]), _d(m["saldo"]),
              tipos[m["tipo"]], "Sí" if m["en_txt"] else "No",
              m["txt"]["linea"] if m["txt"] else "", m["txt"]["documento"] if m["txt"] else "",
              m["txt"]["comprobante"] if m["txt"] else "", m["neutraliza_con"] or "",
              "Sí" if m["marcado_original"] else "No"],
             AMARILLO if m["amarillo"] else None)
            for m in mayor["movimientos"]
        ))

    _hoja(libro, "Cambios en el TXT", ["Archivo", "Línea", "CUIT", "Comprobante", "Campo", "Valor original",
                                       "Valor corregido", "Motivo"], (
        ([ARCHIVOS.get(c["archivo"], c["archivo"]), c["linea"], c["documento"], c["comprobante"], _titulo(c["campo"]),
          c["original"], c["corregido"], c["motivo"]], None if "aprobado el" in c["motivo"] else AMARILLO)
        for c in ev.cambios
    ))

    _hoja(libro, "Contribuyentes", ["Documento", "Razón social", "Situación IB", "N.º inscripción", "Aprobado",
                                    "Fuente", "Responsable"], (
        ([c.documento, c.razon_social, SITUACIONES.get(c.situacion or "", "Sin definir"), c.inscripcion or "",
          f"{c.verificado:%d/%m/%Y}" if c.verificado else "No", c.fuente or "", c.responsable or ""],
         None if c.situacion and c.inscripcion else NARANJA)
        for c in sorted(contribuyentes.values(), key=lambda c: c.documento)
    ))

    _hoja_a_corregir(libro, clientes_a_corregir(ev, contribuyentes))

    _hoja(libro, "Errores y avisos", ["Nivel", "Archivo", "Línea", "Documento", "Campo", "Mensaje"], (
        ([p["nivel"].capitalize(), ARCHIVOS.get(p["archivo"], p["archivo"]), p["linea"], p["documento"], _titulo(p["campo"]), p["mensaje"]], None)
        for p in ev.problemas
    ))
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()


def _hoja_a_corregir(libro: Workbook, filas: list[dict]) -> None:
    """Lo que hay que corregir en los datos maestros de SAP (lo corrige San Fernando, no nosotros)."""
    _hoja(libro, "Para corregir en SAP", [
        "CUIT", "Razón social", "Situación en SAP", "N.º inscripción en SAP",
        "Situación correcta", "N.º inscripción correcto", "Motivo",
    ], (
        ([f["documento"], f["razon_social"], SITUACIONES.get(f["situacion"], f["situacion"]), f["inscripcion"],
          SITUACIONES.get(f["situacion_correcta"] or "", ""), f["inscripcion_correcta"] or "", f["motivo"]],
         NARANJA if f["situacion_correcta"] is None else None)
        for f in filas
    ))


def armar_a_corregir(filas: list[dict]) -> bytes:
    """Un Excel solo con los clientes a corregir, para mandar al sector de datos maestros."""
    libro = Workbook(write_only=True)
    _hoja_a_corregir(libro, filas)
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()


COLORES = {"amarillo": AMARILLO, "naranja": NARANJA}
VERDE = PatternFill("solid", fgColor="E2EFDA")


def armar_depuracion(periodo_id: str, dep: dict, solo: set[str] | None = None) -> bytes:
    """El Excel de la depuración con el Libro Mayor (servicio.depurar). ``solo``: qué hojas van (None = todas)."""
    libro = Workbook(write_only=True)

    def hoja(titulo: str, columnas: list[str], filas) -> None:
        if solo is None or titulo in solo:
            _hoja(libro, titulo, columnas, filas)
    t, d = dep["totales"], dep["descuento"]
    nc = dep["notas_no_encontradas"]
    hoja("Resumen", ["Concepto", "Valor"], [
        (["Período", periodo_id], None),
        (["Percepciones y retenciones del TXT original", _d(t["txt_rp"])], None),
        (["Notas de crédito del TXT original", _d(t["txt_nc"])], None),
        (["A pagar según el TXT original", _d(t["txt_a_pagar"])], None),
        (["Notas de crédito no encontradas en el mayor (naranja)", nc["cantidad"]], NARANJA),
        (["Total de esas notas de crédito", _d(nc["total"])], NARANJA),
        ([f"Se descuenta de «{dep['cliente']}»: líneas del TXT", len(d["elegidas"])], NARANJA),
        (["Suma de esas líneas", _d(d["suma_elegidas"])], NARANJA),
        (["Diferencia contra las notas no encontradas", _d(d["diferencia"])], NARANJA if d["diferencia"] != "0.00" else None),
        (["Sacado del TXT por amarillo (percepciones y retenciones)", _d(t["sacado_amarillo_rp"])], AMARILLO),
        (["Sacado del TXT por amarillo (notas de crédito)", _d(t["sacado_amarillo_nc"])], AMARILLO),
        (["Sacado del TXT por naranja", _d(t["sacado_naranja"])], NARANJA),
        (["Percepciones y retenciones del TXT final", _d(t["final_rp"])], VERDE),
        (["Notas de crédito del TXT final", _d(t["final_nc"])], VERDE),
        (["A pagar según el TXT final", _d(t["final_a_pagar"])], VERDE),
        (["Líneas del TXT final (percepciones y retenciones)", t["lineas_rp"]], None),
        (["Líneas del TXT final (notas de crédito)", t["lineas_nc"]], None),
        (["Movimientos del mayor en amarillo", dep["conteo_mayor"]["amarillo"]], AMARILLO),
        (["Movimientos del mayor en naranja", dep["conteo_mayor"]["naranja"]], NARANJA),
        *[(["Aviso", a], NARANJA) for a in dep["avisos"]],
    ])

    hoja("Sacado del TXT", ["Color", "Archivo", "Línea", "CUIT", "Razón social", "Comprobante", "Fecha",
                                    "Importe", "Motivo"], (
        ([e["color"].capitalize(), ARCHIVOS.get(e["archivo"], "Percepciones y retenciones"), e["linea"], e["documento"],
          e["razon_social"], e["comprobante"], e["fecha"], _d(e["importe"]), e["motivo"]], COLORES[e["color"]])
        for e in dep["eliminadas"]
    ))

    columnas = ["Fila", "Fecha", "Descripción", "Comprobante", "Cargo", "Abono", "Saldo", "Color", "Motivo",
                "Se neutraliza con la fila", "En el TXT (línea)", "Del mes"]

    def fila_mayor(m):
        return ([m["fila"], m["fecha"], m["descripcion"], m["comprobante"], _d(m["cargo"]), _d(m["abono"]), _d(m["saldo"]),
                 (m["color"] or "").capitalize(), m["motivo"] or ("Pago del mes anterior" if m["tipo"] == "pago" else ""),
                 m["neutraliza_con"] or "", (f"{m['txt']['archivo']} {m['txt']['linea']}" if m["txt"] else ""),
                 "Sí" if m["del_mes"] else "No"], COLORES.get(m["color"]))

    hoja("Libro Mayor con colores", columnas, (fila_mayor(m) for m in dep["mayor"]))
    hoja("Libro Mayor depurado", columnas, (fila_mayor(m) for m in dep["mayor"] if not m["se_saca"]))

    titulos_rp = ["Línea", *[_titulo(c) for c, _ in arciba.CAMPOS_RP]]
    hoja("TXT final", titulos_rp, (
        ([linea, *[_valor(r, c) for c, _ in arciba.CAMPOS_RP]], None) for linea, r in dep["final_rp"]
    ))
    hoja("TXT final NC", ["Línea", *[_titulo(c) for c, _ in arciba.CAMPOS_NC]], (
        ([linea, *[_valor(r, c) for c, _ in arciba.CAMPOS_NC]], None) for linea, r in dep["final_nc"]
    ))
    hoja("Correcciones 1-2-4", ["Línea", "CUIT", "Razón social", "Campo", "Antes", "Después", "Motivo"], (
        ([c["linea"], c["documento"], c["razon_social"], _titulo(c["campo"]), c["antes"], c["despues"], c["motivo"]], None)
        for c in dep["correcciones"]
    ))
    hoja("A verificar en AGIP", ["CUIT", "Razón social", "N.º que trae", "Líneas", "Importe",
                                         "Qué hacer"], (
        ([v["documento"], v["razon_social"], v["inscripcion"], v["lineas"], _d(v["importe"]),
          "Buscar en AGIP: CM o RS = 2 con CUIT; IB = 1 con su Nro. inscrip. (11 cifras); No inscripto = 4 con 11 ceros"],
         NARANJA)
        for v in dep["a_verificar"]
    ))
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()


# Qué hojas lleva cada archivo que se baja por separado.
HOJAS_EXCEL_FINAL = {"TXT final", "TXT final NC", "Correcciones 1-2-4", "A verificar en AGIP"}
HOJAS_ELIMINADOS = {"Resumen", "Sacado del TXT"}


def mayor_marcado(contenido: bytes, dep: dict) -> bytes:
    """El Libro Mayor tal como se cargó, con las filas en amarillo o naranja y dos columnas al final:
    la marca y por qué. El archivo original no se toca: esto es una copia."""
    from openpyxl import load_workbook

    libro = load_workbook(BytesIO(contenido))
    hoja = libro.worksheets[0]
    ultima = hoja.max_column
    fila_titulos = dep.get("fila_titulos_mayor") or 1
    hoja.cell(fila_titulos, ultima + 1, "Marca").font = Font(bold=True)
    hoja.cell(fila_titulos, ultima + 2, "Por qué").font = Font(bold=True)
    for m in dep["mayor"]:
        relleno = COLORES.get(m["color"])
        if not relleno:
            continue
        for columna in range(1, ultima + 3):
            hoja.cell(m["fila"], columna).fill = copy(relleno)
        hoja.cell(m["fila"], ultima + 1, m["color"].capitalize())
        hoja.cell(m["fila"], ultima + 2, m["motivo"] or "")
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()


# --- El Excel de cada paso de la revisión, y su vista previa ------------------------------------

CELESTE = PatternFill("solid", fgColor="DDEBF7")  # 1 que falta buscar en AGIP
PASOS_EXCEL = ("conciliacion", "calculo", "clasificacion", "archivos")
NOMBRES_PASO = {"conciliacion": "Conciliacion", "calculo": "Calculo", "clasificacion": "Clasificacion", "archivos": "Final"}


def _libro_bytes(libro: Workbook) -> bytes:
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()


def excel_txt_paso(paso: str, dep: dict) -> bytes:
    """El Excel del TXT como va quedando en cada paso:
    - Conciliación: el TXT de SAP entero, con lo amarillo y lo naranja pintado.
    - Cálculo: lo que queda sin lo amarillo ni lo naranja, con el total.
    - Clasificación y Archivos finales: el TXT final, con las categorías y códigos que cambiaron en
      verde y los 1 que faltan buscar en AGIP en celeste."""
    libro = Workbook(write_only=True)
    campos = [c for c, _ in arciba.CAMPOS_RP]
    titulos = ["Línea", *map(_titulo, campos)]
    if paso == "conciliacion":
        _hoja(libro, "TXT con colores", [*titulos, "Color", "Por qué"], (
            ([o["linea"], *(_valor(o["registro"], c) for c in campos), (o["color"] or "").capitalize(), o["motivo"] or ""],
             COLORES.get(o["color"]))
            for o in dep["txt_original"]
        ))
    elif paso == "calculo":
        quedan = [o for o in dep["txt_original"] if not o["color"]]
        total = sum((arciba.a_importe(o["registro"]["total"]) or Decimal(0) for o in quedan), Decimal("0.00"))
        _hoja(libro, "TXT sin amarillo ni naranja", titulos, [
            *(([o["linea"], *(_valor(o["registro"], c) for c in campos)], None) for o in quedan),
            (["Total", *[total if c == "total" else "" for c in campos]], VERDE),
        ])
    else:
        detalle = {d["linea"]: d for d in dep["final_detalle"]}

        def colores(linea: int) -> list | None:
            d = detalle.get(linea)
            if not d:
                return None
            if d["estado"] == "revisar":
                return CELESTE
            if d["estado"] != "corregido":
                return None
            cambio = {"situacion_ib": d["situacion"] != d["situacion_antes"],
                      "inscripcion_ib": d["inscripcion"] != d["inscripcion_antes"],
                      "iva": d["iva_movido"], "otros_conceptos": d["iva_movido"]}
            return [None, *[VERDE if cambio.get(c) else None for c in campos], VERDE, None]

        _hoja(libro, "TXT final", [*titulos, "Qué cambió", "AGIP"], (
            ([linea, *(_valor(r, c) for c in campos), (detalle.get(linea) or {}).get("motivo") or "",
              AGIP_TEXTO.get((detalle.get(linea) or {}).get("agip", ""), "")], colores(linea))
            # En el mismo orden que el TXT final (por fecha, como lo exige AGIP): la fila 2 es la línea 1 del TXT.
            for linea, r in sorted(dep["final_rp"], key=lambda x: arciba.a_fecha(x[1]["fecha"]) or date.max)
        ))
    return _libro_bytes(libro)


AGIP_TEXTO = {"pendiente": "Falta buscar", "no_hace_falta": "No hace falta", "IB": "IB", "CM": "CM", "RS": "RS",
              "NI": "No inscripto", "CM_RS": "CM o RS", "verificado": "Verificado"}


def excel_mayor_paso(paso: str, contenido: bytes, dep: dict) -> bytes:
    """El Libro Mayor en cada paso: en Conciliación, pintado; después, sin lo amarillo ni lo naranja."""
    from openpyxl import load_workbook

    marcado = mayor_marcado(contenido, dep)
    if paso == "conciliacion":
        return marcado
    libro = load_workbook(BytesIO(marcado))
    hoja = libro.worksheets[0]
    for fila in sorted((m["fila"] for m in dep["mayor"] if m["se_saca"]), reverse=True):
        hoja.delete_rows(fila)
    return _libro_bytes(libro)


def excel_paso(paso: str, contenido_mayor: bytes, dep: dict) -> bytes:
    """El Excel de cada paso, en un solo libro: la hoja «Libro Mayor» (con sus colores) y la hoja «TXT».
    En Archivos finales es el Excel del TXT final y nada más: las mismas líneas que el TXT que se sube."""
    from openpyxl import load_workbook

    if paso == "archivos":
        return excel_txt_paso(paso, dep)

    libro = load_workbook(BytesIO(excel_mayor_paso(paso, contenido_mayor, dep)))
    mayor = libro.worksheets[0]
    mayor.title = "Libro Mayor"
    for otra in libro.worksheets[1:]:
        libro.remove(otra)
    origen = load_workbook(BytesIO(excel_txt_paso(paso, dep))).worksheets[0]
    txt = libro.create_sheet("TXT")
    txt.freeze_panes = "A2"
    for fila in origen.iter_rows():
        for c in fila:
            nueva = txt.cell(c.row, c.column, c.value)
            if c.has_style:
                nueva.fill, nueva.font, nueva.number_format = copy(c.fill), copy(c.font), c.number_format
    for letra, dim in origen.column_dimensions.items():
        txt.column_dimensions[letra].width = dim.width
    return _libro_bytes(libro)


def _rgb(color) -> str | None:
    if color is None or getattr(color, "type", None) != "rgb" or not isinstance(color.rgb, str):
        return None
    return color.rgb[-6:].upper()


def _mostrar(celda) -> str:
    from datetime import date, datetime

    v = celda.value
    if v is None:
        return ""
    if isinstance(v, datetime):
        return f"{v:%d/%m/%Y}"
    if isinstance(v, date):
        return f"{v:%d/%m/%Y}"
    if isinstance(v, bool):
        return "Sí" if v else "No"
    if isinstance(v, (float, Decimal)) or (isinstance(v, int) and "0.00" in (celda.number_format or "")):
        return f"{Decimal(str(v)):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return str(v)


def vista_excel(contenido: bytes, filas_titulos: list[int]) -> list[dict]:
    """Todas las hojas enteras del Excel: valores como en Excel (2 decimales y punto de miles) y colores.
    ``filas_titulos``: en qué fila están los títulos de cada hoja."""
    from openpyxl import load_workbook

    libro = load_workbook(BytesIO(contenido))
    return [_vista_hoja(hoja, filas_titulos[i] if i < len(filas_titulos) else 1)
            for i, hoja in enumerate(libro.worksheets)]


def _vista_hoja(hoja, fila_titulos: int) -> dict:
    columnas = hoja.max_column
    total = hoja.max_row

    def fila(n: int) -> dict:
        celdas = []
        for c in range(1, columnas + 1):
            celda = hoja.cell(n, c)
            fondo = _rgb(celda.fill.fgColor) if celda.fill and celda.fill.fill_type == "solid" else None
            item = {"v": _mostrar(celda)}
            if fondo and fondo not in ("FFFFFF", "000000"):
                item["f"] = fondo
            letra = _rgb(celda.font.color) if celda.font else None
            if letra and letra != "000000":
                item["l"] = letra
            if celda.font and celda.font.bold:
                item["b"] = True
            celdas.append(item)
        return {"n": n, "celdas": celdas}

    # Filas pintadas, por color (una fila cuenta por el primer color conocido que tenga).
    conocidos = {"FFF2CC": "amarillo", "F8CBAD": "naranja", "E2EFDA": "verde", "DDEBF7": "celeste"}
    colores: dict[str, int] = {}
    for n in range(fila_titulos + 1, total + 1):
        for c in range(1, columnas + 1):
            f = hoja.cell(n, c).fill
            clave = conocidos.get(_rgb(f.fgColor) or "") if f and f.fill_type == "solid" else None
            if clave:
                colores[clave] = colores.get(clave, 0) + 1
                break
    return {
        "hoja": hoja.title,
        "letras": [get_column_letter(c) for c in range(1, columnas + 1)],
        "titulos": fila(fila_titulos) if fila_titulos <= total else None,
        "fila_titulos": fila_titulos,
        "filas": [fila(n) for n in range(1, total + 1)],
        "total": total,
        "colores": colores,
    }
