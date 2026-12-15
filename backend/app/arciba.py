"""Diseño de registro de e-ARCIBA (AGIP): lectura, escritura y validación.

Fuente: diseños «vigentes desde Enero-2022» publicados por AGIP (RP.PDF y NC.PDF).
Acá no hay base de datos ni web: solo las reglas del archivo.

Un registro es un dict {campo: texto} con el texto EXACTO de cada posición, para
que leer y volver a escribir una línea devuelva la misma línea.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from functools import lru_cache

Registro = dict[str, str]

# (campo, largo), en orden. Las posiciones salen de sumar los largos.
CAMPOS_RP: list[tuple[str, int]] = [
    ("tipo_operacion", 1),
    ("norma", 3),
    ("fecha", 10),
    ("tipo_comprobante", 2),
    ("letra", 1),
    ("nro_comprobante", 16),
    ("fecha_comprobante", 10),
    ("monto_comprobante", 16),
    ("certificado", 16),
    ("tipo_documento", 1),
    ("documento", 11),
    ("situacion_ib", 1),
    ("inscripcion_ib", 11),
    ("situacion_iva", 1),
    ("razon_social", 30),
    ("otros_conceptos", 16),
    ("iva", 16),
    ("monto_sujeto", 16),
    ("alicuota", 5),
    ("practicada", 16),
    ("total", 16),
    ("aceptacion", 1),
    ("fecha_aceptacion", 10),
]
CAMPOS_NC: list[tuple[str, int]] = [
    ("tipo_operacion", 1),
    ("nro_nc", 12),
    ("fecha_nc", 10),
    ("monto_nc", 16),
    ("certificado", 16),
    ("tipo_comprobante", 2),
    ("letra", 1),
    ("nro_comprobante", 16),
    ("documento", 11),
    ("norma", 3),
    ("fecha", 10),
    ("a_deducir", 16),
    ("alicuota", 5),
]
DISENOS = {"RP": CAMPOS_RP, "NC": CAMPOS_NC}
LARGOS = {tipo: sum(largo for _, largo in campos) for tipo, campos in DISENOS.items()}
# Sin los dos campos de aceptación, que en percepciones van en blanco: muchos
# programas recortan los espacios del final de la línea.
LARGO_MINIMO = {"RP": 215, "NC": LARGOS["NC"]}

LOCAL, CONVENIO, NO_INSCRIPTO, REG_SIMPLIFICADO = "1", "2", "4", "5"
SITUACIONES = {LOCAL: "Local", CONVENIO: "Convenio Multilateral", NO_INSCRIPTO: "No inscripto", REG_SIMPLIFICADO: "Reg. Simplificado"}
FIN_REG_SIMPLIFICADO = date(2019, 12, 31)
NORMAS_SIN_ALICUOTA = {"028", "029"}
COMPROBANTES = {
    "1": {f"{n:02d}" for n in range(1, 14)},
    "2": {"01", "09", "10", "13"},
}
CENTAVO = Decimal("0.01")


# --- Lectura y escritura --------------------------------------------------------------


class ArchivoInvalido(Exception):
    """El archivo no respeta el diseño de registro; ``detalles`` explica las líneas."""

    def __init__(self, mensaje: str, detalles: list[str] | None = None):
        super().__init__(mensaje)
        self.detalles = detalles or []


def decodificar(contenido: bytes) -> str:
    try:
        return contenido.decode("utf-8-sig")
    except UnicodeDecodeError:
        return contenido.decode("cp1252", errors="replace")


def leer_lineas(contenido: bytes, tipo: str) -> list[tuple[int, str]]:
    """Líneas (número, texto) ya con el largo justo. Si alguna no sirve, rechaza todo."""
    largo, minimo = LARGOS[tipo], LARGO_MINIMO[tipo]
    lineas: list[tuple[int, str]] = []
    malas: list[str] = []
    # split("\n") y no splitlines(): este último corta también en caracteres raros.
    for numero, texto in enumerate(decodificar(contenido).split("\n"), start=1):
        texto = texto.rstrip("\r")
        if not texto.strip():
            continue
        if len(texto) > largo and not texto[largo:].strip():
            texto = texto[:largo]
        if minimo <= len(texto) < largo:
            texto = texto.ljust(largo)
        if len(texto) != largo:
            malas.append(f"Línea {numero}: tiene {len(texto)} caracteres y van {largo}.")
            continue
        lineas.append((numero, texto))
    if malas:
        raise ArchivoInvalido(
            f"El archivo no tiene el formato de AGIP: {len(malas)} {'línea' if len(malas) == 1 else 'líneas'} con otro largo.",
            malas[:20],
        )
    if not lineas:
        raise ArchivoInvalido("El archivo está vacío.")
    return lineas


def separar(linea: str, tipo: str) -> Registro:
    registro, desde = {}, 0
    for campo, largo in DISENOS[tipo]:
        registro[campo] = linea[desde : desde + largo]
        desde += largo
    return registro


def unir(registro: Registro, tipo: str) -> str:
    for campo, largo in DISENOS[tipo]:
        if len(registro[campo]) != largo:
            raise ValueError(f"{campo}: van {largo} caracteres y hay {len(registro[campo])}")
    return "".join(registro[campo] for campo, _ in DISENOS[tipo])


def armar_archivo(registros: list[Registro], tipo: str) -> bytes:
    """TXT final: ordenado por fecha (lo exige AGIP), UTF-8 sin BOM."""
    campo_fecha = "fecha" if tipo == "RP" else "fecha_nc"
    ordenados = sorted(registros, key=lambda r: a_fecha(r[campo_fecha]) or date.max)
    return "".join(unir(r, tipo) + "\r\n" for r in ordenados).encode("utf-8")


# --- Conversión de valores --------------------------------------------------------------


# Fechas, importes y CUIT se repiten mucho dentro de un archivo: conviene recordarlos.
@lru_cache(maxsize=10_000)
def a_fecha(texto: str) -> date | None:
    if not re.fullmatch(r"[0-9]{2}/[0-9]{2}/[0-9]{4}", texto):
        return None
    try:
        return date(int(texto[6:]), int(texto[3:5]), int(texto[:2]))
    except ValueError:
        return None


@lru_cache(maxsize=100_000)
def a_importe(texto: str) -> Decimal | None:
    """«0000000001234,56» -> Decimal. None si no respeta el formato."""
    if not re.fullmatch(r"[0-9]+,[0-9]{2}", texto):
        return None
    return Decimal(texto.replace(",", "."))


def formato_importe(valor: Decimal) -> str:
    """Decimal -> «0000000001234,56» (16 lugares, como todos los importes del diseño)."""
    return f"{valor:.2f}".replace(".", ",").zfill(16)


def es_numero(texto: str) -> bool:
    return re.fullmatch(r"[0-9]+", texto) is not None


@lru_cache(maxsize=100_000)
def cuit_valido(cuit: str) -> bool:
    if not re.fullmatch(r"[0-9]{11}", cuit) or int(cuit) == 0:
        return False
    suma = sum(int(d) * p for d, p in zip(cuit, (5, 4, 3, 2, 7, 6, 5, 4, 3, 2)))
    verificador = (11 - suma % 11) % 11
    return verificador != 10 and verificador == int(cuit[10])


# --- Identificación del contribuyente ------------------------------------------------------


PREFIJO_CONVENIO = "900"
# Números que aparecen en lugar de una inscripción real: no identifican a nadie.
INSCRIPCIONES_GENERICAS = {"9001000000009"}


def solo_digitos(texto: str | None) -> str:
    return re.sub(r"[\s\-./]", "", texto or "")


def es_numero_convenio(inscripcion: str | None) -> bool:
    """Un número de inscripción que empieza con 900 es siempre de Convenio Multilateral."""
    digitos = solo_digitos(inscripcion).lstrip("0")
    return digitos.isdigit() and digitos.startswith(PREFIJO_CONVENIO)


def es_generica(inscripcion: str | None) -> bool:
    return solo_digitos(inscripcion) in INSCRIPCIONES_GENERICAS


def situacion_real(situacion: str | None, inscripcion: str | None, documento: str | None = None) -> str | None:
    """La situación, corregida a Convenio (2) si el número lo delata (regla del estudio):

    - Local (1) con un número que empieza con 900: es de Convenio.
    - Local (1) que en lugar del número de inscripción tiene su propio CUIT: es Convenio o RS,
      y los dos se informan como 2.
    """
    if situacion == LOCAL and es_numero_convenio(inscripcion):
        return CONVENIO
    if situacion == LOCAL and documento and solo_digitos(inscripcion) == documento and cuit_valido(documento):
        return CONVENIO
    return situacion


def inscripcion_para(situacion: str | None, documento: str, inscripcion: str | None) -> str | None:
    """Los 11 caracteres de «Nro Inscripción IB», o None si falta el dato.

    - Convenio Multilateral y Régimen Simplificado: el CUIT.
    - No inscripto: once ceros.
    - Local: el «Nro. inscrip. IB» que muestra AGIP, completado con ceros a la izquierda
      hasta los 11 caracteres (101567004 -> 00101567004). El algoritmo de los
      verificadores no está publicado en el diseño: solo se controla la forma.
      Si en AGIP figura como CM o RS se informa como Convenio (2) con el CUIT.
    """
    if situacion in (CONVENIO, REG_SIMPLIFICADO):
        return documento if cuit_valido(documento) else None
    if situacion == NO_INSCRIPTO:
        return "0" * 11
    if situacion == LOCAL:
        digitos = solo_digitos(inscripcion)
        if digitos == documento:
            return None  # con su CUIT no es local: es Convenio o RS (situacion_real)
        if re.fullmatch(r"[0-9]{1,11}", digitos) and int(digitos):
            return digitos.zfill(11)
    return None


# --- Validación --------------------------------------------------------------------------


@dataclass(frozen=True)
class Problema:
    nivel: str  # "error" impide generar; "aviso" es para revisar
    campo: str
    mensaje: str


class _Control:
    def __init__(self, registro: Registro):
        self.r = registro
        self.problemas: list[Problema] = []

    def error(self, campo: str, mensaje: str) -> None:
        self.problemas.append(Problema("error", campo, mensaje))

    def aviso(self, campo: str, mensaje: str) -> None:
        self.problemas.append(Problema("aviso", campo, mensaje))

    def fecha(self, campo: str) -> date | None:
        valor = a_fecha(self.r[campo])
        if valor is None:
            self.error(campo, f"Fecha inválida: «{self.r[campo]}» (va dd/mm/aaaa).")
        return valor

    def importe(self, campo: str) -> Decimal | None:
        valor = a_importe(self.r[campo])
        if valor is None:
            self.error(campo, f"Importe inválido: «{self.r[campo]}» (va con ceros a la izquierda y coma decimal).")
        return valor

    def positivo(self, campo: str) -> None:
        if not es_numero(self.r[campo]) or int(self.r[campo]) == 0:
            self.error(campo, f"Tiene que ser un número mayor a cero: «{self.r[campo]}».")

    def comunes(self) -> None:
        r = self.r
        if r["tipo_operacion"] not in COMPROBANTES:
            self.error("tipo_operacion", "Tiene que ser 1 (retención) o 2 (percepción).")
        elif r["tipo_comprobante"] not in COMPROBANTES[r["tipo_operacion"]]:
            self.error("tipo_comprobante", f"Código «{r['tipo_comprobante']}» no admitido para esta operación.")
        self.positivo("norma")
        self.positivo("nro_comprobante")
        if r["tipo_comprobante"] in ("01", "06", "07"):
            letras = "ABCM"
        elif r["tipo_comprobante"] == "10":
            letras = "ABC"
        else:
            letras = " "
        if r["letra"] not in letras:
            esperado = "en blanco" if letras == " " else ", ".join(letras)
            self.error("letra", f"Letra «{r['letra']}»: para este comprobante va {esperado}.")

    def calculo(self, campo: str, base: Decimal | None, alicuota: Decimal | None, valor: Decimal | None) -> None:
        sin_alicuota = self.r["norma"] in NORMAS_SIN_ALICUOTA
        if alicuota == 0 and not sin_alicuota:
            self.error("alicuota", "La alícuota tiene que ser mayor a cero.")
        if valor == 0 and not sin_alicuota:
            self.error(campo, "El importe tiene que ser mayor a cero.")
        if base is None or alicuota is None or valor is None:
            return
        esperado = (base * alicuota / 100).quantize(CENTAVO, ROUND_HALF_UP)
        diferencia = abs(esperado - valor)
        if diferencia:
            mensaje = f"Da {esperado} ({base} × {alicuota} %) y el archivo dice {valor}."
            (self.aviso if diferencia <= CENTAVO else self.error)(campo, mensaje)


def validar_rp(r: Registro) -> list[Problema]:
    c = _Control(r)
    c.comunes()
    fecha = c.fecha("fecha")
    c.fecha("fecha_comprobante")

    percepcion = r["tipo_operacion"] == "2"
    if percepcion and r["certificado"].strip():
        c.error("certificado", "En percepciones el certificado va en blanco.")

    # Contribuyente
    if r["tipo_documento"] not in ("1", "2", "3"):
        c.error("tipo_documento", "Tiene que ser 1 (CDI), 2 (CUIL) o 3 (CUIT).")
    if not cuit_valido(r["documento"]):
        c.error("documento", f"El dígito verificador de «{r['documento']}» no da.")
    elif int(r["documento"]) >= 30_000_000_000 and r["tipo_documento"] != "3":
        c.error("tipo_documento", "Con este número de documento va 3 (CUIT).")
    situacion = r["situacion_ib"]
    if situacion not in (LOCAL, CONVENIO, NO_INSCRIPTO, REG_SIMPLIFICADO):
        c.error("situacion_ib", "Tiene que ser 1, 2, 4 o 5.")
    else:
        if r["tipo_documento"] in ("1", "2") and situacion != NO_INSCRIPTO:
            c.error("situacion_ib", "Con CDI o CUIL la situación IB tiene que ser 4 (no inscripto).")
        if situacion == REG_SIMPLIFICADO and fecha and fecha > FIN_REG_SIMPLIFICADO:
            c.error("situacion_ib", "El código 5 (Régimen Simplificado) se usó hasta el 31/12/2019.")
        esperada = inscripcion_para(situacion, r["documento"], r["inscripcion_ib"])
        if esperada != r["inscripcion_ib"]:
            c.error("inscripcion_ib", f"N.º de inscripción «{r['inscripcion_ib']}» no corresponde a la situación {situacion}.")
    if r["situacion_iva"] not in ("1", "3", "4"):
        c.error("situacion_iva", "Tiene que ser 1 (RI), 3 (exento) o 4 (monotributo).")
    elif percepcion and r["letra"] != " ":
        # Letras para un agente Responsable Inscripto.
        admitidas = {"1": "AMB", "3": "B", "4": "AM"}[r["situacion_iva"]]
        if r["letra"] not in admitidas:
            c.aviso("letra", f"Letra {r['letra']} poco habitual para la situación de IVA {r['situacion_iva']}.")
    if not r["razon_social"].strip():
        c.error("razon_social", "Falta la razón social.")

    # Importes
    monto = c.importe("monto_comprobante")
    otros = c.importe("otros_conceptos")
    iva = c.importe("iva")
    sujeto = c.importe("monto_sujeto")
    alicuota = c.importe("alicuota")
    practicada = c.importe("practicada")
    total = c.importe("total")
    if iva and not (r["situacion_iva"] == "1" and r["letra"] in "AM"):
        c.error("iva", "El IVA solo se informa con receptor Responsable Inscripto y letra A o M.")
    if None not in (monto, otros, iva, sujeto) and sujeto != monto - iva - otros:
        c.error("monto_sujeto", f"Tiene que ser comprobante − IVA − otros = {monto - iva - otros}, y dice {sujeto}.")
    c.calculo("practicada", sujeto, alicuota, practicada)
    if None not in (practicada, total) and practicada != total:
        c.error("total", "Tiene que ser igual a la retención/percepción practicada.")

    # Aceptación (solo retenciones MiPyME)
    if r["tipo_operacion"] == "1" and r["tipo_comprobante"] in ("10", "11", "12", "13"):
        if r["aceptacion"] not in ("E", "T"):
            c.error("aceptacion", "En retenciones MiPyME va E (expresa) o T (tácita).")
        if r["aceptacion"] == "E":
            c.fecha("fecha_aceptacion")
        elif r["fecha_aceptacion"].strip():
            c.error("fecha_aceptacion", "Solo se completa con aceptación expresa.")
    elif (r["aceptacion"] + r["fecha_aceptacion"]).strip():
        c.error("aceptacion", "Para esta operación la aceptación va en blanco.")
    return c.problemas


def validar_nc(r: Registro) -> list[Problema]:
    c = _Control(r)
    c.comunes()
    c.positivo("nro_nc")
    fecha_nc = c.fecha("fecha_nc")
    fecha = c.fecha("fecha")
    if fecha and fecha_nc and fecha_nc < fecha:
        c.aviso("fecha_nc", "La nota de crédito es anterior a la retención/percepción.")
    if not cuit_valido(r["documento"]):
        c.error("documento", f"El dígito verificador de «{r['documento']}» no da.")
    c.calculo("a_deducir", c.importe("monto_nc"), c.importe("alicuota"), c.importe("a_deducir"))
    return c.problemas


VALIDADORES = {"RP": validar_rp, "NC": validar_nc}


# --- Cruce de notas de crédito ---------------------------------------------------------------


def clave_comprobante(r: Registro) -> str:
    """Identifica el comprobante original, sin mirar norma ni fecha."""
    return "|".join(r[c] for c in ("tipo_operacion", "tipo_comprobante", "letra", "nro_comprobante", "documento"))


def clave_exacta(r: Registro) -> str:
    """Todo lo que la nota de crédito informa sobre la operación original."""
    return f"{clave_comprobante(r)}|{r['norma']}|{r['fecha']}"
