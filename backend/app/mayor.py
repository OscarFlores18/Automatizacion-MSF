"""Libro Mayor de ARCIBA (exportado en Excel) contra el TXT de SAP.

Las columnas se reconocen por el título (con varios nombres posibles) y, si no aparecen, se
eligen a mano en la pantalla y quedan guardadas en los ajustes. Hay dos formas:
- Cargo y Abono (o Debe y Haber) en columnas separadas.
- Una sola columna «Cargo/Abono» con signo, como la exporta SAP: negativo = abono (la
  percepción o retención), positivo = cargo (nota de crédito o pago). El saldo viene con el
  mismo signo, así que se da vuelta. La fila de la cuenta (sin fecha, antes de los movimientos)
  trae el saldo con que arranca.
Nada de esto cambia el TXT: es un control.

Lo que hace:
- Lee los movimientos (fecha, descripción, comprobante, cargo, abono y saldo).
- Busca el pago del mes anterior: un cargo del mes que coincide con el saldo con que cerró
  el mes anterior, con el total del período anterior o que dice «pago», «VEP», etc. Son
  candidatos: lo confirma una persona.
- Cruza cada movimiento del mes con el TXT por importe exacto (con dos decimales):
  abono contra percepciones y retenciones, cargo contra notas de crédito.
- Busca lo que se neutraliza dentro del mismo mayor: una nota de crédito de 63.000 y su
  contrapartida de −63.000 (o un Debe y un Haber iguales). Las dos van en amarillo.
- Lee qué filas ya vienen pintadas de amarillo en el Excel, para comparar con lo nuestro.
- Calcula lo que hay que pagar por el mes según el TXT y según el mayor.
"""

from __future__ import annotations

import json
import re
import zipfile
from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from io import BytesIO

from openpyxl import load_workbook

from . import arciba
from .db import DATOS
from .planilla import _normalizar, _texto

CENTAVO = Decimal("0.01")
FILAS_DE_TITULO = 30  # algunos exports ponen el nombre de la empresa y la cuenta arriba

CAMPOS = {
    "fecha": "Fecha",
    "descripcion": "Descripción",
    "comprobante": "Comprobante",
    "cargo": "Cargo",
    "abono": "Abono",
    "importe": "Cargo/Abono (con signo)",
    "saldo": "Saldo",
}
OBLIGATORIOS = ("fecha", "cargo", "abono")
OBLIGATORIOS_CON_SIGNO = ("fecha", "importe")
SINONIMOS = {
    "fecha": ["fecha", "fecha contable", "fecha asiento", "fecha de asiento", "fecha comprobante", "f conta",
              "f contable", "fecha conta"],
    "descripcion": ["descripcion", "concepto", "detalle", "glosa", "leyenda", "observaciones", "referencia",
                    "comentarios", "comentario"],
    "comprobante": ["comprobante", "nro comprobante", "numero comprobante", "numero", "nro", "asiento",
                    "nro asiento", "numero asiento", "documento", "nro doc", "nro documento"],
    "cargo": ["cargo", "cargos", "debe", "debito", "debitos"],
    "abono": ["abono", "abonos", "haber", "credito", "creditos"],
    "importe": ["cargo abono", "debe haber", "debito credito"],
    "saldo": ["saldo", "saldo acumulado", "saldo final"],
}
TITULOS = {_normalizar(s): campo for campo, lista in SINONIMOS.items() for s in lista}
# Palabras que suelen aparecer en el asiento del pago. Solo ayudan a ordenar candidatos.
PALABRAS_PAGO = ("pago", "vep", "ddjj", "declaracion jurada", "agip", "arciba", "interbanking", "transferencia")
PALABRAS_SALDO_INICIAL = ("saldo anterior", "saldo inicial", "saldo de apertura", "apertura", "transporte")


class MayorInvalido(arciba.ArchivoInvalido):
    """Como ArchivoInvalido, pero con los títulos que se vieron, para elegir las columnas a mano."""

    def __init__(self, mensaje: str, detalles: list[str] | None = None, titulos: list[str] | None = None):
        super().__init__(mensaje, detalles or [])
        self.titulos = titulos or []


@dataclass
class Movimiento:
    fila: int
    fecha: date
    descripcion: str
    comprobante: str
    cargo: Decimal
    abono: Decimal
    saldo: Decimal | None
    marcado: bool = False  # la fila viene pintada de amarillo en el Excel original

    @property
    def neto(self) -> Decimal:
        """Positivo = suma a lo que se debe (abono); negativo = resta (cargo o abono en negativo)."""
        return self.abono - self.cargo


@dataclass
class Mayor:
    fila_titulos: int
    columnas: dict[str, str]  # campo -> título como está en el Excel
    movimientos: list[Movimiento]
    saldo_inicial: Decimal | None = None
    salteadas: list[str] = field(default_factory=list)


# --- Lectura -----------------------------------------------------------------------------------


def _decimal(valor) -> Decimal | None:
    """Celda vacía = None. Acepta números y textos «1.234,56», «-1234.56», «(1.234,56)»."""
    if valor is None or _texto(valor) == "":
        return None
    if isinstance(valor, bool):
        raise ValueError(valor)
    if isinstance(valor, (int, float, Decimal)):
        return Decimal(str(valor)).quantize(CENTAVO)
    texto = re.sub(r"[\s$]", "", _texto(valor))
    negativo = texto.startswith("(") and texto.endswith(")")
    texto = texto.strip("()")
    if "," in texto:
        texto = texto.replace(".", "").replace(",", ".")
    elif texto.count(".") > 1:
        texto = texto.replace(".", "")
    try:
        numero = Decimal(texto).quantize(CENTAVO)
    except InvalidOperation:
        raise ValueError(valor) from None
    return -numero if negativo else numero


def _fecha(valor) -> date | None:
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    texto = _texto(valor)
    if m := re.fullmatch(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})", texto):
        dia, mes, anio = map(int, m.groups())
        anio += 2000 if anio < 100 else 0
    elif m := re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?", texto):
        anio, mes, dia = map(int, m.groups())
    else:
        return None
    try:
        return date(anio, mes, dia)
    except ValueError:
        return None


def _buscar_titulos(filas: list[tuple], elegidas: dict[str, str]) -> tuple[int, dict[int, str]]:
    """La fila de títulos: la primera que tiene fecha, cargo y abono, o fecha y «Cargo/Abono» con
    signo (por nombre o elegidas a mano)."""
    a_mano = {_normalizar(t): campo for campo, t in elegidas.items() if t}
    for numero, fila in enumerate(filas, start=1):
        columnas: dict[int, str] = {}
        for i, titulo in enumerate(fila):
            normal = _normalizar(_texto(titulo))
            campo = a_mano.get(normal) or (TITULOS.get(normal) if normal not in a_mano else None)
            if campo and campo not in columnas.values():
                columnas[i] = campo
        if all(c in columnas.values() for c in OBLIGATORIOS):
            return numero, {i: c for i, c in columnas.items() if c != "importe"}
        if all(c in columnas.values() for c in OBLIGATORIOS_CON_SIGNO):
            return numero, {i: c for i, c in columnas.items() if c not in ("cargo", "abono")}
    vistos = sorted({_texto(t) for fila in filas for t in fila if _texto(t) and not _fecha(t)
                     and _decimal_o_none(t) is None})[:80]
    raise MayorInvalido(
        "No encontré las columnas de fecha, cargo y abono (o una sola «Cargo/Abono» con signo).",
        ["Elegí a mano qué columna es cada cosa: queda guardado para los próximos meses.",
         "Busqué títulos como Fecha, Cargo/Debe y Abono/Haber en las primeras filas."],
        vistos,
    )


def _decimal_o_none(valor) -> Decimal | None:
    try:
        return _decimal(valor)
    except ValueError:
        return None


def _amarillo(celda) -> bool:
    """Relleno amarillo (del claro al fuerte). Los colores del tema de Office no se pueden leer."""
    relleno = getattr(celda, "fill", None)
    if relleno is None or relleno.fill_type != "solid":
        return False
    color = relleno.fgColor
    if color.type == "indexed":
        return color.indexed in (5, 13, 26, 43)  # amarillos de la paleta vieja de Excel
    if color.type != "rgb" or not isinstance(color.rgb, str) or len(color.rgb) < 6:
        return False
    try:
        r, g, b = (int(color.rgb[-6:][i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        return False
    return r >= 220 and g >= 200 and abs(r - g) <= 40 and b < min(r, g) - 15


def leer(contenido: bytes, elegidas: dict[str, str] | None = None) -> Mayor:
    if contenido[:4] == b"\xd0\xcf\x11\xe0":
        raise MayorInvalido("Es un Excel viejo (.xls): abrilo y guardalo como .xlsx.")
    if contenido[:4] != b"PK\x03\x04":
        raise MayorInvalido("El Libro Mayor tiene que ser un Excel (.xlsx).")
    try:
        libro = load_workbook(BytesIO(contenido), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError, OSError, ValueError) as e:
        raise MayorInvalido("No se pudo abrir el Excel.", [str(e)[:200]]) from None
    try:
        celdas = list(libro.worksheets[0].iter_rows())
    finally:
        libro.close()
    filas = [tuple(getattr(c, "value", None) for c in fila) for fila in celdas]
    fila_titulos, columnas = _buscar_titulos(filas[:FILAS_DE_TITULO], elegidas or {})
    titulos = {campo: _texto(filas[fila_titulos - 1][i]) for i, campo in columnas.items()}
    mayor = Mayor(fila_titulos, titulos, [])
    con_signo = "importe" in columnas.values()
    for numero, fila in enumerate(filas[fila_titulos:], start=fila_titulos + 1):
        datos = {campo: fila[i] if i < len(fila) else None for i, campo in columnas.items()}
        if all(_texto(v) == "" for v in datos.values()):
            continue
        descripcion = _texto(datos.get("descripcion"))
        comprobante = _texto(datos.get("comprobante"))
        fecha = _fecha(datos["fecha"])
        try:
            saldo = _decimal(datos.get("saldo"))
            if con_signo:
                # SAP: negativo = abono (lo que se debe), positivo = cargo. El saldo, igual.
                importe = _decimal(datos["importe"])
                cargo = importe if importe and importe > 0 else None
                abono = -importe if importe and importe < 0 else None
                saldo = -saldo if saldo is not None else None
            else:
                cargo, abono = _decimal(datos["cargo"]), _decimal(datos["abono"])
        except ValueError as e:
            mayor.salteadas.append(f"Fila {numero}: «{e}» no es un importe.")
            continue
        texto = _normalizar(f"{_texto(datos['fecha'])} {descripcion} {comprobante}")
        if fecha is None:
            # Renglones sin fecha: el saldo anterior (se guarda) o totales y títulos de la cuenta.
            fila_de_cuenta = con_signo and saldo is not None and not cargo and not abono
            if (any(p in texto for p in PALABRAS_SALDO_INICIAL) or fila_de_cuenta) and mayor.saldo_inicial is None \
                    and not mayor.movimientos:
                mayor.saldo_inicial = saldo if saldo is not None else (abono or Decimal(0)) - (cargo or Decimal(0))
            elif cargo or abono:
                mayor.salteadas.append(f"Fila {numero}: tiene importes pero no tiene fecha («{_texto(datos['fecha'])}»).")
            continue
        if not cargo and not abono:
            continue
        pintada = any(_amarillo(celdas[numero - 1][i]) for i in columnas if i < len(celdas[numero - 1]))
        mayor.movimientos.append(Movimiento(numero, fecha, descripcion, comprobante,
                                            cargo or Decimal("0.00"), abono or Decimal("0.00"), saldo, pintada))
    if not mayor.movimientos:
        raise MayorInvalido("El Libro Mayor no tiene movimientos con fecha.", mayor.salteadas[:10],
                            [t for t in titulos.values()])
    return mayor


# --- Decisiones del período (qué movimiento es el pago) ----------------------------------------


def _archivo_decisiones(periodo_id: str):
    return DATOS / "mayor" / f"{periodo_id}.json"


def decisiones(periodo_id: str) -> dict:
    try:
        return json.loads(_archivo_decisiones(periodo_id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def elegir_pago(periodo_id: str, fila: int | None) -> None:
    """``fila``: la fila del Excel que es el pago del mes anterior; 0 = no hay pago en el mayor; None = sin decidir."""
    decidir(periodo_id, "pago", fila)


def decidir(periodo_id: str, clave: str, valor) -> None:
    datos = decisiones(periodo_id)
    datos[clave] = valor
    ruta = _archivo_decisiones(periodo_id)
    ruta.parent.mkdir(parents=True, exist_ok=True)
    ruta.write_text(json.dumps(datos, indent=2), encoding="utf-8")


# --- Análisis ----------------------------------------------------------------------------------


def _en_periodo(d: date, periodo_id: str) -> bool:
    return f"{d:%Y-%m}" == periodo_id


def _digitos(texto: str) -> str:
    return re.sub(r"\D", "", texto).lstrip("0")


def _numeros(m: Movimiento) -> set[str]:
    """Los números de comprobante que aparecen en la descripción (de 3 cifras o más)."""
    return {n.lstrip("0") for n in re.findall(r"\d{3,}", f"{m.descripcion} {m.comprobante}")} - {""}


def neutralizadas(movimientos: list[Movimiento], excluir: set[int]) -> dict[int, int]:
    """Pares que se anulan dentro del mayor: mismo importe con signo contrario (63.000 y −63.000).

    Se emparejan en el orden del Excel; si hay varios posibles, primero el que comparte un número
    de comprobante. Devuelve fila -> fila con la que se neutraliza (en los dos sentidos)."""
    pares: dict[int, int] = {}
    abiertos: dict[Decimal, list[Movimiento]] = {}
    for m in sorted(movimientos, key=lambda x: x.fila):
        if not m.neto or m.fila in excluir:
            continue
        lista = abiertos.get(-m.neto)
        if lista:
            otro = next((o for o in lista if _numeros(o) & _numeros(m)), lista[0])
            lista.remove(otro)
            pares[m.fila], pares[otro.fila] = otro.fila, m.fila
        else:
            abiertos.setdefault(m.neto, []).append(m)
    return pares


def _candidatos_pago(movs: list[Movimiento], saldo_anterior: Decimal | None, total_anterior: Decimal | None) -> list[dict]:
    salida = []
    for m in movs:
        if not m.cargo:
            continue
        motivos = []
        if saldo_anterior is not None and m.cargo == saldo_anterior:
            motivos.append("Es igual al saldo con que cerró el mes anterior")
        if total_anterior is not None and m.cargo == total_anterior:
            motivos.append("Es igual al total del período anterior cargado en el sistema")
        palabras = [p for p in PALABRAS_PAGO if p in _normalizar(f"{m.descripcion} {m.comprobante}")]
        if palabras:
            motivos.append("La descripción dice " + ", ".join(f"«{p}»" for p in palabras))
        if motivos:
            salida.append({"fila": m.fila, "fecha": f"{m.fecha:%d/%m/%Y}", "descripcion": m.descripcion,
                           "importe": _s(m.cargo), "motivos": motivos, "puntos": len(motivos)})
    salida.sort(key=lambda c: (-c["puntos"], c["fila"]))
    return salida


def analizar(mayor: Mayor, periodo_id: str, operaciones: list[tuple[int, arciba.Registro]], notas: list,
             total_anterior: Decimal | None, pago_elegido: int | None) -> dict:
    """``operaciones``: (línea, registro RP); ``notas``: NotaCredito del período."""
    del_mes = [m for m in mayor.movimientos if _en_periodo(m.fecha, periodo_id)]
    antes = [m for m in mayor.movimientos if f"{m.fecha:%Y-%m}" < periodo_id]
    despues = [m for m in mayor.movimientos if f"{m.fecha:%Y-%m}" > periodo_id]

    # Saldo con que cerró el mes anterior: el saldo de la última fila anterior al mes, o el
    # saldo inicial más lo que se movió antes. Positivo = lo que se debía a AGIP.
    saldo_anterior = None
    if antes and antes[-1].saldo is not None:
        saldo_anterior = antes[-1].saldo
    elif mayor.saldo_inicial is not None:
        saldo_anterior = mayor.saldo_inicial + sum((m.abono - m.cargo for m in antes), Decimal("0.00"))

    candidatos = _candidatos_pago(del_mes, saldo_anterior and abs(saldo_anterior), total_anterior)
    filas_del_mes = {m.fila for m in del_mes}
    if pago_elegido is not None and pago_elegido != 0 and pago_elegido not in filas_del_mes:
        pago_elegido = None
    pago = pago_elegido if pago_elegido is not None else None
    sugerido = candidatos[0]["fila"] if candidatos else None

    # Cruce por importe exacto. Si el número de comprobante aparece en el mayor, se prefiere ese.
    # El índice identifica la línea aunque haya dos archivos (percepciones y retenciones) con la misma línea.
    libres_rp = [(linea, r, arciba.a_importe(r["total"]), _digitos(r["nro_comprobante"]), i)
                 for i, (linea, r) in enumerate(operaciones)]
    libres_nc = [(n.linea, n.registro, arciba.a_importe(n.registro["a_deducir"]), _digitos(n.registro["nro_nc"]), i)
                 for i, n in enumerate(notas)]
    cruce: dict[int, dict] = {}

    def buscar(m: Movimiento, importe: Decimal, libres: list, archivo: str) -> None:
        texto = _digitos(f"{m.descripcion} {m.comprobante}")
        iguales = [x for x in libres if x[2] == importe]
        if not iguales:
            return
        elegido = next((x for x in iguales if x[3] and x[3] in texto), iguales[0])
        libres.remove(elegido)
        linea, r = elegido[0], elegido[1]
        cruce[m.fila] = {"archivo": archivo, "linea": linea, "indice": elegido[4], "documento": r["documento"],
                         "comprobante": (r["nro_nc"] if archivo == "NC" else r["nro_comprobante"]).lstrip("0") or "0",
                         "por_numero": bool(elegido[3] and elegido[3] in texto)}

    for m in del_mes:
        if m.fila == pago:
            continue
        if m.neto > 0:
            buscar(m, m.neto, libres_rp, "RP")
        elif m.neto < 0:  # un cargo o un abono en negativo: resta, como una nota de crédito
            buscar(m, -m.neto, libres_nc, "NC")

    # El pago no se neutraliza con nada. Sin confirmar, se deja afuera el sugerido.
    excluir = {pago} if pago else ({sugerido} if pago is None and sugerido else set())
    neutra = neutralizadas(mayor.movimientos, excluir)

    def tipo(m: Movimiento) -> str:
        if m.fila == pago:
            return "pago"
        if m.fila in cruce:
            return "nota" if cruce[m.fila]["archivo"] == "NC" else "operacion"
        if m.fila in neutra:
            return "neutralizada"
        return "cargo" if m.neto < 0 else "abono"  # el cargo puede ser una NC o el pago sin confirmar

    def fila(m: Movimiento, del_mes_: bool) -> dict:
        en_txt = m.fila in cruce
        return {**_mov(m), "en_txt": en_txt, "txt": cruce.get(m.fila),
                "tipo": tipo(m) if del_mes_ else ("neutralizada" if m.fila in neutra else "fuera"),
                "del_mes": del_mes_, "neutraliza_con": neutra.get(m.fila),
                "amarillo": m.fila in neutra, "marcado_original": m.marcado,  # amarillo = cargo y abono que se anulan
                "candidato_pago": next((c["motivos"] for c in candidatos if c["fila"] == m.fila), None) if del_mes_ else None}

    movimientos = [fila(m, True) for m in del_mes]
    otros = [fila(m, False) for m in [*antes, *despues]]
    todas = movimientos + otros

    abonos = sum((m.neto for m in del_mes if m.neto > 0), Decimal("0.00"))
    cargos_sin_pago = sum((-m.neto for m in del_mes if m.neto < 0 and m.fila != pago), Decimal("0.00"))
    pago_mov = next((m for m in del_mes if m.fila == pago), None)
    total_rp = sum((arciba.a_importe(r["total"]) or Decimal(0) for _, r in operaciones), Decimal("0.00"))
    total_nc = sum((arciba.a_importe(n.registro["a_deducir"]) or Decimal(0) for n in notas if n.incluida), Decimal("0.00"))
    lineas_en_mayor = {(c["archivo"], c["linea"]) for c in cruce.values()}

    return {
        "columnas": mayor.columnas,
        "fila_titulos": mayor.fila_titulos,
        "salteadas": mayor.salteadas,
        "movimientos_del_mes": len(del_mes),
        "movimientos_fuera": len(otros),
        "saldo_anterior": _s(saldo_anterior),
        "pago": {
            "elegido": pago,  # None = sin decidir; 0 = no hay pago en este mayor
            "sugerido": sugerido,
            "candidatos": candidatos,
            "importe": _s(pago_mov.cargo) if pago_mov else None,
            "diferencia_con_saldo": _s(pago_mov.cargo - abs(saldo_anterior)) if pago_mov and saldo_anterior is not None else None,
        },
        "a_pagar": {
            "segun_txt": _s(total_rp - total_nc),
            "percepciones_y_retenciones_txt": _s(total_rp),
            "notas_txt": _s(total_nc),
            "segun_mayor": _s(abonos - cargos_sin_pago),
            "abonos_mayor": _s(abonos),
            "cargos_mayor": _s(cargos_sin_pago),
            "diferencia": _s((total_rp - total_nc) - (abonos - cargos_sin_pago)),
        },
        "cruce": {
            "en_los_dos": len(cruce),
            "solo_mayor": sum(1 for m in del_mes if m.fila not in cruce and m.fila not in neutra and m.fila != pago),
            "solo_txt_operaciones": sum(1 for linea, _ in operaciones if ("RP", linea) not in lineas_en_mayor),
            "solo_txt_notas": sum(1 for n in notas if ("NC", n.linea) not in lineas_en_mayor),
            "neutralizadas": len(neutra),
            "amarillas": sum(1 for x in todas if x["amarillo"]),
            "marcadas_original": sum(1 for x in todas if x["marcado_original"]),
            # Solo si el Excel trae colores: el estudio pinta lo que se neutraliza; filas donde no coincide.
            "distintas_del_original": sum(1 for x in todas if (x["neutraliza_con"] is not None) != x["marcado_original"])
                                      if any(x["marcado_original"] for x in todas) else 0,
        },
        "notas_en_mayor": [x for x in movimientos if x["tipo"] in ("nota", "cargo", "neutralizada")],
        "lineas_en_mayor": sorted(lineas_en_mayor),
        "movimientos": movimientos + otros,
    }


def _s(valor: Decimal | None) -> str | None:
    return None if valor is None else str(valor.quantize(CENTAVO))


def _mov(m: Movimiento) -> dict:
    d = asdict(m)
    d["fecha"] = f"{m.fecha:%d/%m/%Y}"
    for k in ("cargo", "abono", "saldo"):
        d[k] = _s(d[k])
    return d
