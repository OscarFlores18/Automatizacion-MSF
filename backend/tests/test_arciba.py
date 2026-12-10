import pytest
from fabrica import CUIT_CM, CUIT_LOCAL, imp, nc, rp, txt

from app import arciba


def campos(problemas, nivel="error"):
    return {p.campo for p in problemas if p.nivel == nivel}


def test_posiciones_del_diseno_de_agip():
    assert arciba.LARGOS == {"RP": 226, "NC": 119}
    linea = arciba.unir(rp(), "RP")
    # Posiciones publicadas (desde 1): documento 77-87, situación 88, inscripción 89-99, alícuota 179-183
    assert linea[76:87] == CUIT_CM and linea[87] == "2" and linea[88:99] == CUIT_CM
    assert linea[178:183] == "02,50"
    linea = arciba.unir(nc(), "NC")
    assert linea[74:85] == CUIT_CM and linea[88:98] == "05/10/2026" and linea[114:119] == "02,50"


def test_leer_y_escribir_devuelve_lo_mismo():
    contenido = txt("RP", rp(), rp(fecha="06/10/2026"))
    registros = [arciba.separar(t, "RP") for _, t in arciba.leer_lineas(contenido, "RP")]
    assert arciba.armar_archivo(registros, "RP") == contenido


def test_registros_correctos_no_dan_problemas():
    assert arciba.validar_rp(rp()) == []
    assert arciba.validar_nc(nc()) == []


def test_completa_espacios_recortados_al_final_y_lee_ansi():
    linea = arciba.unir(rp(), "RP").rstrip()
    assert len(linea) == 215
    [(_, texto)] = arciba.leer_lineas(linea.encode("cp1252"), "RP")
    assert texto == arciba.unir(rp(), "RP")


def test_rechaza_un_archivo_con_otro_formato():
    with pytest.raises(arciba.ArchivoInvalido) as e:
        arciba.leer_lineas(b"Libro mayor;cuenta;debe;haber\n", "RP")
    assert "Línea 1" in e.value.detalles[0]


def test_ordena_por_fecha_y_no_por_texto():
    salida = arciba.armar_archivo([rp(fecha="01/11/2026"), rp(fecha="30/10/2026")], "RP").decode()
    assert [linea[4:14] for linea in salida.splitlines()] == ["30/10/2026", "01/11/2026"]


@pytest.mark.parametrize(
    "situacion, dato, esperado",
    [
        ("2", "901-123456-7", CUIT_CM),
        ("4", "12345", "0" * 11),
        ("1", "12345678-90", "01234567890"),
        ("1", "01234567890", "01234567890"),
        ("1", "", None),
        ("1", "0" * 11, None),
        ("1", "101567004", "00101567004"),  # Nro. inscrip. IB de AGIP: ceros hasta 11
        ("1", CUIT_CM, None),  # con su CUIT no es local: es Convenio (situacion_real)
        (None, "1234567890", None),
    ],
)
def test_inscripcion_segun_situacion(situacion, dato, esperado):
    assert arciba.inscripcion_para(situacion, CUIT_CM, dato) == esperado


@pytest.mark.parametrize(
    "situacion, dato, esperada",
    [
        ("1", "9001234567", "2"),
        ("1", "09001234567", "2"),
        ("1", "900-123456-7", "2"),
        ("1", "1234567890", "1"),
        ("1", "0" * 11, "1"),
        ("4", "9001234567", "4"),
        ("1", CUIT_CM, "2"),  # local con su propio CUIT en lugar del código: es 2
        ("2", CUIT_CM, "2"),
    ],
)
def test_numero_que_empieza_con_900_es_convenio(situacion, dato, esperada):
    assert arciba.situacion_real(situacion, dato, CUIT_CM) == esperada


@pytest.mark.parametrize(
    "cambios, campo",
    [
        ({"documento": "30000000000"}, "documento"),
        ({"inscripcion_ib": "90112345678"}, "inscripcion_ib"),
        ({"situacion_ib": "4"}, "inscripcion_ib"),
        ({"situacion_ib": "5"}, "situacion_ib"),
        ({"tipo_documento": "2"}, "tipo_documento"),
        ({"fecha": "31/02/2026"}, "fecha"),
        ({"tipo_comprobante": "03"}, "tipo_comprobante"),
        ({"letra": " "}, "letra"),
        ({"certificado": "X".ljust(16)}, "certificado"),
        ({"monto_sujeto": imp("999.00")}, "monto_sujeto"),
        ({"practicada": imp("30.00"), "total": imp("30.00")}, "practicada"),
        ({"total": imp("24.00")}, "total"),
        ({"alicuota": "02.50"}, "alicuota"),
        ({"situacion_iva": "4"}, "iva"),
        ({"aceptacion": "E"}, "aceptacion"),
    ],
)
def test_detecta_errores(cambios, campo):
    assert campo in campos(arciba.validar_rp(rp(**cambios)))


def test_un_centavo_de_redondeo_es_aviso():
    problemas = arciba.validar_rp(rp(practicada=imp("25.01"), total=imp("25.01")))
    assert campos(problemas) == set() and campos(problemas, "aviso") == {"practicada"}


def test_local_con_cero_adelante_es_valido():
    r = rp(documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib="01234567890")
    assert arciba.validar_rp(r) == []
