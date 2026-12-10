"""Retenciones de Ingresos Brutos para ARBA (régimen general, actividad 6, quincenal).

Se presentan dos veces por mes: 1.ª quincena del 1 al 15 y 2.ª del 16 a fin de mes.
El período se escribe AAAAMMQ: 2026112 es noviembre de 2026, 2.ª quincena.
Todas las líneas del lote van con la fecha de cierre de la quincena: el 15 en la 1.ª y el
último día del mes en la 2.ª (16/11/2026 -> 30/11/2026). Lo demás del renglón no se toca.

Llega un TXT con una línea por comprobante, separada por «;»:
    A comprobante ; B código ; C fecha ; D alícuota ; E importe (base)
Con él se arman:
- el Excel de revisión: A a F, E como número, F = D × E ÷ 100 y una fila de totales;
- el TXT con el nombre que pide ARBA (ER-<CUIT del agente>-<AAAAMMQ>-6-LOTE<n>.txt): cada
  renglón como vino salvo la fecha, que pasa a la de cierre; las líneas agregadas o editadas en
  la página van con el mismo formato;
- el ZIP con ese TXT, que es lo que se carga por lote en ARBA.
"""

from __future__ import annotations

import calendar
import io
import re
import zipfile
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from . import arciba
from .db import DATOS

CARPETA = DATOS / "retenciones"
ACTIVIDAD = "6"  # Régimen general de retenciones, quincenal
PERIODO_RE = re.compile(r"^(\d{4})(0[1-9]|1[0-2])([12])$")
NOMBRE_SALIDA = re.compile(r"^[\w .()-]+\.(txt|zip|xlsx)$", re.IGNORECASE)
CARPETA_RE = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{6}$")

AZUL = PatternFill("solid", fgColor="1B2F57")
GRIS = PatternFill("solid", fgColor="E8EDF5")
FINA = Side(style="thin", color="C9D3E3")
NUMERO = "#,##0.00"


@dataclass
class Linea:
    numero: int  # el renglón del archivo, desde 1
    comprobante: str
    codigo: str
    fecha_texto: str
    alicuota_texto: str
    importe_texto: str
    fecha: date
    alicuota: Decimal
    importe: Decimal
    cruda: str | None = None  # el renglón tal como vino en el archivo

    @property
    def retencion(self) -> Decimal:
        return self.alicuota * self.importe / 100


@dataclass
class Lectura:
    lineas: list[Linea]
    avisos: list[str] = field(default_factory=list)
    # Vino un comprobante por renglón. Si no (todo en un renglón, por ejemplo), el TXT se rearma.
    ordenado: bool = True

    @property
    def total_importe(self) -> Decimal:
        return sum((l.importe for l in self.lineas), Decimal(0))

    @property
    def total_retencion(self) -> Decimal:
        return sum((l.retencion for l in self.lineas), Decimal(0))


def numero(texto: str) -> Decimal:
    """«00000023302400.00», «00.90», «14012076,44» o «1.234,56» -> Decimal."""
    t = texto.strip().replace(" ", "")
    if "," in t and "." in t:
        # El último separador es el decimal; el otro, de miles.
        t = t.replace(".", "").replace(",", ".") if t.rfind(",") > t.rfind(".") else t.replace(",", "")
    elif "," in t:
        t = t.replace(",", ".")
    if not re.fullmatch(r"-?\d+(\.\d+)?", t):
        raise InvalidOperation(texto)
    return Decimal(t)


# Un comprobante: A;B;fecha;alícuota;importe con 2 decimales. Sirve para separar los que vienen
# pegados en un mismo renglón (el importe termina en sus 2 decimales y arranca el siguiente).
_REGISTRO = re.compile(r"\s*([^;\r\n]+?)\s*;\s*([^;\r\n]*?)\s*;\s*(\d{1,2}/\d{1,2}/\d{4})\s*;\s*([^;\r\n]*?)\s*;\s*(-?(?:\d{1,3}(?:\.\d{3})+,\d{2}|\d{1,3}(?:,\d{3})+\.\d{2}|\d+[.,]\d{2}))")


def registros(texto: str) -> tuple[list[str], bool]:
    """Los comprobantes del TXT, uno por elemento, en cualquier formato: uno por renglón, varios
    en un renglón separados por espacios, o todos pegados. Devuelve también si venía uno por renglón."""
    salida: list[str] = []
    ordenado = True
    for renglon in texto.splitlines():
        r = renglon.strip().strip("\x00\x1a")
        if not r:
            continue
        if r.count(";") <= 4:
            salida.append(renglon.rstrip("\r"))
            continue
        ordenado = False
        trozos = r.split()
        if all(x.count(";") == 4 for x in trozos):
            salida.extend(trozos)
            continue
        encontrados = list(_REGISTRO.finditer(r))
        resto = _REGISTRO.sub("", r).strip()
        if encontrados and not resto:
            salida.extend(";".join(m.groups()) for m in encontrados)
        else:
            salida.append(r)  # no se puede separar: queda el error de columnas
    return salida, ordenado


def leer(contenido: bytes) -> Lectura:
    texto = arciba.decodificar(contenido)
    lineas: list[Linea] = []
    errores: list[str] = []
    cientifica = 0
    crudas, ordenado = registros(texto)
    for n, cruda in enumerate(crudas, start=1):
        partes = [p.strip() for p in cruda.split(";")]
        if len(partes) != 5:
            errores.append(f"Línea {n}: tiene {len(partes)} columnas y tienen que ser 5 (A;B;C;D;E).")
            continue
        a, b, c, d, e = partes
        try:
            fecha = datetime.strptime(c, "%d/%m/%Y").date()
        except ValueError:
            errores.append(f"Línea {n}: la fecha «{c}» no es dd/mm/aaaa.")
            continue
        try:
            alicuota, importe = numero(d), numero(e)
        except InvalidOperation:
            errores.append(f"Línea {n}: la alícuota «{d}» o el importe «{e}» no es un número.")
            continue
        if re.search(r"\d[eE][+-]?\d", a):
            cientifica += 1
        lineas.append(Linea(n, a, b, c, d, e, fecha, alicuota, importe, cruda.rstrip("\r")))
    if errores:
        raise arciba.ArchivoInvalido("El TXT de retenciones tiene líneas que no se pueden leer.", errores[:50])
    if not lineas:
        raise arciba.ArchivoInvalido("El TXT de retenciones está vacío.")
    avisos = []
    if not ordenado:
        avisos.append(f"El TXT no traía un comprobante por renglón: se separaron {len(lineas)} comprobantes y al generar va uno por renglón.")
    if cientifica:
        avisos.append(
            f"En {cientifica} de {len(lineas)} líneas la columna A está en notación científica (p. ej. «{next(l.comprobante for l in lineas if 'E' in l.comprobante.upper())}»): "
            "el número de comprobante se perdió al abrir y guardar el TXT con Excel. Conviene pedir el TXT original."
        )
    return Lectura(lineas, avisos, ordenado)


# --- Quincenas ----------------------------------------------------------------------------------


def quincena_de(d: date) -> str:
    return f"{d:%Y%m}{1 if d.day <= 15 else 2}"


def cierre(periodo: str) -> date:
    """El último día de la quincena: el 15 en la 1.ª, fin de mes en la 2.ª."""
    anio, mes, q = validar_periodo(periodo)
    return date(anio, mes, 15 if q == 1 else calendar.monthrange(anio, mes)[1])


def al_cierre(lectura: Lectura, periodo: str) -> Lectura:
    """Pone en cada línea la fecha de cierre de la quincena (en el renglón también: solo la
    columna C, el resto queda como vino). Avisa cuántas cambió."""
    fin = cierre(periodo)
    texto = f"{fin:%d/%m/%Y}"
    lineas, cambiadas = [], 0
    for l in lectura.lineas:
        if l.fecha_texto == texto:
            lineas.append(l)
            continue
        cambiadas += 1
        cruda = None
        if l.cruda is not None:
            partes = l.cruda.split(";")
            partes[2] = partes[2].replace(l.fecha_texto, texto, 1)
            cruda = ";".join(partes)
        lineas.append(replace(l, fecha_texto=texto, fecha=fin, cruda=cruda))
    avisos = list(lectura.avisos)
    if cambiadas:
        cuantas = "1 línea" if cambiadas == 1 else f"{cambiadas} líneas"
        avisos.append(f"Se pasó la fecha de {cuantas} al {texto}, cierre de la {nombre_periodo(periodo)}.")
    return Lectura(lineas, avisos, lectura.ordenado)


def detectar_periodo(lectura: Lectura) -> str | None:
    """El AAAAMMQ de las fechas, o None si hay de más de una quincena."""
    periodos = {quincena_de(l.fecha) for l in lectura.lineas}
    return periodos.pop() if len(periodos) == 1 else None


def nombre_periodo(periodo: str) -> str:
    anio, mes, q = PERIODO_RE.match(periodo).groups()
    meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
             "septiembre", "octubre", "noviembre", "diciembre"]
    return f"{q}.ª quincena de {meses[int(mes) - 1]} {anio}"


def validar_periodo(periodo: str) -> tuple[int, int, int]:
    m = PERIODO_RE.match(periodo or "")
    if not m:
        raise arciba.ArchivoInvalido("El período va como AAAAMMQ: año, mes y quincena (1 o 2). Por ejemplo 2026112.")
    return int(m[1]), int(m[2]), int(m[3])


def fuera_de_periodo(lectura: Lectura, periodo: str) -> list[Linea]:
    return [l for l in lectura.lineas if quincena_de(l.fecha) != periodo]


def aviso_fuera(afuera: list[Linea], periodo: str) -> str:
    detalle = ", ".join(f"línea {l.numero} ({l.fecha_texto})" for l in afuera[:10])
    return (f"Se incluyeron {len(afuera)} líneas con fecha fuera de la {nombre_periodo(periodo)}: {detalle}."
            if len(afuera) != 1 else f"Se incluyó 1 línea con fecha fuera de la {nombre_periodo(periodo)}: {detalle}.")


def nombre_arba(cuit: str, periodo: str, lote: int) -> str:
    """ER-30709250538-2026112-6-LOTE1 (sin extensión)."""
    return f"ER-{cuit}-{periodo}-{ACTIVIDAD}-LOTE{lote}"


# --- Líneas editadas en la página --------------------------------------------------------------


def desde_filas(filas: list[dict], original: Lectura) -> Lectura:
    """Las líneas como quedaron en la página (editadas, agregadas o sacadas).

    Cada fila trae comprobante, código, fecha (dd/mm/aaaa), alícuota e importe; las que vinieron
    del archivo traen además «linea», su renglón. Si una fila del archivo quedó igual, se
    conserva su renglón original tal cual."""
    por_numero = {l.numero: l for l in original.lineas}
    lineas: list[Linea] = []
    errores: list[str] = []
    for i, f in enumerate(filas, start=1):
        if not isinstance(f, dict):
            errores.append(f"Fila {i}: no se puede leer.")
            continue
        a, b, c = (str(f.get(k) or "").strip() for k in ("comprobante", "codigo", "fecha"))
        d, e = str(f.get("alicuota") or "").strip(), str(f.get("importe") or "").strip()
        if ";" in a + b + c + d + e:
            errores.append(f"Fila {i}: no puede tener «;».")
            continue
        if not a or not b:
            errores.append(f"Fila {i}: faltan el comprobante o el código.")
            continue
        try:
            fecha = datetime.strptime(c, "%d/%m/%Y").date()
        except ValueError:
            errores.append(f"Fila {i}: la fecha «{c}» no es dd/mm/aaaa.")
            continue
        try:
            alicuota, importe = numero(d), numero(e)
        except InvalidOperation:
            errores.append(f"Fila {i}: la alícuota «{d}» o el importe «{e}» no es un número.")
            continue
        previa = por_numero.get(f.get("linea")) if isinstance(f.get("linea"), int) else None
        if previa and (previa.comprobante, previa.codigo, previa.fecha_texto, previa.alicuota, previa.importe) == (a, b, c, alicuota, importe):
            lineas.append(previa)
            continue
        ancho = len(previa.importe_texto) if previa and "." in previa.importe_texto and "," not in previa.importe_texto else 17
        d_txt, e_txt = f"{alicuota:05.2f}", f"{importe:0{ancho}.2f}"
        lineas.append(Linea(previa.numero if previa else 0, a, b, c, d_txt, e_txt, fecha, alicuota, importe))
    if errores:
        raise arciba.ArchivoInvalido("Hay filas que no se pueden usar.", errores[:50])
    if not lineas:
        raise arciba.ArchivoInvalido("No quedó ninguna línea para generar.")
    return Lectura(lineas, original.avisos, original.ordenado)


def armar_txt(lectura: Lectura, original: Lectura, contenido: bytes) -> bytes:
    """El original sin tocar si las líneas son las mismas; si no, uno nuevo con el mismo formato."""
    if original.ordenado and [id(l) for l in lectura.lineas] == [id(l) for l in original.lineas]:
        return contenido
    salto = "\n" if b"\n" in contenido and b"\r\n" not in contenido else "\r\n"
    renglones = [l.cruda or ";".join((l.comprobante, l.codigo, l.fecha_texto, l.alicuota_texto, l.importe_texto))
                 for l in lectura.lineas]
    final = salto if contenido.rstrip(b" \t").endswith(b"\n") or not original.ordenado else ""
    return (salto.join(renglones) + final).encode("cp1252", errors="replace")


# --- Excel ------------------------------------------------------------------------------------------


def armar_excel(lectura: Lectura, periodo: str | None = None) -> bytes:
    libro = Workbook()
    hoja = libro.active
    hoja.title = "Retenciones"
    titulos = ["A · Comprobante", "B · Código", "C · Fecha", "D · Alícuota", "E · Importe", "F · Retención"]
    hoja.append(titulos)
    for celda in hoja[1]:
        celda.font = Font(bold=True, color="FFFFFF")
        celda.fill = AZUL
        celda.alignment = Alignment(horizontal="center", vertical="center")
    for l in lectura.lineas:
        fila = hoja.max_row + 1
        # A, B y C quedan como vinieron (texto): «Conservá los datos originales».
        hoja.append([l.comprobante, l.codigo, l.fecha_texto, float(l.alicuota), float(l.importe), f"=D{fila}*E{fila}/100"])
        for col in "ABC":
            hoja[f"{col}{fila}"].data_type = "s"
        hoja[f"D{fila}"].number_format = "00.00"
        hoja[f"E{fila}"].number_format = NUMERO
        hoja[f"F{fila}"].number_format = NUMERO
    ultima = hoja.max_row
    total = ultima + 1
    hoja.append(["Totales", None, None, None, f"=SUM(E2:E{ultima})", f"=SUM(F2:F{ultima})"])
    for celda in hoja[total]:
        celda.font = Font(bold=True)
        celda.fill = GRIS
        celda.border = Border(top=Side(style="medium", color="1B2F57"))
    hoja[f"E{total}"].number_format = NUMERO
    hoja[f"F{total}"].number_format = NUMERO
    for fila in hoja.iter_rows(min_row=2, max_row=ultima):
        for celda in fila:
            celda.border = Border(bottom=FINA)
    for i, ancho in enumerate([18, 11, 12, 10, 20, 18], start=1):
        hoja.column_dimensions[get_column_letter(i)].width = ancho
    hoja.freeze_panes = "A2"
    hoja.auto_filter.ref = f"A1:F{ultima}"
    if periodo:
        hoja.oddHeader.center.text = f"Retenciones ARBA · {nombre_periodo(periodo)}"
    salida = io.BytesIO()
    libro.save(salida)
    return salida.getvalue()


# --- Generar y listar ---------------------------------------------------------------------------------


def generar(contenido: bytes, original: str, cuit: str, periodo: str, lote: int, filas: list[dict] | None = None) -> dict:
    """Guarda en datos/retenciones/<AAAAMMQ>/<fecha y hora>/ el original, el TXT con el
    nombre de ARBA, el ZIP y el Excel. Con «filas», usa las líneas como quedaron en la página.
    Las fechas de otra quincena no frenan nada: se generan igual y queda el aviso. Todas las
    líneas salen con la fecha de cierre de la quincena (ver al_cierre)."""
    cuit = arciba.solo_digitos(cuit)
    if not arciba.cuit_valido(cuit):
        raise arciba.ArchivoInvalido("El CUIT del agente no es válido: revisalo en Configuración.")
    validar_periodo(periodo)
    if not 1 <= lote <= 99:
        raise arciba.ArchivoInvalido("El lote va del 1 al 99.")
    del_archivo = leer(contenido)
    lectura = desde_filas(filas, del_archivo) if filas is not None else del_archivo
    afuera = fuera_de_periodo(lectura, periodo)
    if afuera:
        lectura = Lectura(lectura.lineas, [*lectura.avisos, aviso_fuera(afuera, periodo)], lectura.ordenado)
    lectura = al_cierre(lectura, periodo)
    txt = armar_txt(lectura, del_archivo, contenido)

    base = nombre_arba(cuit, periodo, lote)
    momento = datetime.now()
    while (carpeta := CARPETA / periodo / f"{momento:%Y-%m-%d_%H%M%S}").exists():
        momento += timedelta(seconds=1)  # dos generaciones en el mismo segundo no se pisan
    carpeta.mkdir(parents=True)
    original = _nombre_seguro(original) or "original.txt"
    (carpeta / f"original - {original}").write_bytes(contenido)
    (carpeta / f"{base}.txt").write_bytes(txt)
    with zipfile.ZipFile(carpeta / f"{base}.zip", "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(f"{base}.txt", txt)
    (carpeta / f"Retenciones {periodo}.xlsx").write_bytes(armar_excel(lectura, periodo))
    return {"carpeta": carpeta.name, **resumen(lectura, periodo), "txt": f"{base}.txt", "zip": f"{base}.zip",
            "editado": txt != contenido}


def resumen(lectura: Lectura, periodo: str | None) -> dict:
    return {
        "periodo": periodo,
        "periodo_nombre": nombre_periodo(periodo) if periodo else None,
        "lineas": len(lectura.lineas),
        "total_importe": f"{lectura.total_importe.quantize(Decimal('0.01'))}",
        "total_retencion": f"{lectura.total_retencion.quantize(Decimal('0.01'))}",
        "avisos": lectura.avisos,
        "filas": [
            {"linea": l.numero, "comprobante": l.comprobante, "codigo": l.codigo, "fecha": l.fecha_texto,
             "alicuota": f"{l.alicuota}", "importe": f"{l.importe}", "retencion": f"{l.retencion.quantize(Decimal('0.01'))}"}
            for l in lectura.lineas
        ],
    }


def revisar(contenido: bytes) -> dict:
    """Lo que la página muestra antes de generar: el período que sale de las fechas y los totales."""
    lectura = leer(contenido)
    return resumen(lectura, detectar_periodo(lectura))


def listar() -> list[dict]:
    """Lo generado, de lo más nuevo a lo más viejo."""
    if not CARPETA.is_dir():
        return []
    lista = []
    for periodo in sorted((p for p in CARPETA.iterdir() if p.is_dir() and PERIODO_RE.match(p.name)), reverse=True):
        for carpeta in sorted((c for c in periodo.iterdir() if c.is_dir() and CARPETA_RE.match(c.name)), reverse=True):
            archivos = sorted(a.name for a in carpeta.iterdir() if a.is_file())
            zips = [a for a in archivos if a.lower().endswith(".zip")]
            lista.append({"periodo": periodo.name, "periodo_nombre": nombre_periodo(periodo.name),
                          "carpeta": carpeta.name, "archivos": archivos, "zip": zips[0] if zips else None})
    return lista


def ruta(periodo: str, carpeta: str, archivo: str) -> Path | None:
    """Un archivo generado, solo si es uno de los listados (no hay forma de pedir otra ruta)."""
    if not (PERIODO_RE.match(periodo) and CARPETA_RE.match(carpeta) and NOMBRE_SALIDA.match(archivo)):
        return None
    camino = CARPETA / periodo / carpeta / archivo
    return camino if camino.is_file() else None


def ultimo_zip(periodo: str) -> Path | None:
    for item in listar():
        if item["periodo"] == periodo and item["zip"]:
            return CARPETA / periodo / item["carpeta"] / item["zip"]
    return None


def _nombre_seguro(nombre: str) -> str:
    nombre = Path(nombre or "").name
    nombre = re.sub(r"[^\w .()-]", "_", nombre)[:120]
    return nombre if nombre.lower().endswith(".txt") else (nombre + ".txt" if nombre else "")
