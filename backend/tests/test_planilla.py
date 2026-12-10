from datetime import datetime
from io import BytesIO

import pytest
from openpyxl import Workbook, load_workbook

from app import arciba, planilla
from fabrica import CUIT_CM, CUIT_LOCAL, rp, txt

TITULOS = ["Norma", "Fecha", "Tipo comprobante", "Letra", "Nro comprobante", "Fecha comprobante",
           "Monto comprobante", "Tipo documento", "Documento", "Situacion ib", "Inscripcion ib", "Situacion iva",
           "Razon social", "Otros conceptos", "Iva", "Monto sujeto", "Alicuota", "Practicada", "Total"]


def fila(**cambios):
    """Una fila como la escribe Excel: fechas, números y CUIT con guiones."""
    f = {"Norma": 14, "Fecha": datetime(2026, 10, 5), "Tipo comprobante": 1, "Letra": "A",
         "Nro comprobante": "0001-00001234", "Fecha comprobante": "05/10/2026", "Monto comprobante": 1210,
         "Tipo documento": 3, "Documento": f"{CUIT_CM[:2]}-{CUIT_CM[2:10]}-{CUIT_CM[10]}",
         "Situacion ib": 2, "Inscripcion ib": CUIT_CM, "Situacion iva": "1 - Responsable inscripto",
         "Razon social": "CORRALÓN ÑANDÚ SA", "Otros conceptos": 0, "Iva": 210.0, "Monto sujeto": "1.000,00",
         "Alicuota": 2.5, "Practicada": 25, "Total": 25}
    return f | cambios


def excel(titulos, *filas, antes=()) -> bytes:
    libro = Workbook()
    hoja = libro.active
    for f in antes:
        hoja.append(f)
    hoja.append(titulos)
    for f in filas:
        hoja.append([f.get(t) for t in titulos])
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()


def test_convierte_cada_fila_al_diseno_de_agip():
    [(numero, linea)] = planilla.leer(excel(TITULOS, fila()), planilla.PERCEPCION)
    assert numero == 2
    assert linea == arciba.unir(rp(nro_comprobante="100001234".zfill(16)), "RP")


def test_retenciones_y_titulos_con_otros_nombres():
    titulos = ["N.º de comprobante", "CUIT", "Razón social", "Fecha retención", "Norma", "Tipo de comprobante",
               "Monto del comprobante", "Condición IVA", "Alícuota", "Importe retenido", "Certificado"]
    f = fila(**{"N.º de comprobante": 1234, "CUIT": int(CUIT_LOCAL), "Razón social": "OTRO SA",
                "Fecha retención": "2026-10-07", "Tipo de comprobante": "01", "Monto del comprobante": 1000,
                "Condición IVA": 1, "Alícuota": "3", "Importe retenido": 30, "Certificado": "C-1"})
    [(_, linea)] = planilla.leer(excel(titulos, f, antes=[["Retenciones octubre"], []]), planilla.RETENCION)
    r = arciba.separar(linea, "RP")
    assert r["tipo_operacion"] == "1"
    assert r["documento"] == CUIT_LOCAL and r["fecha"] == "07/10/2026" and r["fecha_comprobante"] == "07/10/2026"
    assert r["certificado"] == "C-1".ljust(16) and r["letra"] == " "
    # Lo que no vino se completa: sin IVA ni otros conceptos, el sujeto es el comprobante.
    assert r["monto_sujeto"] == "1000,00".zfill(16) and r["total"] == r["practicada"] == "30,00".zfill(16)
    assert r["alicuota"] == "03,00" and r["situacion_ib"] == " "


def test_una_fila_mala_rechaza_el_excel_y_dice_cual():
    malas = excel(TITULOS, fila(), fila(Fecha="31/02/2026"), fila(Practicada=-1), fila(Documento=None))
    with pytest.raises(arciba.ArchivoInvalido) as e:
        planilla.leer(malas, planilla.PERCEPCION)
    assert e.value.detalles == ["Fila 3: Fecha: «31/02/2026» no es una fecha.",
                                "Fila 4: Practicada: el importe -1.00 es negativo.",
                                "Fila 5: Falta documento."]


def test_no_mezcla_percepciones_y_retenciones():
    titulos = ["Tipo operacion", *TITULOS]
    with pytest.raises(arciba.ArchivoInvalido, match="1 fila de retenciones en el Excel de percepciones"):
        planilla.leer(excel(titulos, fila(**{"Tipo operacion": 2}), fila(**{"Tipo operacion": 1})), planilla.PERCEPCION)


@pytest.mark.parametrize("contenido, mensaje", [
    (excel(["Cualquier", "Cosa"], {"Cualquier": 1}), "No encontré los títulos"),
    (excel(TITULOS[:-3]), "Faltan columnas: Alicuota, Practicada"),
    (excel(TITULOS), "no tiene filas"),
    (b"\xd0\xcf\x11\xe0" + b"\0" * 100, "guardalo como .xlsx"),
    (b"PK\x03\x04roto", "No se pudo abrir"),
])
def test_excel_que_no_sirve(contenido, mensaje):
    with pytest.raises(arciba.ArchivoInvalido, match=mensaje):
        planilla.leer(contenido, planilla.PERCEPCION)


def test_la_plantilla_se_puede_completar_y_cargar():
    hoja = load_workbook(BytesIO(planilla.plantilla(planilla.RETENCION))).active
    titulos = [c.value for c in hoja[1]]
    assert "Tipo operacion" not in titulos
    datos = fila() | {"Certificado": "1", "Aceptacion": None, "Fecha aceptacion": None}
    [(_, linea)] = planilla.leer(excel(titulos, datos), planilla.RETENCION)
    assert linea[0] == "1"


# --- Carga desde la API ----------------------------------------------------------------------


def subir(api, url, tipo, contenido, nombre):
    return api.put(f"{url}/archivos/{tipo}", params={"nombre": nombre}, content=contenido)


def test_percepciones_y_retenciones_en_dos_excel(api):
    url = f"/api/periodos/{api.post('/api/periodos', json={'anio': 2026, 'mes': 10}).json()['id']}"
    assert subir(api, url, "P", excel(TITULOS, fila(), fila(**{"Nro comprobante": 9})), "perc.xlsx").json().items() >= \
        {"lineas": 2, "ignoradas": 0}.items()
    ret = fila(Practicada=30, Total=30, Alicuota=3, **{"Nro comprobante": 7})
    assert subir(api, url, "R", excel(["Certificado", *TITULOS], ret | {"Certificado": 55}), "ret.xlsx").status_code == 200

    r = api.get(url).json()
    assert (r["percepciones"], r["retenciones"], r["operaciones"]) == (2, 1, 3)
    assert r["archivos"]["P"]["nombre"] == "perc.xlsx" and r["archivos"]["R"]["nombre"] == "ret.xlsx"
    assert r["totales"]["percepciones"] == "50.00" and r["totales"]["retenciones"] == "30.00"
    assert r["errores"] == 0, api.get(f"{url}/problemas").json()

    # Reemplazar las percepciones no toca las retenciones.
    subir(api, url, "P", excel(TITULOS, fila()), "perc2.xlsx")
    r = api.get(url).json()
    assert (r["percepciones"], r["retenciones"]) == (1, 1)
    assert r["archivos"]["P"]["nombre"] == "perc2.xlsx" and r["archivos"]["R"]["nombre"] == "ret.xlsx"

    # Un Excel malo no borra lo cargado.
    assert subir(api, url, "R", excel(TITULOS, fila(Fecha="x")), "malo.xlsx").status_code == 422
    assert api.get(url).json()["retenciones"] == 1


def test_un_txt_con_las_dos_cosas_en_cada_cuadro(api):
    url = f"/api/periodos/{api.post('/api/periodos', json={'anio': 2026, 'mes': 10}).json()['id']}"
    ambos = txt("RP", rp(), rp(tipo_operacion="1", certificado="1".zfill(16), nro_comprobante="2".zfill(16)))
    subir(api, url, "RP", ambos, "viejo.txt")  # como se cargaba antes
    r = api.get(url).json()
    assert r["archivos"]["P"]["nombre"] == r["archivos"]["R"]["nombre"] == "viejo.txt"

    # El Excel de percepciones reemplaza solo las percepciones del TXT.
    subir(api, url, "P", excel(TITULOS, fila(**{"Nro comprobante": 5}), fila(**{"Nro comprobante": 6})), "p.xlsx")
    r = api.get(url).json()
    assert (r["percepciones"], r["retenciones"]) == (2, 1)
    assert r["archivos"]["P"]["nombre"] == "p.xlsx" and r["archivos"]["R"]["nombre"] == "viejo.txt"

    # Un TXT en el cuadro de retenciones: se toman solo las retenciones y se avisa el resto.
    assert subir(api, url, "R", ambos, "ambos.txt").json().items() >= {"lineas": 1, "ignoradas": 1}.items()
    r = api.get(url).json()
    assert (r["percepciones"], r["retenciones"]) == (2, 1)
    assert set(r["archivos"]) == {"P", "R"} and r["archivos"]["R"]["nombre"] == "ambos.txt"
    assert subir(api, url, "R", txt("RP", rp()), "solo_p.txt").status_code == 422


def test_plantillas(api):
    r = api.get("/api/plantillas/R")
    assert r.status_code == 200 and 'Plantilla_retenciones.xlsx' in r.headers["content-disposition"]
    assert api.get("/api/plantillas/X").status_code == 422
