"""Percepciones de Ingresos Brutos para ARBA (actividad 7, método percibido o devengado).

El lote sigue el «Anexo Diseño de registros de lotes de importación» de ARBA:

    1.2 Percepciones actividad 7 método percibido (71 posiciones)
        1-13   CUIT del percibido        99-99999999-9
        14-23  fecha de percepción       dd/mm/aaaa, del período declarado
        24     tipo de comprobante       F R C D V E H I
        25     letra                     A B C o blanco
        26-29  sucursal                  > 0, con ceros a la izquierda
        30-37  número de emisión         > 0, con ceros a la izquierda
        38-49  monto imponible           12 con el separador; en notas de crédito negativo,
                                         el signo en la primera posición
        50-60  importe de percepción     11 con el separador; ídem
        61-70  fecha de emisión          dd/mm/aaaa, igual a la de percepción o hasta 1 año antes
        71     tipo de operación         A alta, B baja, M modificación
    1.1 el resto de las percepciones: igual pero sin la fecha de emisión (61 posiciones).

El que se carga en ARBA es el de 82 posiciones (lo exporta SAP), con la alícuota en el medio:
        1-13 CUIT · 14-23 fecha · 24 tipo · 25 letra · 26-30 sucursal (5) · 31-38 emisión (8)
        39-52 monto (14) · 53-57 alícuota «00.00» · 58-71 percepción (14) · 72-81 fecha de emisión
        82 operación
Puede venir un registro por renglón o todos en un renglón (separados por un espacio o pegados):
cada registro se reconoce porque empieza con el CUIT seguido de la fecha.

SAP pone mal la alícuota (p. ej. 08.00 en todas). La correcta viene en el Excel que acompaña
al TXT (columna G, «02.50»): se cruza por sucursal y número de emisión y en el TXT se cambia
SOLO esa columna. El resto de cada registro queda tal como vino.

Las percepciones (actividad 7) son MENSUALES: el período es siempre AAAAMM0.
Nombre del lote: AR-<CUIT del agente>-<AAAAMM0>-<P7|D7>-LOTE<n>.txt. Va dentro de un ZIP con el mismo nombre; el ZIP lleva al final «_<hash>» que
genera GenHash, el programa de ARBA. Acá se calcula el MD5 del ZIP para ese nombre y se
deja también el ZIP sin hash, por si hay que pasarlo por GenHash.

Lo que hace SAP mal y se corrige acá (siempre a mano, nunca solo): alícuotas que ARBA no
acepta, como 0,75 en vez de 0,70. La alícuota no está en el TXT: sale de importe ÷ monto.
"""

from __future__ import annotations

import hashlib
import io
import re
import zipfile
from collections import Counter
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from . import arciba
from .db import DATOS
from .retenciones import numero

CARPETA = DATOS / "percepciones"
ACTIVIDADES = ("P7", "D7")  # método percibido / devengado
PERIODO_RE = re.compile(r"^(\d{4})(0[1-9]|1[0-2])([012])$")
NOMBRE_SALIDA = re.compile(r"^[\w .()-]+\.(txt|zip|xlsx)$", re.IGNORECASE)
CARPETA_RE = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{6}$")
TIPOS = {"F": "Factura", "R": "Recibo", "C": "Nota de crédito", "D": "Nota de débito", "V": "Nota de venta",
         "E": "Factura de crédito electrónica", "H": "Nota de crédito electrónica", "I": "Nota de débito electrónica"}
CREDITO = {"C", "H"}  # monto y percepción negativos
OPERACIONES = {"A", "B", "M"}
CENTAVO = Decimal("0.01")

# Las que ARBA aceptó hasta ahora. Se cambian desde la página (ajuste «alicuotas_percepcion_arba»).
ALICUOTAS_POR_DEFECTO = (
    "0,10 0,20 0,30 0,40 0,50 0,60 0,70 0,80 0,90 1,00 1,10 1,20 1,30 1,40 1,50 1,75 "
    "2,00 2,50 3,00 3,50 4,00 4,50 5,00 6,00 8,00"
)

AZUL = PatternFill("solid", fgColor="1B2F57")
GRIS = PatternFill("solid", fgColor="E8EDF5")
NARANJA = PatternFill("solid", fgColor="FDE7CF")
FINA = Side(style="thin", color="C9D3E3")
NUMERO = "#,##0.00"


@dataclass
class Linea:
    numero: int  # el renglón del archivo, desde 1 (0 si se agregó en la página)
    cuit: str
    fecha_texto: str
    tipo: str
    letra: str
    sucursal: str
    emision: str
    monto: Decimal
    importe: Decimal
    fecha_emision_texto: str  # "" en el formato de 61 posiciones
    operacion: str
    cruda: str | None = None
    alicuota_txt: str = ""  # la que va en el TXT de 82 posiciones (corregida con el Excel si hizo falta)
    alicuota_sap: str = ""  # la que vino en el TXT, antes de corregirla
    en_excel: bool | None = None  # None: no se cargó Excel; si no, si el registro estaba en el Excel

    @property
    def sap(self) -> bool:
        return bool(self.alicuota_txt)

    @property
    def fecha(self) -> date | None:
        return _fecha(self.fecha_texto)

    @property
    def alicuota(self) -> Decimal | None:
        """importe ÷ monto × 100, la alícuota que se aplicó (no viene en el TXT)."""
        if not self.monto:
            return None
        return (self.importe / self.monto * 100).quantize(CENTAVO, ROUND_HALF_UP)

    def fila(self) -> dict:
        a = self.alicuota
        return {"linea": self.numero or None, "cuit": self.cuit, "fecha": self.fecha_texto, "tipo": self.tipo,
                "letra": self.letra, "sucursal": self.sucursal, "emision": self.emision, "monto": f"{self.monto}",
                "importe": f"{self.importe}", "fecha_emision": self.fecha_emision_texto, "operacion": self.operacion,
                "alicuota": f"{a}" if a is not None else None, "alicuota_txt": self.alicuota_txt or None,
                "alicuota_sap": self.alicuota_sap or None, "en_excel": self.en_excel}


@dataclass
class Lectura:
    lineas: list[Linea]
    largo: int  # 82 (SAP, el que se carga), 71 (con fecha de emisión) o 61
    decimal: str  # el separador decimal del archivo
    fijo: bool = True  # un registro por renglón y de ancho fijo: si no cambió nada, va el original
    avisos: list[str] = field(default_factory=list)
    separado: bool = False  # vino separado por «;» o tabulación: se arma de ancho fijo


def _fecha(texto: str) -> date | None:
    try:
        return datetime.strptime(texto, "%d/%m/%Y").date()
    except ValueError:
        return None


# --- Leer -----------------------------------------------------------------------------------------


# El comienzo de cada registro de ancho fijo: el CUIT (con o sin guiones) seguido de la fecha.
_INICIO = re.compile(r"\d{2}-?\d{8}-?\d(?=\d{2}/\d{2}/\d{4})")
_BASURA = " \t\r\n?\x00\x1a\ufffd"  # lo que puede quedar al final (el «??» de un salto mal convertido)
SAP = 82
_CORTES_SAP = [(0, 13), (13, 23), (23, 24), (24, 25), (25, 30), (30, 38), (38, 52), (52, 57), (57, 71), (71, 81), (81, 82)]


def registros(texto: str) -> tuple[list[str], bool]:
    """Los registros del TXT en cualquier formato: uno por renglón, varios en un renglón
    separados por espacios o todos pegados. Devuelve también si venía uno por renglón."""
    renglones = [r.strip(_BASURA) for r in texto.split("\n")]
    renglones = [r for r in renglones if r]
    if any(";" in r or "\t" in r for r in renglones):
        salida, ordenado = [], True
        for r in renglones:
            sep = ";" if ";" in r else "\t"
            if r.count(sep) > 10 and all(x.count(sep) in (8, 9) for x in r.split()):
                salida.extend(r.split())
                ordenado = False
            else:
                salida.append(r)
        return salida, ordenado
    salida, ordenado = [], True
    for r in renglones:
        inicios = [m.start() for m in _INICIO.finditer(r)]
        if not inicios:
            salida.append(r)  # no se reconoce: queda el error del largo
            continue
        if inicios[0] != 0 or len(inicios) > 1:
            ordenado = False
        if inicios[0] != 0 and r[: inicios[0]].strip(_BASURA):
            salida.append(r[: inicios[0]])
        for a, b in zip(inicios, [*inicios[1:], len(r)]):
            salida.append(r[a:b].rstrip(_BASURA))
    return salida, ordenado


def _partir(cruda: str) -> list[str] | None:
    """Los campos de un registro de ancho fijo (61 o 71 de ARBA, 82 de SAP) o separado por «;» o tabulación."""
    for sep in (";", "\t"):
        if sep in cruda:
            partes = [p.strip() for p in cruda.split(sep)]
            while partes and partes[-1] == "":
                partes.pop()
            return partes if len(partes) in (9, 10) else None
    t = cruda.rstrip("\r\n")
    if 72 <= len(t.rstrip()) <= SAP:
        t = t.rstrip().ljust(SAP)
        return [t[a:b] for a, b in _CORTES_SAP]
    if len(t) not in (61, 71):
        largo = len(t.rstrip())
        if not 55 <= largo <= 71:
            return None
        t = t.rstrip().ljust(61 if largo <= 61 else 71)
    cortes = [(0, 13), (13, 23), (23, 24), (24, 25), (25, 29), (29, 37), (37, 49), (49, 60)]
    if len(t) == 71:
        cortes += [(60, 70), (70, 71)]
    elif len(t) == 61:
        cortes += [(60, 61)]
    else:
        return None
    return [t[a:b] for a, b in cortes]


def leer(contenido: bytes) -> Lectura:
    texto = arciba.decodificar(contenido)
    lineas: list[Linea] = []
    errores: list[str] = []
    largos: Counter = Counter()
    decimal = "."
    separado = False
    crudas, ordenado = registros(texto)
    for n, cruda in enumerate(crudas, start=1):
        partes = _partir(cruda)
        separado = separado or ";" in cruda or "\t" in cruda
        if partes is None:
            errores.append(f"Registro {n}: tiene {len(cruda)} caracteres y el diseño de ARBA pide 71 (o 61 sin fecha de emisión); el de SAP, 82.")
            continue
        alicuota_txt = ""
        if len(partes) == 11:
            cuit, fecha, tipo, letra, suc, emi, monto, alicuota_txt, importe, femision, op = partes
            alicuota_txt = alicuota_txt.strip()
            if not re.fullmatch(r"\d{2}[.,]\d{2}", alicuota_txt):
                errores.append(f"Registro {n}: la alícuota «{alicuota_txt}» no es 00.00.")
                continue
        elif len(partes) == 10:
            cuit, fecha, tipo, letra, suc, emi, monto, importe, femision, op = partes
        else:
            cuit, fecha, tipo, letra, suc, emi, monto, importe, op = partes
            femision = ""
        if "," in monto + importe:
            decimal = ","
        try:
            m, i = numero(monto), numero(importe)
        except InvalidOperation:
            errores.append(f"Línea {n}: el monto «{monto.strip()}» o la percepción «{importe.strip()}» no es un número.")
            continue
        largos[len(partes)] += 1
        lineas.append(Linea(n, cuit.strip(), fecha.strip(), tipo.strip().upper(), letra.upper() if letra.strip() else " ",
                            suc.strip(), emi.strip(), m, i, femision.strip(), op.strip().upper(), cruda,
                            alicuota_txt, alicuota_txt))
    if errores:
        raise arciba.ArchivoInvalido("El TXT de percepciones tiene líneas que no se pueden leer.", errores[:50])
    if not lineas:
        raise arciba.ArchivoInvalido("El TXT de percepciones está vacío.")
    comun = largos.most_common(1)[0][0]
    largo = {11: SAP, 10: 71, 9: 61}[comun]
    avisos = []
    if separado:
        avisos.append("El TXT vino separado por «;»: al generar se arma con el ancho fijo que pide ARBA.")
    elif not ordenado:
        avisos.append(f"El TXT no traía un registro por renglón: se separaron {len(lineas)} y al generar va uno por renglón.")
    return Lectura(lineas, largo, decimal, fijo=not separado and ordenado, avisos=avisos, separado=separado)


# --- Períodos --------------------------------------------------------------------------------------


def quincena_de(d: date) -> str:
    return f"{d:%Y%m}{1 if d.day <= 15 else 2}"


def en_periodo(d: date | None, periodo: str) -> bool:
    if d is None:
        return False
    return f"{d:%Y%m}" == periodo[:6] and (periodo[6] == "0" or quincena_de(d) == periodo)


def detectar_periodo(lectura: Lectura) -> str | None:
    """El mes con más fechas, mensual (Q=0): la actividad 7 es el régimen general de
    percepciones mensual. Las de otros meses quedan como «fuera del período»."""
    fechas = [l.fecha for l in lectura.lineas if l.fecha]
    meses = Counter(f"{f:%Y%m}" for f in fechas)
    if not meses:
        return None
    return f"{meses.most_common(1)[0][0]}0"


def nombre_periodo(periodo: str) -> str:
    anio, mes, q = PERIODO_RE.match(periodo).groups()
    meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
             "septiembre", "octubre", "noviembre", "diciembre"]
    return f"{meses[int(mes) - 1]} {anio} (mensual)" if q == "0" else f"{q}.ª quincena de {meses[int(mes) - 1]} {anio}"


def validar_periodo(periodo: str) -> None:
    """Las percepciones son por mes: AAAAMM0. (PERIODO_RE acepta 1 y 2 solo para seguir
    listando lo que se haya generado antes por quincena.)"""
    if not PERIODO_RE.match(periodo or "") or periodo[6] != "0":
        raise arciba.ArchivoInvalido("Las percepciones son por mes: el período va como AAAAMM0, por ejemplo 2026110 (noviembre de 2026).")


def nombre_arba(cuit: str, periodo: str, actividad: str, lote: int) -> str:
    """AR-30709250538-2026110-P7-LOTE1 (sin extensión ni hash)."""
    return f"AR-{cuit}-{periodo}-{actividad}-LOTE{lote}"


# --- Alícuotas -------------------------------------------------------------------------------------


def alicuotas(texto: str | None) -> list[Decimal]:
    """«0,10 0,20 0,70» (o separadas por «;» o saltos) -> [0.10, 0.20, 0.70]."""
    salida = []
    for parte in re.split(r"[\s;|]+", texto or ""):
        if parte:
            try:
                salida.append(numero(parte).quantize(CENTAVO))
            except InvalidOperation:
                raise arciba.ArchivoInvalido(f"La alícuota «{parte}» no es un número.") from None
    return sorted(set(salida))


def alicuota_valida(linea: Linea, permitidas: list[Decimal]) -> bool:
    """El importe sale del monto con alguna alícuota permitida (con un centavo de margen)."""
    if not linea.monto:
        return not linea.importe
    return any(abs((linea.monto * p / 100).quantize(CENTAVO, ROUND_HALF_UP) - linea.importe) <= CENTAVO for p in permitidas)


# --- Excel con las alícuotas correctas -------------------------------------------------------------


@dataclass
class FilaExcel:
    fila: int
    cuit: str
    sucursal: int
    emision: int
    alicuota: Decimal
    monto: Decimal | None
    importe: Decimal | None


def _celda_numero(valor) -> Decimal | None:
    if valor is None or valor == "":
        return None
    if isinstance(valor, (int, float, Decimal)) and not isinstance(valor, bool):
        return Decimal(str(valor))
    try:
        return numero(str(valor))
    except InvalidOperation:
        return None


def leer_excel(contenido: bytes) -> list[FilaExcel]:
    """El Excel que acompaña al TXT, como el de ejemplo (sin títulos o con títulos, da igual):
    A CUIT · B fecha · C tipo y letra · D sucursal · E emisión · F monto · G alícuota «02.50»
    · H percepción · I fecha de emisión · J operación · K alícuota en número.
    Se toman las filas que tienen sucursal y emisión numéricas y una alícuota en G (o en K)."""
    from openpyxl import load_workbook

    try:
        libro = load_workbook(io.BytesIO(contenido), data_only=True, read_only=True)
    except Exception:
        raise arciba.ArchivoInvalido("El Excel no se puede abrir: tiene que ser .xlsx.") from None
    filas: list[FilaExcel] = []
    hoja = libro.worksheets[0]
    for n, valores in enumerate(hoja.iter_rows(values_only=True), start=1):
        v = list(valores) + [None] * 11
        suc, emi = _celda_numero(v[3]), _celda_numero(v[4])
        alicuota = _celda_numero(v[6])
        if alicuota is None:
            alicuota = _celda_numero(v[10])
        if suc is None or emi is None or alicuota is None or suc != suc.to_integral() or emi != emi.to_integral():
            continue
        filas.append(FilaExcel(n, str(v[0] or "").strip(), int(suc), int(emi), alicuota.quantize(CENTAVO),
                               _celda_numero(v[5]), _celda_numero(v[7])))
    libro.close()
    if not filas:
        raise arciba.ArchivoInvalido("En el Excel no se encontró ninguna fila con sucursal (D), emisión (E) y alícuota (G).")
    return filas


def _texto_alicuota(valor: Decimal, como: str) -> str:
    """2.5 -> «02.50» con el mismo separador que la alícuota que vino en el TXT."""
    texto = f"{valor:05.2f}"
    return texto.replace(".", ",") if "," in como else texto


def corregir_con_excel(lectura: Lectura, excel: list[FilaExcel]) -> tuple[list[Linea], list[str]]:
    """Cambia en el TXT solo la alícuota (columna G del Excel), registro por registro.
    El cruce es por sucursal y número de emisión; el CUIT se usa para avisar si no coincide.
    Lo que no se puede cruzar no se toca y se avisa: no se decide solo."""
    if lectura.largo != SAP:
        raise arciba.ArchivoInvalido("El TXT no tiene la columna de alícuota (82 posiciones): no hay nada que corregir con el Excel.")
    por_clave: dict[tuple[int, int], list[FilaExcel]] = {}
    for f in excel:
        por_clave.setdefault((f.sucursal, f.emision), []).append(f)
    repetidas = {k for k, v in por_clave.items() if len(v) > 1}
    usadas: set[tuple[int, int]] = set()
    lineas, cambiadas, sin_excel, otro_cuit = [], 0, [], []
    for l in lectura.lineas:
        try:
            clave = (int(l.sucursal), int(l.emision))
        except ValueError:
            clave = None
        if clave is None or clave not in por_clave or clave in repetidas:
            sin_excel.append(l)
            lineas.append(replace(l, en_excel=False))
            continue
        usadas.add(clave)
        f = por_clave[clave][0]
        if f.cuit and not arciba.solo_digitos(l.cuit).startswith(arciba.solo_digitos(f.cuit)):
            otro_cuit.append(f"fila {f.fila} ({f.cuit} contra {l.cuit})")
        nueva = _texto_alicuota(f.alicuota, l.alicuota_sap or l.alicuota_txt)
        if nueva != (l.alicuota_sap or l.alicuota_txt):
            cambiadas += 1  # contra la que vino en el TXT (las filas de la página pueden venir ya corregidas)
        if nueva == l.alicuota_txt:
            lineas.append(replace(l, en_excel=True))
            continue
        cruda = l.cruda[:52] + nueva + l.cruda[57:] if l.cruda is not None and len(l.cruda) == SAP else None
        lineas.append(replace(l, alicuota_txt=nueva, cruda=cruda, en_excel=True))
    avisos = [f"Se corrigió la alícuota de {cambiadas} de {len(lineas)} registros con la columna G del Excel."]
    if sin_excel:
        detalle = ", ".join(f"{l.sucursal}-{l.emision}" for l in sin_excel[:10])
        avisos.append(f"{len(sin_excel)} registros del TXT no están en el Excel (sucursal-emisión: {detalle}"
                      f"{' y más' if len(sin_excel) > 10 else ''}): quedan con la alícuota que trajo el TXT.")
    if repetidas:
        avisos.append(f"En el Excel hay comprobantes repetidos ({', '.join(f'{s}-{e}' for s, e in sorted(repetidas)[:10])}): no se usaron.")
    sobran = [f for f in excel if (f.sucursal, f.emision) not in usadas and (f.sucursal, f.emision) not in repetidas]
    if sobran:
        avisos.append(f"{len(sobran)} filas del Excel no están en el TXT (filas {', '.join(str(f.fila) for f in sobran[:10])}).")
    if otro_cuit:
        avisos.append(f"En {len(otro_cuit)} comprobantes el CUIT del Excel no coincide con el del TXT: {'; '.join(otro_cuit[:5])}.")
    return lineas, avisos


# --- Controles del diseño de registro --------------------------------------------------------------


def observar(linea: Linea, periodo: str | None, permitidas: list[Decimal]) -> list[str]:
    """Lo que ARBA rechazaría de esta línea, en palabras."""
    obs = []
    cuit = arciba.solo_digitos(linea.cuit)
    if not re.fullmatch(r"\d{2}-\d{8}-\d", linea.cuit):
        obs.append("El CUIT va como 99-99999999-9.")
    elif not arciba.cuit_valido(cuit):
        obs.append("El CUIT no es válido (dígito verificador).")
    fecha = linea.fecha
    if fecha is None:
        obs.append("La fecha de percepción no es dd/mm/aaaa.")
    elif periodo and not en_periodo(fecha, periodo):
        obs.append(f"La fecha de percepción no es de {nombre_periodo(periodo)}.")
    if linea.tipo not in TIPOS:
        obs.append("El tipo de comprobante va F, R, C, D, V, E, H o I.")
    if linea.letra not in ("A", "B", "C", " "):
        obs.append("La letra va A, B, C o en blanco.")
    cifras = 5 if linea.sap else 4
    if not re.fullmatch(rf"\d{{1,{cifras}}}", linea.sucursal) or not int(linea.sucursal):
        obs.append(f"La sucursal tiene que ser un número mayor a cero (hasta {cifras} cifras).")
    if not re.fullmatch(r"\d{1,8}", linea.emision) or not int(linea.emision):
        obs.append("El número de emisión tiene que ser mayor a cero (hasta 8 cifras).")
    if linea.tipo in CREDITO:
        if linea.monto > 0 or linea.importe >= 0:
            obs.append("En una nota de crédito el monto va en cero o negativo y la percepción en negativo.")
    elif linea.monto <= 0 or linea.importe <= 0:
        obs.append("El monto y la percepción tienen que ser mayores a cero (solo las notas de crédito van en negativo).")
    tope_monto, tope_importe = (Decimal("1e10"), Decimal("1e10")) if linea.sap else (Decimal("100000000"), Decimal("10000000"))
    if abs(linea.monto) >= tope_monto or abs(linea.importe) >= tope_importe:
        obs.append("El importe no entra en el largo del diseño de ARBA.")
    if linea.sap and linea.alicuota is not None:
        try:
            del_txt = numero(linea.alicuota_txt)
        except InvalidOperation:
            del_txt = None
        if del_txt is None or abs(del_txt - linea.alicuota) > CENTAVO:
            obs.append(f"La alícuota del TXT ({linea.alicuota_txt}) no da con percepción ÷ monto ({linea.alicuota}): cargá el Excel para corregirla.")
    if linea.fecha_emision_texto:
        emision = _fecha(linea.fecha_emision_texto)
        if emision is None:
            obs.append("La fecha de emisión no es dd/mm/aaaa.")
        elif fecha and not (fecha - timedelta(days=366) <= emision <= fecha):
            obs.append("La fecha de emisión tiene que ser la de percepción o hasta 1 año antes.")
    if linea.operacion not in OPERACIONES:
        obs.append("El tipo de operación va A (alta), B (baja) o M (modificación).")
    if permitidas and not alicuota_valida(linea, permitidas):
        a = linea.alicuota
        obs.append(f"La alícuota {'' if a is None else str(a).replace('.', ',') + ' '}no está entre las que acepta ARBA.")
    return obs


# --- Líneas editadas en la página ------------------------------------------------------------------


def desde_filas(filas: list, original: Lectura | None) -> list[Linea]:
    por_numero = {l.numero: l for l in original.lineas} if original else {}
    lineas, errores = [], []
    for i, f in enumerate(filas, start=1):
        if not isinstance(f, dict):
            errores.append(f"Fila {i}: no se puede leer.")
            continue
        texto = {k: str(f.get(k) or "").strip() for k in ("cuit", "fecha", "tipo", "letra", "sucursal", "emision", "monto",
                                                           "importe", "fecha_emision", "operacion")}
        if any(";" in v or "\t" in v for v in texto.values()):
            errores.append(f"Fila {i}: no puede tener «;».")
            continue
        try:
            monto, importe = numero(texto["monto"]), numero(texto["importe"])
        except InvalidOperation:
            errores.append(f"Fila {i}: el monto o la percepción no es un número.")
            continue
        n = f.get("linea") if isinstance(f.get("linea"), int) else 0
        alicuota_txt = str(f.get("alicuota_txt") or "").strip()
        if alicuota_txt and not re.fullmatch(r"\d{2}[.,]\d{2}", alicuota_txt):
            errores.append(f"Fila {i}: la alícuota va como 00.00.")
            continue
        if not alicuota_txt and original is not None and original.largo == SAP:
            # Una línea agregada en el TXT de SAP: la alícuota sale de percepción ÷ monto.
            calculada = (importe / monto * 100).quantize(CENTAVO, ROUND_HALF_UP) if monto else Decimal("0")
            alicuota_txt = _texto_alicuota(abs(calculada), "," if original.decimal == "," else ".")
        nueva = Linea(n, texto["cuit"], texto["fecha"], texto["tipo"].upper(), texto["letra"].upper() or " ",
                      texto["sucursal"], texto["emision"], monto, importe, texto["fecha_emision"], texto["operacion"].upper(),
                      None, alicuota_txt, str(f.get("alicuota_sap") or alicuota_txt).strip())
        previa = por_numero.get(n)
        if previa and _igual(previa, nueva):
            lineas.append(previa)
        else:
            lineas.append(nueva)
    if errores:
        raise arciba.ArchivoInvalido("Hay filas que no se pueden usar.", errores[:50])
    return lineas


def _igual(a: Linea, b: Linea) -> bool:
    campos = ("cuit", "fecha_texto", "tipo", "letra", "sucursal", "emision", "monto", "importe", "fecha_emision_texto", "operacion",
              "alicuota_txt")
    return all(getattr(a, c) == getattr(b, c) for c in campos)


def validar(filas: list, periodo: str | None, permitidas_texto: str) -> dict:
    """Los problemas de cada fila, para mostrarlos mientras se edita."""
    if periodo:
        validar_periodo(periodo)
    permitidas = alicuotas(permitidas_texto)
    return {"observaciones": [observar(l, periodo, permitidas) for l in desde_filas(filas, None)]}


# --- TXT --------------------------------------------------------------------------------------------


def _importe(valor: Decimal, largo: int, decimal: str) -> str:
    """Con ceros a la izquierda; si es negativo, el signo en la primera posición."""
    v = valor.quantize(CENTAVO, ROUND_HALF_UP)
    texto = f"{abs(v):0{largo - (1 if v < 0 else 0)}.2f}"
    return ("-" + texto if v < 0 else texto).replace(".", decimal)


def renglon(l: Linea, largo: int, decimal: str) -> str:
    if largo == SAP:
        return (l.cuit.ljust(13)[:13] + l.fecha_texto.ljust(10)[:10] + (l.tipo or " ")[:1] + (l.letra or " ")[:1]
                + l.sucursal.zfill(5)[-5:] + l.emision.zfill(8)[-8:] + _importe(l.monto, 14, decimal)
                + (l.alicuota_txt or "00.00").rjust(5, "0")[-5:] + _importe(l.importe, 14, decimal)
                + (l.fecha_emision_texto or l.fecha_texto).ljust(10)[:10] + (l.operacion or "A")[:1])
    texto = (l.cuit.ljust(13)[:13] + l.fecha_texto.ljust(10)[:10] + (l.tipo or " ")[:1] + (l.letra or " ")[:1]
             + l.sucursal.zfill(4)[-4:] + l.emision.zfill(8)[-8:] + _importe(l.monto, 12, decimal) + _importe(l.importe, 11, decimal))
    if largo == 71:
        texto += (l.fecha_emision_texto or l.fecha_texto).ljust(10)[:10]
    return texto + (l.operacion or "A")[:1]


def armar_txt(lineas: list[Linea], original: Lectura, contenido: bytes) -> bytes:
    """El original sin tocar si las líneas son las mismas; si no, con el diseño de ARBA."""
    if original.fijo and [id(l) for l in lineas] == [id(l) for l in original.lineas]:
        return contenido
    salto = "\n" if b"\n" in contenido and b"\r\n" not in contenido else "\r\n"
    renglones = [l.cruda if not original.separado and l.cruda is not None and len(l.cruda) == original.largo else renglon(l, original.largo, original.decimal)
                 for l in lineas]
    final = salto if contenido.rstrip(b" \t").endswith(b"\n") or not original.fijo else ""
    return (salto.join(renglones) + final).encode("cp1252", errors="replace")


# --- Excel ------------------------------------------------------------------------------------------


def armar_excel(lineas: list[Linea], periodo: str, permitidas: list[Decimal]) -> bytes:
    libro = Workbook()
    hoja = libro.active
    hoja.title = "Percepciones"
    titulos = ["CUIT", "Fecha", "Tipo", "Letra", "Sucursal", "Emisión", "Monto imponible", "Percepción",
               "Alícuota", "Fecha emisión", "Operación", "Observaciones"]
    hoja.append(titulos)
    for celda in hoja[1]:
        celda.font = Font(bold=True, color="FFFFFF")
        celda.fill = AZUL
        celda.alignment = Alignment(horizontal="center", vertical="center")
    for l in lineas:
        fila = hoja.max_row + 1
        obs = observar(l, periodo, permitidas)
        hoja.append([l.cuit, l.fecha_texto, l.tipo, l.letra.strip(), l.sucursal, l.emision, float(l.monto), float(l.importe),
                     f"=IF(G{fila}=0,0,H{fila}/G{fila}*100)", l.fecha_emision_texto, l.operacion, " ".join(obs)])
        for col in "ABCDEFJK":
            hoja[f"{col}{fila}"].data_type = "s"
        hoja[f"G{fila}"].number_format = NUMERO
        hoja[f"H{fila}"].number_format = NUMERO
        hoja[f"I{fila}"].number_format = "0.00"
        if obs:
            for celda in hoja[fila]:
                celda.fill = NARANJA
    ultima = hoja.max_row
    total = ultima + 1
    hoja.append(["Totales", None, None, None, None, None, f"=SUM(G2:G{ultima})", f"=SUM(H2:H{ultima})"])
    for celda in hoja[total]:
        celda.font = Font(bold=True)
        celda.fill = GRIS
        celda.border = Border(top=Side(style="medium", color="1B2F57"))
    hoja[f"G{total}"].number_format = NUMERO
    hoja[f"H{total}"].number_format = NUMERO
    for fila in hoja.iter_rows(min_row=2, max_row=ultima):
        for celda in fila:
            celda.border = Border(bottom=FINA)
    for i, ancho in enumerate([16, 12, 6, 6, 9, 11, 17, 14, 9, 13, 10, 60], start=1):
        hoja.column_dimensions[get_column_letter(i)].width = ancho
    hoja.freeze_panes = "A2"
    hoja.auto_filter.ref = f"A1:L{ultima}"
    hoja.oddHeader.center.text = f"Percepciones ARBA · {nombre_periodo(periodo)}"
    salida = io.BytesIO()
    libro.save(salida)
    return salida.getvalue()


# --- Revisar, generar y listar -----------------------------------------------------------------------


def resumen(lineas: list[Linea], periodo: str | None, permitidas: list[Decimal]) -> dict:
    return {
        "periodo": periodo,
        "periodo_nombre": nombre_periodo(periodo) if periodo else None,
        "lineas": len(lineas),
        "total_monto": f"{sum((l.monto for l in lineas), Decimal(0)).quantize(CENTAVO)}",
        "total_importe": f"{sum((l.importe for l in lineas), Decimal(0)).quantize(CENTAVO)}",
        "filas": [l.fila() for l in lineas],
        "observaciones": [observar(l, periodo, permitidas) for l in lineas],
    }


def revisar(contenido: bytes, permitidas_texto: str, excel: bytes | None = None) -> dict:
    lectura = leer(contenido)
    periodo = detectar_periodo(lectura)
    avisos = list(lectura.avisos)
    lineas = lectura.lineas
    if excel is not None:
        lineas, mas = corregir_con_excel(lectura, leer_excel(excel))
        avisos += mas
    return {**resumen(lineas, periodo, alicuotas(permitidas_texto)), "largo": lectura.largo, "avisos": avisos}


def generar(contenido: bytes, original: str, cuit: str, periodo: str, actividad: str, lote: int,
            filas: list | None, permitidas_texto: str, excel: bytes | None = None) -> dict:
    """Guarda en datos/percepciones/<AAAAMMQ>/<fecha y hora>/ el original, el TXT, el ZIP sin
    hash (para GenHash), el ZIP con el hash en el nombre y el Excel. Las observaciones no
    frenan nada: se avisan y quedan marcadas en naranja en el Excel."""
    cuit = arciba.solo_digitos(cuit)
    if not arciba.cuit_valido(cuit):
        raise arciba.ArchivoInvalido("El CUIT del agente no es válido: revisalo en Configuración.")
    validar_periodo(periodo)
    if actividad not in ACTIVIDADES:
        raise arciba.ArchivoInvalido("La actividad va P7 (método percibido) o D7 (devengado).")
    if not 1 <= lote <= 99:
        raise arciba.ArchivoInvalido("El lote va del 1 al 99.")
    permitidas = alicuotas(permitidas_texto)
    del_archivo = leer(contenido)
    lineas = desde_filas(filas, del_archivo) if filas is not None else del_archivo.lineas
    if not lineas:
        raise arciba.ArchivoInvalido("No quedó ninguna línea para generar.")
    avisos_excel: list[str] = []
    if excel is not None:
        lineas, avisos_excel = corregir_con_excel(Lectura(lineas, del_archivo.largo, del_archivo.decimal), leer_excel(excel))
    txt = armar_txt(lineas, del_archivo, contenido)

    base = nombre_arba(cuit, periodo, actividad, lote)
    momento = datetime.now()
    while (carpeta := CARPETA / periodo / f"{momento:%Y-%m-%d_%H%M%S}").exists():
        momento += timedelta(seconds=1)
    carpeta.mkdir(parents=True)
    original = _nombre_seguro(original) or "original.txt"
    (carpeta / f"original - {original}").write_bytes(contenido)
    (carpeta / f"{base}.txt").write_bytes(txt)
    zip_bytes = _zip(f"{base}.txt", txt)
    md5 = hashlib.md5(zip_bytes).hexdigest()
    (carpeta / f"{base} (sin hash).zip").write_bytes(zip_bytes)
    (carpeta / f"{base}_{md5}.zip").write_bytes(zip_bytes)
    (carpeta / f"Percepciones {periodo}.xlsx").write_bytes(armar_excel(lineas, periodo, permitidas))
    datos = resumen(lineas, periodo, permitidas)
    con_obs = sum(1 for o in datos["observaciones"] if o)
    avisos = avisos_excel + ([f"{con_obs} líneas tienen observaciones: quedaron en naranja en el Excel."] if con_obs else [])
    return {"carpeta": carpeta.name, **datos, "avisos": avisos, "txt": f"{base}.txt", "zip": f"{base}_{md5}.zip",
            "zip_sin_hash": f"{base} (sin hash).zip", "md5": md5, "editado": txt != contenido}


def _zip(nombre: str, contenido: bytes) -> bytes:
    """ZIP con fecha fija: el mismo TXT da siempre el mismo ZIP (y el mismo hash)."""
    salida = io.BytesIO()
    with zipfile.ZipFile(salida, "w", zipfile.ZIP_DEFLATED) as z:
        info = zipfile.ZipInfo(nombre, date_time=(2020, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, contenido)
    return salida.getvalue()


def listar() -> list[dict]:
    if not CARPETA.is_dir():
        return []
    lista = []
    for periodo in sorted((p for p in CARPETA.iterdir() if p.is_dir() and PERIODO_RE.match(p.name)), reverse=True):
        for carpeta in sorted((c for c in periodo.iterdir() if c.is_dir() and CARPETA_RE.match(c.name)), reverse=True):
            archivos = sorted(a.name for a in carpeta.iterdir() if a.is_file())
            lista.append({"periodo": periodo.name, "periodo_nombre": nombre_periodo(periodo.name),
                          "carpeta": carpeta.name, "archivos": archivos})
    return lista


def ruta(periodo: str, carpeta: str, archivo: str) -> Path | None:
    if not (PERIODO_RE.match(periodo) and CARPETA_RE.match(carpeta) and NOMBRE_SALIDA.match(archivo)):
        return None
    camino = CARPETA / periodo / carpeta / archivo
    return camino if camino.is_file() else None


def _nombre_seguro(nombre: str) -> str:
    nombre = Path(nombre or "").name
    nombre = re.sub(r"[^\w .()-]", "_", nombre)[:120]
    return nombre if nombre.lower().endswith(".txt") else (nombre + ".txt" if nombre else "")
