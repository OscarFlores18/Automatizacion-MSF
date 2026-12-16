"""Impuesto a los débitos y créditos (Xubio + ARCA), un mes por vez.

Entran dos Excel: el Libro Mayor de Xubio del mes (cuentas Impuesto al débito e Impuesto al
crédito) y los papeles de trabajo. Con eso se arman:
- lo que va por banco: la suma del «Debe» de cada cuenta;
- los papeles de trabajo con las dos filas del mes completas (débito y crédito), en una copia;
- el asiento de reclasificación para Xubio, con el saldo de cada cuenta en el «Haber» y el total
  en el «Debe» de Impuesto Ley Computable;
- las compensaciones de ARCA, una por banco: débito + crédito.

Nada de esto escribe en Xubio ni en ARCA: muestra qué cargar, y la persona lo hace y lo registra.
Ante la duda (banco que no se reconoce, celda ya completa, filas que no están) marca y frena.
"""

from __future__ import annotations

import calendar
import json
import re
import threading
import zipfile
from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from io import BytesIO
from pathlib import Path

from openpyxl import Workbook, load_workbook

from .db import DATOS
from .mayor import TITULOS, MayorInvalido, _decimal
from .planilla import _normalizar, _texto
from .servicio import ErrorDeUso, NoExiste

CARPETA = DATOS / "debito_credito"
PERIODO_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
MESES = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")
MESES_LARGOS = ("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre")
MAXIMO = 30_000_000
CERO = Decimal(0)
XLS = b"\xd0\xcf\x11\xe0"  # así empieza un Excel viejo
VACIO = (None, "", 0)
CUENTAS = {"debito": "Impuesto al débito", "credito": "Impuesto al crédito"}
COMPUTABLE = "Impuesto Ley Computable"
# Cómo aparece cada banco en los movimientos. Las columnas salen de los papeles de trabajo.
BANCOS = {
    "SANTANDER": ("santander",),
    "BBVA": ("bbva", "frances"),
    "MERCADO PAGO": ("mercado pago", "mercadopago"),
}
_candado = threading.RLock()


def validar_periodo(periodo: str) -> str:
    if not PERIODO_RE.match(periodo):
        raise ErrorDeUso("El período no es válido.")
    return periodo


def nombre_mes(periodo: str) -> str:
    anio, mes = periodo.split("-")
    return f"{MESES_LARGOS[int(mes) - 1]} {anio}"


# --- Libro Mayor de Xubio ----------------------------------------------------------------------


@dataclass
class Movimiento:
    fila: int
    fecha: str  # dd/mm/aaaa
    cuenta: str  # debito | credito
    detalle: str
    debe: Decimal
    haber: Decimal


@dataclass
class Mayor:
    movimientos: list[Movimiento] = field(default_factory=list)
    saldos: dict[str, Decimal] = field(default_factory=dict)  # el último «Saldo» que muestra el Excel
    avisos: list[str] = field(default_factory=list)


def cuenta_de(texto: str) -> str | None:
    """«Impuesto al débito» → debito. Si nombra a las dos o a ninguna, no se decide."""
    t = f" {_normalizar(texto)} "
    if not re.search(r" imp(uesto|to)?s? ", t):
        return None
    d, c = bool(re.search(r" deb(ito)?s? ", t)), bool(re.search(r" cred(ito)?s? ", t))
    return "debito" if d and not c else "credito" if c and not d else None


def _fecha(valor) -> date | None:
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    m = re.match(r"^\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b", _texto(valor))  # Xubio muestra 01-11-2026
    try:
        return date(int(m[3]), int(m[2]), int(m[1])) if m else None
    except ValueError:
        return None


def _desde_xls(contenido: bytes) -> Workbook:
    """El formato viejo (.xls), que es uno de los que exporta Xubio: se pasan los valores, nada más."""
    import xlrd

    viejo = xlrd.open_workbook(file_contents=contenido)
    hoja, libro = viejo.sheet_by_index(0), Workbook()
    for n in range(hoja.nrows):
        libro.active.append([xlrd.xldate_as_datetime(c.value, viejo.datemode) if c.ctype == xlrd.XL_CELL_DATE
                             else c.value if c.ctype in (xlrd.XL_CELL_TEXT, xlrd.XL_CELL_NUMBER) else None for c in hoja.row(n)])
    return libro


def _abrir(contenido: bytes, que: str, **opciones):
    if contenido[:4] == XLS and que == "el Libro Mayor":
        try:
            return _desde_xls(contenido)
        except Exception as e:  # noqa: BLE001 - xlrd falla de muchas formas con un archivo dañado
            raise MayorInvalido(f"No se pudo leer {que}: el Excel está dañado.") from e
    try:
        return load_workbook(BytesIO(contenido), **opciones)
    except (zipfile.BadZipFile, KeyError, ValueError, OSError) as e:
        raise MayorInvalido(f"No se pudo leer {que}: tiene que ser un Excel .xlsx.") from e


def _columnas(celdas: list) -> dict[str, int] | None:
    """Los títulos, si esta fila es la de los títulos: fecha, debe y haber (y cuenta y saldo, si están)."""
    encontradas: dict[str, int] = {}
    for i, v in enumerate(celdas):
        t = _normalizar(_texto(v))
        campo = "cuenta" if t in ("cuenta", "cuenta contable", "nombre cuenta", "nombre de cuenta") else TITULOS.get(t)
        if campo and campo not in encontradas:
            encontradas[campo] = i
    return encontradas if {"fecha", "cargo", "abono"} <= encontradas.keys() else None


def leer_mayor(contenido: bytes, periodo: str) -> Mayor:
    """Los movimientos del mes de las dos cuentas. La cuenta puede venir en una columna o como
    título arriba de cada grupo de movimientos; las demás cuentas se ignoran."""
    libro = _abrir(contenido, "el Libro Mayor", data_only=True)
    anio, mes = map(int, periodo.split("-"))
    salida, col, actual, vistos, fuera = Mayor(), None, None, [], 0
    for n, fila in enumerate(libro.active.iter_rows(values_only=True), start=1):
        celdas = list(fila)
        llenas = [_texto(v) for v in celdas if _texto(v)]
        if not llenas:
            continue
        titulos = _columnas(celdas)
        if titulos:
            col = titulos
            continue
        if any(_normalizar(t) in ("saldo inicial", "saldo anterior") for t in llenas) and "cuenta" in (col or {}):
            continue  # Xubio lo pone con la fecha del último día del mes anterior
        fecha = _fecha(celdas[col["fecha"]]) if col else None
        if fecha is None:
            # Título de un grupo («Impuesto al débito»), un total o el saldo inicial.
            vistos += llenas[:3]
            texto = " ".join(x for x in llenas if not re.fullmatch(r"[\d.,$\s()-]+", x))
            if texto and not re.match(r"(sub)?total|saldo|transporte|desde|hasta|periodo|filtro|fecha", _normalizar(texto)):
                actual = cuenta_de(texto)
            continue
        cuenta = cuenta_de(_texto(celdas[col["cuenta"]])) if "cuenta" in col else actual
        if cuenta is None:
            continue
        try:
            debe, haber = (_decimal(celdas[col[c]]) or CERO for c in ("cargo", "abono"))
            saldo = _decimal(celdas[col["saldo"]]) if "saldo" in col else None
        except (ValueError, InvalidOperation) as e:
            raise MayorInvalido(f"Fila {n} del Libro Mayor: hay un importe que no es un número.") from e
        if (fecha.year, fecha.month) != (anio, mes):
            fuera += 1
            continue
        if saldo is not None:
            salida.saldos[cuenta] = saldo
        ignorar = {col["fecha"], col["cargo"], col["abono"], col.get("saldo"), col.get("cuenta")}
        detalle = " · ".join(_texto(v) for i, v in enumerate(celdas) if i not in ignorar and _texto(v))
        salida.movimientos.append(Movimiento(n, f"{fecha:%d/%m/%Y}", cuenta, detalle, debe, haber))
    if col is None:
        raise MayorInvalido("No encontré los títulos Fecha, Debe y Haber en el Libro Mayor.",
                            ["Lo que se ve arriba: " + " · ".join(vistos[:12])] if vistos else [])
    if not salida.movimientos:
        raise MayorInvalido(f"El Libro Mayor no tiene movimientos de {nombre_mes(periodo)} en «Impuesto al débito» ni en «Impuesto al crédito».")
    if fuera:
        salida.avisos.append(f"Se dejaron afuera {fuera} movimientos de otros meses.")
    for c, nombre in CUENTAS.items():
        if not any(m.cuenta == c for m in salida.movimientos):
            salida.avisos.append(f"No hay movimientos en «{nombre}»: revisá que el Excel tenga las dos cuentas.")
    return salida


# --- Papeles de trabajo ------------------------------------------------------------------------


@dataclass
class Papel:
    hoja: str
    bancos: dict[str, int]  # título de la columna -> número de columna
    filas: list[int]  # las dos filas del mes: primero débito, después crédito
    etiqueta: str
    escritas: dict[str, list] = field(default_factory=dict)  # lo que ya hay en esas filas, por banco
    aviso: str = ""
    problema: str = ""


def _mes_anio(valor) -> tuple[int, int] | None:
    """«nov-25», «nov 2025» o una fecha → (2025, 11)."""
    f = _fecha(valor)
    if f:
        return f.year, f.month
    m = re.match(r"^\s*([a-zA-Z]{3,10})\.?[\s/-]+(\d{4}|\d{2})\s*$", _texto(valor))
    corto = m and m[1][:3].lower().replace("set", "sep")
    if not m or corto not in MESES:
        return None
    return int(m[2]) + (2000 if len(m[2]) == 2 else 0), MESES.index(corto) + 1


def _tabla_papel(libro):
    """La tabla de los papeles: la hoja, la columna de cada banco y las filas de cada (año, mes)."""
    for hoja in libro:
        for fila in hoja.iter_rows(max_row=40):
            titulos = {_normalizar(_texto(c.value)): c.column for c in fila if _texto(c.value)}
            if "mes" in titulos and "total" in titulos:
                break
        else:
            continue
        c_mes, c_total, arriba = titulos["mes"], titulos["total"], fila[0].row
        bancos = {_texto(c.value): c.column for c in fila if c_mes < c.column < c_total and _texto(c.value)}
        filas: dict[tuple[int, int], list[int]] = {}
        for n in range(arriba + 1, hoja.max_row + 1):
            ma = _mes_anio(hoja.cell(n, c_mes).value)
            if ma:
                filas.setdefault(ma, []).append(n)
        return hoja, bancos, filas
    raise MayorInvalido("No encontré la tabla de los papeles de trabajo: tiene que tener una fila de títulos con «MES», los bancos y «TOTAL».")


def _hoy() -> date:
    return date.today()


def detectar_periodo(contenido: bytes) -> str:
    """De qué mes son los papeles: el primero sin completar después del último completo. Si ese mes
    todavía no terminó (o no queda ninguno vacío), el último completo. El año sale del calendario: la
    planilla se reusa de un año a otro y puede decir «nov-25» en noviembre de 2026."""
    hoja, bancos, filas = _tabla_papel(_abrir(contenido, "los papeles de trabajo"))
    meses = sorted(filas.items(), key=lambda x: x[1][0])
    llenos = [any(hoja.cell(n, c).value not in VACIO for n in ns for c in bancos.values()) for _, ns in meses]
    ultimo = max((i for i, lleno in enumerate(llenos) if lleno), default=-1)
    hoy = _hoy()
    cerrado = _mover(f"{hoy.year}-{hoy.month:02d}", -1)
    if ultimo < 0:  # planilla nueva, toda vacía: el último mes cerrado, si está
        elegido = cerrado[1] if any(m == cerrado[1] for (_, m), _ in meses) else None
    else:
        vacio = next((m for (_, m), ns in meses[ultimo + 1:] if len(ns) == 2), None)
        elegido = vacio if vacio and vacio != hoy.month else meses[ultimo][0][1]
    if not elegido:
        raise MayorInvalido("No pude detectar de qué mes son los papeles de trabajo: no hay un mes completo ni el último mes cerrado para completar.")
    return f"{cerrado[0] - (elegido > cerrado[1])}-{elegido:02d}"


def _leer_papel(libro, periodo: str) -> Papel:
    anio, mes = map(int, periodo.split("-"))
    hoja, bancos, filas = _tabla_papel(libro)
    etiqueta = f"{MESES[mes - 1]}-{anio % 100:02d}"
    papel = Papel(hoja.title, bancos, filas.get((anio, mes), []), etiqueta)
    if not papel.filas:
        # Las planillas vienen con los meses escritos de antemano: si hay un solo «nov» de otro
        # año con las dos filas vacías, es el lugar para completar. Se usa, pero se avisa.
        otras = [(a, ns) for (a, m), ns in filas.items() if m == mes and len(ns) == 2
                 and all(hoja.cell(n, c).value in VACIO for n in ns for c in bancos.values())]
        if len(otras) == 1:
            papel.filas = otras[0][1]
            papel.etiqueta = f"{MESES[mes - 1]}-{otras[0][0] % 100:02d}"
            papel.aviso = (f"La planilla dice «{papel.etiqueta}» en vez de «{etiqueta}»: se completan esas dos filas, que están vacías. "
                           "El nombre del mes no se cambia.")
    if len(papel.filas) != 2:
        papel.problema = (f"Los papeles de trabajo tienen {len(papel.filas)} filas para «{etiqueta}» y tienen que ser 2 "
                          "(débito y crédito). Corregilo en el Excel y volvé a cargarlo.")
    else:
        papel.escritas = {b: [hoja.cell(n, c).value for n in papel.filas] for b, c in bancos.items()}
    return papel


def banco_de(detalle: str, columnas: list[str]) -> str | None:
    """La columna del banco que nombra el movimiento. Si nombra a más de uno, no se decide."""
    t = _normalizar(detalle)
    halladas = []
    for columna in columnas:
        nombre = _normalizar(columna)
        claves = next((v for v in BANCOS.values() if any(a in nombre for a in v)), (nombre,))
        if any(re.search(rf"\b{re.escape(a)}\b", t) for a in claves):
            halladas.append(columna)
    return halladas[0] if len(halladas) == 1 else None


# --- Lo guardado de cada período ---------------------------------------------------------------


def _carpeta(periodo: str) -> Path:
    return CARPETA / validar_periodo(periodo)


def _estado(periodo: str) -> dict:
    archivo = _carpeta(periodo) / "estado.json"
    if not archivo.exists():
        return {"archivos": {}, "bancos": {}, "asiento": None, "compensaciones": {}}
    # Si está roto, que falle: tomarlo como vacío haría olvidar compensaciones ya hechas.
    return json.loads(archivo.read_text(encoding="utf-8"))


def _grabar(periodo: str, estado: dict) -> None:
    carpeta = _carpeta(periodo)
    carpeta.mkdir(parents=True, exist_ok=True)
    nuevo = carpeta / "estado.nuevo"
    nuevo.write_text(json.dumps(estado, ensure_ascii=False, indent=1), encoding="utf-8")
    nuevo.replace(carpeta / "estado.json")


def _nombre(nombre: str) -> str:
    return re.sub(r"[^\w .()-]", "_", Path(nombre).name)[-120:] or "archivo"


def _guardar_archivo(periodo: str, cual: str, nombre: str, contenido: bytes) -> dict:
    carpeta = _carpeta(periodo)
    carpeta.mkdir(parents=True, exist_ok=True)
    guardado = f"{datetime.now():%Y-%m-%d_%H%M%S_%f}_{cual}_{_nombre(nombre)}"
    (carpeta / guardado).write_bytes(contenido)
    return {"nombre": _nombre(nombre), "guardado": guardado, "cargado": datetime.now().isoformat(timespec="seconds")}


def _contenido(periodo: str, estado: dict, cual: str) -> bytes | None:
    a = estado["archivos"].get(cual)
    return (_carpeta(periodo) / a["guardado"]).read_bytes() if a else None


def _sin_compensaciones(estado: dict) -> None:
    if estado["compensaciones"]:
        raise ErrorDeUso("Ya hay compensaciones registradas con estos importes. Si hay que cambiar algo, primero sacá el registro.")


def cargar(periodo: str, cual: str, nombre: str, contenido: bytes, origen: str = "") -> dict:
    """Guarda el original tal cual. Cambiar un archivo obliga a revisar de nuevo el asiento."""
    if len(contenido) > MAXIMO:
        raise ErrorDeUso("El archivo es demasiado grande.")
    with _candado:
        estado = _estado(periodo)
        _sin_compensaciones(estado)
        if cual == "mayor":
            leer_mayor(contenido, periodo)
            estado["bancos"] = {}
        else:
            _leer_papel(_abrir(contenido, "los papeles de trabajo"), periodo)
        estado["archivos"][cual] = {**_guardar_archivo(periodo, cual, nombre, contenido), "origen": origen}
        estado["asiento"] = estado["control"] = None
        _grabar(periodo, estado)
    return resumen(periodo)


def cargar_papel(nombre: str, contenido: bytes) -> dict:
    """Los papeles de trabajo, en el mes que les corresponde."""
    if len(contenido) > MAXIMO:
        raise ErrorDeUso("El archivo es demasiado grande.")
    return cargar(detectar_periodo(contenido), "papel", nombre, contenido)


def cambiar_mes(periodo: str, nuevo: str) -> dict:
    """Si el mes detectado no era: los mismos papeles pasan a otro mes."""
    with _candado:
        estado = _estado(periodo)
        _sin_compensaciones(estado)
        contenido = _contenido(periodo, estado, "papel")
        if contenido is None:
            raise ErrorDeUso("Primero cargá los papeles de trabajo.")
        if validar_periodo(nuevo) == periodo:
            return resumen(periodo)
        r = cargar(nuevo, "papel", estado["archivos"]["papel"]["nombre"], contenido)
        estado["archivos"].pop("papel")  # el archivo queda en la carpeta; solo deja de ser de ese mes
        _grabar(periodo, estado)
    return r


def quitar(periodo: str, cual: str) -> dict:
    """Saca un Excel del mes. El archivo queda en la carpeta: solo deja de usarse."""
    with _candado:
        estado = _estado(periodo)
        _sin_compensaciones(estado)
        if not estado["archivos"].pop(cual, None):
            raise NoExiste("Ese archivo ya no está cargado.")
        if cual == "mayor":
            estado["bancos"] = {}
        estado["asiento"] = estado["control"] = None
        _grabar(periodo, estado)
    return resumen(periodo)


def historial() -> list[dict]:
    """Un renglón por mes cargado: qué falta y los papeles completos para volver a bajarlos."""
    lista = []
    for carpeta in sorted(CARPETA.glob("????-??"), reverse=True) if CARPETA.is_dir() else []:
        try:
            r = resumen(carpeta.name)
        except (ErrorDeUso, MayorInvalido, ValueError, KeyError, OSError):
            continue  # un mes dañado no tapa a los demás: al abrirlo se ve el error
        if not r["archivos"]:
            continue
        hechas = [c["hecha"] for c in r["compensaciones"] if c["hecha"]]
        lista.append({"periodo": r["periodo"], "periodo_nombre": r["periodo_nombre"], "listo": r["listo"],
                      "con_mayor": "mayor" in r["archivos"], "problemas": len(r["problemas"]),
                      "cargado": max(a["cargado"] for a in r["archivos"].values()),
                      "total": _plata(sum((Decimal(str(b["total"])) for b in r["bancos"]), CERO)),
                      "asiento": bool(r["asiento"] and r["asiento"]["revision"] and r["asiento"]["revision"]["respuesta"] == "si"),
                      "bancos": len(r["compensaciones"]), "hechas": len(hechas)})
    return lista


def _asiento_hecho(movimientos: list[Movimiento], saldos: dict[str, Decimal]) -> str | None:
    """Si el asiento de reclasificación del mes ya está en el mayor, cuál es. Solo si deja las dos
    cuentas en cero y todo lo que hay en el Haber dice «reclasificación»: si no, lo mira una persona."""
    en_haber = [m for m in movimientos if m.haber]
    if not en_haber or any(saldos.values()) or not all("reclasif" in _normalizar(m.detalle) for m in en_haber):
        return None
    return " / ".join(dict.fromkeys(m.detalle for m in en_haber))


def _concepto(anio: int, mes: int) -> str:
    """Como se llama en Xubio: «RECLASIFICACION IMP DEB CRED 11-26»."""
    return f"RECLASIFICACION IMP DEB CRED {mes:02d}-{anio % 100:02d}"


def _mover(periodo: str, meses: int) -> tuple[int, int]:
    anio, mes = map(int, periodo.split("-"))
    n = anio * 12 + mes - 1 + meses
    return n // 12, n % 12 + 1


def _fin(anio: int, mes: int) -> str:
    return f"{calendar.monthrange(anio, mes)[1]:02d}/{mes:02d}/{anio}"


def _plata(d: Decimal) -> float:
    return float(round(d, 2))


def _pesos(d: Decimal) -> str:
    return f"{d:,.2f}".translate(str.maketrans(",.", ".,"))


def _escrita(v) -> Decimal | None:
    try:
        return _decimal(v)
    except (ValueError, InvalidOperation):
        return None


def resumen(periodo: str) -> dict:
    """Todo lo que muestra la pantalla: se calcula siempre de los archivos guardados."""
    estado = _estado(periodo)
    anio, mes = map(int, periodo.split("-"))
    salida = {
        "periodo": periodo, "periodo_nombre": nombre_mes(periodo), "fecha_desde": f"01/{mes:02d}/{anio}", "fecha_hasta": _fin(anio, mes),
        "archivos": {k: {**{x: v[x] for x in ("nombre", "cargado", "origen")}, "tamano": (_carpeta(periodo) / v["guardado"]).stat().st_size} for k, v in estado["archivos"].items()},
        "movimientos": [], "columnas": list(BANCOS), "bancos": [], "cuentas": [], "avisos": [], "problemas": [],
        "papel": None, "asiento": None, "compensaciones": [], "listo": False, "mayor_con_errores": False,
    }
    crudo_mayor, crudo_papel = _contenido(periodo, estado, "mayor"), _contenido(periodo, estado, "papel")
    papel = _leer_papel(_abrir(crudo_papel, "los papeles de trabajo"), periodo) if crudo_papel else None
    if papel:
        salida["columnas"] = list(papel.bancos)
        salida["papel"] = {"hoja": papel.hoja, "etiqueta": papel.etiqueta, "filas": papel.filas, "aviso": papel.aviso}
        salida["problemas"] += [papel.problema] if papel.problema else []
    if not crudo_mayor:
        return salida
    columnas = salida["columnas"]
    mayor = leer_mayor(crudo_mayor, periodo)
    salida["avisos"] += mayor.avisos
    salida["mayor_con_errores"] = len({m.cuenta for m in mayor.movimientos}) < len(CUENTAS)

    por_banco = {b: {"debito": CERO, "credito": CERO} for b in columnas}
    sin_banco = 0
    for m in mayor.movimientos:
        elegido = estado["bancos"].get(str(m.fila))
        banco = elegido if elegido in columnas else banco_de(m.detalle, columnas)
        salida["movimientos"].append({**asdict(m), "debe": _plata(m.debe), "haber": _plata(m.haber), "banco": banco, "a_mano": elegido in columnas})
        if banco:
            por_banco[banco][m.cuenta] += m.debe
        elif m.debe:
            sin_banco += 1
    if sin_banco:
        salida["problemas"].append(f"{sin_banco} {'movimiento no dice' if sin_banco == 1 else 'movimientos no dicen'} de qué banco es. "
                                   "Elegilo en la lista de movimientos.")

    debes, haberes = ({c: sum((getattr(m, que) for m in mayor.movimientos if m.cuenta == c), CERO) for c in CUENTAS} for que in ("debe", "haber"))
    saldos = {c: debes[c] - haberes[c] for c in CUENTAS}
    hecho = _asiento_hecho(mayor.movimientos, saldos)
    for c, nombre in CUENTAS.items():
        debe, haber = debes[c], haberes[c]
        salida["cuentas"].append({"cuenta": c, "nombre": nombre, "debe": _plata(debe), "haber": _plata(haber), "saldo": _plata(saldos[c])})
        if haber and not hecho:
            salida["mayor_con_errores"] = True
            salida["problemas"].append(f"«{nombre}» tiene {_pesos(haber)} en el Haber: puede que el asiento del mes ya esté hecho o que haya una "
                                       "corrección. El saldo no coincide con lo que va por banco: revisalo en Xubio y volvé a bajar el Libro Mayor.")
        if c in mayor.saldos and abs(mayor.saldos[c]) != abs(saldos[c]):
            salida["avisos"].append(f"El saldo de «{nombre}» en Xubio es {_pesos(mayor.saldos[c])} y el del mes da {_pesos(saldos[c])}: "
                                    "puede arrastrar meses anteriores.")

    for b in columnas:
        nuevos = [por_banco[b]["debito"], por_banco[b]["credito"]]
        antes = papel.escritas.get(b, [None, None]) if papel else [None, None]
        if any(a not in VACIO and _escrita(a) != x for a, x in zip(antes, nuevos)):
            salida["problemas"].append(f"En los papeles de trabajo, «{b}» ya tiene otro importe en «{papel.etiqueta}». No se pisa: revisalo en el Excel.")
        salida["bancos"].append({"banco": b, "debito": _plata(nuevos[0]), "credito": _plata(nuevos[1]), "total": _plata(sum(nuevos))})

    pasar = debes if hecho else saldos  # lo que va (o ya fue) al Haber de cada cuenta
    total = sum(pasar.values(), CERO)
    ant, sig = _mover(periodo, -1), _mover(periodo, 1)
    salida["asiento"] = {
        "cuenta_filtro": COMPUTABLE, "filtro_desde": f"01/{ant[1]:02d}/{ant[0]}", "filtro_hasta": _fin(*sig),
        "fecha_anterior": _fin(*ant), "fecha": _fin(anio, mes),
        "concepto_anterior": _concepto(*ant), "concepto": _concepto(anio, mes), "ya_hecho": hecho,
        "lineas": [{"cuenta": CUENTAS["debito"], "debe": 0, "haber": _plata(pasar["debito"])},
                   {"cuenta": CUENTAS["credito"], "debe": 0, "haber": _plata(pasar["credito"])},
                   {"cuenta": COMPUTABLE, "debe": _plata(total), "haber": 0}],
        "revision": estado["asiento"], "control": estado.get("control"),
    }
    importes = {b: sum(por_banco[b].values(), CERO) for b in columnas if any(por_banco[b].values())}
    resto = sum(importes.values(), CERO)
    for b, importe in importes.items():
        salida["compensaciones"].append({"banco": b, "debito": _plata(por_banco[b]["debito"]), "credito": _plata(por_banco[b]["credito"]),
                                         "importe": _plata(importe), "disponible": _plata(resto), "queda": _plata(resto - importe),
                                         "hecha": estado["compensaciones"].get(b)})
        resto -= importe
    salida["listo"] = bool(papel) and not salida["problemas"]
    return salida


def elegir_banco(periodo: str, fila: int, banco: str | None) -> dict:
    with _candado:
        estado = _estado(periodo)
        _sin_compensaciones(estado)
        actual = resumen(periodo)
        if fila not in {m["fila"] for m in actual["movimientos"]} or (banco and banco not in actual["columnas"]):
            raise ErrorDeUso("Ese movimiento o ese banco no existe.")
        estado["bancos"].pop(str(fila), None)
        if banco:
            estado["bancos"][str(fila)] = banco
        _grabar(periodo, estado)
    return resumen(periodo)


def papel_actualizado(periodo: str) -> tuple[str, bytes]:
    """Una copia de los papeles de trabajo con las dos filas del mes completas. Lo demás no se toca."""
    libro, _ = _papel_completo(periodo)
    salida = BytesIO()
    libro.save(salida)
    return f"Papeles de trabajo DB-CR {periodo}.xlsx", salida.getvalue()


def _papel_completo(periodo: str):
    """El libro completo y las celdas que se llenaron."""
    r = resumen(periodo)
    if not r["listo"]:
        raise ErrorDeUso("Todavía no se puede armar el Excel: " + (" ".join(r["problemas"]) or "falta cargar los dos archivos."))
    libro = _abrir(_contenido(periodo, _estado(periodo), "papel"), "los papeles de trabajo")
    papel = _leer_papel(libro, periodo)
    hoja, llenas = libro[papel.hoja], []
    for b in r["bancos"]:
        for fila, importe in zip(papel.filas, (b["debito"], b["credito"])):
            celda = hoja.cell(fila, papel.bancos[b["banco"]])
            if importe and celda.value in VACIO:
                celda.value = importe
                llenas.append(celda)
                if celda.number_format == "General":
                    celda.number_format = "#,##0.00"
    return libro, llenas


def _resolver_sumas(libro, valores) -> None:
    """Solo para mostrar: las fórmulas =SUM(rango) con su resultado (las celdas nuevas no lo traen
    calculado). Las demás, con el último valor que guardó Excel (``valores``)."""
    for hoja in libro:
        guardado = valores[hoja.title]

        def valor(celda, abiertas=frozenset()):
            v = celda.value
            if not isinstance(v, str) or not v.startswith("="):
                return v
            m = re.fullmatch(r"=SUM\((\$?[A-Z]+\$?\d+:\$?[A-Z]+\$?\d+)\)", v.upper())
            if not m or celda.coordinate in abiertas:
                return guardado[celda.coordinate].value
            partes = [valor(c, abiertas | {celda.coordinate}) for f in hoja[m[1].replace("$", "")] for c in f]
            return float(sum((Decimal(str(x)) for x in partes if isinstance(x, (int, float)) and not isinstance(x, bool)), CERO))

        listos = [(c, valor(c)) for f in hoja.iter_rows() for c in f if isinstance(c.value, str) and c.value.startswith("=")]
        for celda, v in listos:
            celda.value = v


def vista(periodo: str, cual: str) -> dict:
    """La vista previa: mayor (en verde lo que se usó), papel (como se cargó) o actualizado (en verde
    lo que se completó). Son copias: los originales no se tocan."""
    from openpyxl.styles import PatternFill

    from .excel import vista_excel

    estado = _estado(periodo)
    que = "mayor" if cual == "mayor" else "papel"
    crudo = _contenido(periodo, estado, que)
    if crudo is None:
        raise NoExiste("Ese archivo todavía no está cargado.")
    verde, naranja = (PatternFill("solid", fgColor=c) for c in ("E2EFDA", "F8CBAD"))
    formulas: dict[str, str] = {}
    if cual == "mayor":
        r = resumen(periodo)
        libro = _abrir(crudo, "el Libro Mayor", data_only=True)
        hoja = libro.active
        titulos = next((f[0].row, c) for f in hoja.iter_rows() if (c := _columnas([x.value for x in f])))
        for n in range(titulos[0] + 1, hoja.max_row + 1):
            for c in {titulos[1].get(x) for x in ("cargo", "abono", "saldo")} - {None}:
                hoja.cell(n, c + 1).number_format = "#,##0.00"
        for m in r["movimientos"]:
            if m["debe"] and m["banco"]:
                hoja.cell(m["fila"], titulos[1]["cargo"] + 1).fill = verde
            if m["haber"]:
                hoja.cell(m["fila"], titulos[1]["abono"] + 1).fill = naranja
        fila = titulos[0]
    else:
        libro, llenas = _papel_completo(periodo) if cual == "actualizado" else (_abrir(crudo, "los papeles de trabajo"), [])
        for celda in llenas:
            celda.fill = verde
        hoja = libro.worksheets[0]
        formulas = {c.coordinate: c.value for f in hoja.iter_rows() for c in f if isinstance(c.value, str) and c.value.startswith("=")}
        _resolver_sumas(libro, _abrir(crudo, "los papeles de trabajo", data_only=True))
        fila = 1
    salida = BytesIO()
    libro.save(salida)
    hojas = vista_excel(salida.getvalue(), [fila])
    anchos = [hoja.column_dimensions[x].width if x in hoja.column_dimensions else None for x in hojas[0]["letras"]]
    hojas[0] |= {"formulas": formulas, "anchos": [round(a * 7 + 5) if a else None for a in anchos],
                 "uniones": [[u.min_row, u.min_col, u.max_row - u.min_row + 1, u.max_col - u.min_col + 1] for u in hoja.merged_cells.ranges]}
    return {"nombre": estado["archivos"][que]["nombre"], "hojas": hojas}


def confirmar_asiento(periodo: str, respuesta: str) -> dict:
    """Lo que contestó la persona: ¿quedaron en cero las dos cuentas en Xubio?"""
    with _candado:
        estado = _estado(periodo)
        _sin_compensaciones(estado)
        if not resumen(periodo)["listo"]:
            raise ErrorDeUso("Primero resolvé lo que falta en los papeles de trabajo.")
        estado["asiento"] = {"respuesta": respuesta, "cuando": datetime.now().isoformat(timespec="seconds")}
        _grabar(periodo, estado)
    return resumen(periodo)


def controlar_asiento(periodo: str, contenido: bytes) -> dict:
    """Con el Libro Mayor recién bajado: ¿las dos cuentas quedaron en cero? No cambia el Libro Mayor
    cargado. Solo contesta «sí» si está todo claro; con una duda, contesta la persona."""
    mayor = leer_mayor(contenido, periodo)
    with _candado:
        usados = {c["cuenta"]: c["debe"] for c in resumen(periodo)["cuentas"]}
        cuentas, dudas = [], []
        for c, nombre in CUENTAS.items():
            suyos = [m for m in mayor.movimientos if m.cuenta == c]
            debe, haber = (sum((getattr(m, que) for m in suyos), CERO) for que in ("debe", "haber"))
            saldo = mayor.saldos.get(c)
            cuentas.append({"nombre": nombre, "debe": _plata(debe), "haber": _plata(haber), "saldo": None if saldo is None else _plata(saldo)})
            if not suyos:
                dudas.append(f"«{nombre}» no tiene movimientos en el mes.")
            elif saldo is None:
                dudas.append(f"No se pudo leer el saldo de «{nombre}».")
            elif debe == haber and saldo:
                dudas.append(f"En «{nombre}» el mes da cero, pero arrastra {_pesos(saldo)} de meses anteriores.")
            elif debe != haber and not saldo:
                dudas.append(f"«{nombre}» termina en cero, pero el Debe y el Haber del mes no son iguales.")
            if suyos and _plata(debe) != usados.get(c):
                dudas.append(f"El Debe de «{nombre}» en Xubio es {_pesos(debe)} y el que usó la app es {_pesos(Decimal(str(usados.get(c, 0))))}: en Archivos, sacá el Libro Mayor con la X y volvé a traerlo.")
        if any(m.haber and "reclasif" not in _normalizar(m.detalle) for m in mayor.movimientos):
            dudas.append("En el Haber hay algo que no es el asiento de reclasificación.")
        en_cero = False if any(c["saldo"] for c in cuentas) else None if dudas else True
        estado = _estado(periodo)
        cuando = datetime.now().isoformat(timespec="seconds")
        estado["control"] = {"en_cero": en_cero, "cuentas": cuentas, "dudas": dudas, "cuando": cuando}
        respuesta = {True: "si", False: "no"}.get(en_cero)
        if respuesta and not estado["compensaciones"] and (estado["asiento"] or {}).get("respuesta") != respuesta:
            estado["asiento"] = {"respuesta": respuesta, "cuando": cuando, "por": "bot"}
        _grabar(periodo, estado)
    return estado["control"]


def registrar_compensacion(periodo: str, banco: str, anticipo: str, numero: str) -> dict:
    """Deja anotado que la persona ya la confirmó en ARCA. No hace nada en ARCA."""
    with _candado:
        r = resumen(periodo)
        fila = next((c for c in r["compensaciones"] if c["banco"] == banco), None)
        if not fila:
            raise ErrorDeUso("Ese banco no tiene nada para compensar.")
        if fila["hecha"]:
            raise ErrorDeUso(f"La compensación de {banco} ya está registrada: no la hagas dos veces.")
        if not r["listo"] or (r["asiento"]["revision"] or {}).get("respuesta") != "si":
            raise ErrorDeUso("Antes de compensar confirmá que las dos cuentas quedaron en cero en Xubio.")
        estado = _estado(periodo)
        estado["compensaciones"][banco] = {"importe": fila["importe"], "anticipo": anticipo.strip(), "numero": numero.strip(),
                                           "cuando": datetime.now().isoformat(timespec="seconds"), "comprobante": None}
        _grabar(periodo, estado)
    return resumen(periodo)


def sacar_compensacion(periodo: str, banco: str) -> dict:
    """Saca solo el registro de acá (si se anotó por error). En ARCA no cambia nada."""
    with _candado:
        estado = _estado(periodo)
        estado["compensaciones"].pop(banco, None)
        _grabar(periodo, estado)
    return resumen(periodo)


def guardar_comprobante(periodo: str, banco: str, nombre: str, contenido: bytes) -> dict:
    if len(contenido) > MAXIMO or not contenido.startswith(b"%PDF"):
        raise ErrorDeUso("El comprobante tiene que ser el PDF que baja ARCA.")
    with _candado:
        estado = _estado(periodo)
        if banco not in estado["compensaciones"]:
            raise ErrorDeUso("Primero registrá la compensación de ese banco.")
        estado["compensaciones"][banco]["comprobante"] = _guardar_archivo(periodo, "comprobante", nombre, contenido)
        _grabar(periodo, estado)
    return resumen(periodo)


def archivo(periodo: str, cual: str) -> tuple[str, bytes]:
    """mayor | papel (los originales) | actualizado | comprobante:<banco>"""
    if cual == "actualizado":
        return papel_actualizado(periodo)
    estado = _estado(periodo)
    if cual.startswith("comprobante:"):
        datos = (estado["compensaciones"].get(cual.split(":", 1)[1]) or {}).get("comprobante")
    else:
        datos = estado["archivos"].get(cual)
    if not datos:
        raise NoExiste("Ese archivo no existe.")
    return datos["nombre"], (_carpeta(periodo) / datos["guardado"]).read_bytes()
