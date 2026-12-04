"""Registros inventados para las pruebas (CUIT ficticios con verificador correcto)."""

from app import arciba


def cuit(base: str) -> str:
    """Completa el dígito verificador de una base de 10 dígitos."""
    return next(base + str(d) for d in range(10) if arciba.cuit_valido(base + str(d)))


CUIT_CM = cuit("3000000001")
CUIT_LOCAL = cuit("3000000002")
CUIT_OTRO = cuit("3000000005")


def imp(valor: str, largo: int = 16) -> str:
    return valor.replace(".", ",").zfill(largo)


def rp(**cambios: str) -> dict[str, str]:
    r = {
        "tipo_operacion": "2", "norma": "014", "fecha": "05/10/2026",
        "tipo_comprobante": "01", "letra": "A", "nro_comprobante": "100001234".zfill(16),
        "fecha_comprobante": "05/10/2026", "monto_comprobante": imp("1210.00"),
        "certificado": " " * 16, "tipo_documento": "3", "documento": CUIT_CM,
        "situacion_ib": "2", "inscripcion_ib": CUIT_CM, "situacion_iva": "1",
        "razon_social": "CORRALÓN ÑANDÚ SA".ljust(30), "otros_conceptos": imp("0.00"),
        "iva": imp("210.00"), "monto_sujeto": imp("1000.00"), "alicuota": "02,50",
        "practicada": imp("25.00"), "total": imp("25.00"),
        "aceptacion": " ", "fecha_aceptacion": " " * 10,
    }
    return r | cambios


def nc(**cambios: str) -> dict[str, str]:
    r = {
        "tipo_operacion": "2", "nro_nc": "77".zfill(12), "fecha_nc": "20/10/2026",
        "monto_nc": imp("400.00"), "certificado": " " * 16, "tipo_comprobante": "01",
        "letra": "A", "nro_comprobante": "100001234".zfill(16), "documento": CUIT_CM,
        "norma": "014", "fecha": "05/10/2026", "a_deducir": imp("10.00"), "alicuota": "02,50",
    }
    return r | cambios


def txt(tipo: str, *registros: dict[str, str]) -> bytes:
    return "".join(arciba.unir(r, tipo) + "\r\n" for r in registros).encode("utf-8")
