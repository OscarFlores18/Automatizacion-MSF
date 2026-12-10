"""Retenciones de ARBA: TXT, Excel, nombre del lote y ZIP (datos inventados)."""

import io
import zipfile
from decimal import Decimal

import pytest
from app import retenciones
from app.bots import seguro
from openpyxl import load_workbook

# Como el TXT real: A en notación científica (lo dejó así Excel) y la última línea en otro formato.
TXT = (
    "6,1661E+14;500010;16/11/2026;00.90;00000023302400.00\r\n"
    "6,1662E+14;500010;16/11/2026;01.75;0000000271901.11\r\n"
    "6,19183E+14;100010;30/11/2026;1,50;14012076,44"
).encode()
AGENTE = "30709250538"


def test_lee_los_dos_formatos_de_numero():
    lectura = retenciones.leer(TXT)
    assert [l.alicuota for l in lectura.lineas] == [Decimal("0.90"), Decimal("1.75"), Decimal("1.50")]
    assert [l.importe for l in lectura.lineas] == [Decimal("23302400.00"), Decimal("271901.11"), Decimal("14012076.44")]
    assert lectura.lineas[0].retencion == Decimal("209721.6")
    assert lectura.total_importe == Decimal("37586377.55")
    assert any("notación científica" in a for a in lectura.avisos)


@pytest.mark.parametrize("texto, esperado", [("00.90", "0.90"), ("1.234,56", "1234.56"), ("1,234.56", "1234.56"), ("000123", "123")])
def test_numeros(texto, esperado):
    assert retenciones.numero(texto) == Decimal(esperado)


def test_lineas_que_no_se_pueden_leer():
    with pytest.raises(retenciones.arciba.ArchivoInvalido) as e:
        retenciones.leer(b"1;2;3\r\n6,1E+14;1;32/11/2026;1;1\r\n6,1E+14;1;16/11/2026;x;1")
    assert len(e.value.detalles) == 3


def test_quincenas():
    assert retenciones.detectar_periodo(retenciones.leer(TXT)) == "2026112"
    primera = b"1;1;01/11/2026;1;1\r\n2;1;15/11/2026;1;1"
    assert retenciones.detectar_periodo(retenciones.leer(primera)) == "2026111"
    assert retenciones.detectar_periodo(retenciones.leer(primera + b"\r\n3;1;16/11/2026;1;1")) is None
    assert retenciones.nombre_periodo("2026112") == "2.ª quincena de noviembre 2026"


def test_fecha_de_cierre_de_cada_quincena():
    from datetime import date

    assert retenciones.cierre("2026111") == date(2026, 11, 15)
    assert retenciones.cierre("2026112") == date(2026, 11, 30)
    assert retenciones.cierre("2026122") == date(2026, 12, 31)
    assert retenciones.cierre("2028022") == date(2028, 2, 29)  # bisiesto
    assert retenciones.cierre("2027022") == date(2027, 2, 28)


def test_todas_las_lineas_van_al_cierre():
    lectura = retenciones.al_cierre(retenciones.leer(TXT), "2026112")
    assert [l.fecha_texto for l in lectura.lineas] == ["30/11/2026"] * 3
    # Solo cambia la columna C; la que ya tenía el 30/11 queda igual.
    assert lectura.lineas[0].cruda == "6,1661E+14;500010;30/11/2026;00.90;00000023302400.00"
    assert lectura.lineas[2].cruda == "6,19183E+14;100010;30/11/2026;1,50;14012076,44"
    assert any("Se pasó la fecha de 2 líneas al 30/11/2026" in a for a in lectura.avisos)
    primera = retenciones.al_cierre(retenciones.leer(b"1;1;01/11/2026;1;1\r\n2;1;10/11/2026;1;1"), "2026111")
    assert [l.fecha_texto for l in primera.lineas] == ["15/11/2026"] * 2


def test_nombre_del_lote():
    assert retenciones.nombre_arba(AGENTE, "2026112", 1) == "ER-30709250538-2026112-6-LOTE1"


def test_excel():
    libro = load_workbook(io.BytesIO(retenciones.armar_excel(retenciones.leer(TXT), "2026112")))
    hoja = libro.active
    assert [c.value for c in hoja[2]] == ["6,1661E+14", "500010", "16/11/2026", 0.9, 23302400.0, "=D2*E2/100"]
    assert hoja["E2"].number_format == "#,##0.00" and hoja["F2"].number_format == "#,##0.00"
    assert [c.value for c in hoja[5]][4:] == ["=SUM(E2:E4)", "=SUM(F2:F4)"]
    assert hoja["A5"].value == "Totales"


def test_generar_y_descargar(api):
    api.put("/api/ajustes", json={"cuit_agente_arba": "30-70925053-8"})
    revision = api.post("/api/retenciones/revisar", content=TXT).json()
    assert revision["periodo"] == "2026112" and revision["lineas"] == 3 and revision["avisos"]

    r = api.post("/api/retenciones", params={"nombre": "er-30712265546-AAAAMMQ-6-LOTERAAAA.txt", "periodo": "2026112"}, content=TXT)
    assert r.status_code == 201, r.text
    hecho = r.json()
    assert hecho["txt"] == "ER-30709250538-2026112-6-LOTE1.txt" and hecho["zip"] == "ER-30709250538-2026112-6-LOTE1.zip"

    [item] = api.get("/api/retenciones").json()
    assert item["zip"] == hecho["zip"] and len(item["archivos"]) == 4
    base = f"/api/retenciones/2026112/{item['carpeta']}"
    al_cierre = TXT.replace(b"16/11/2026", b"30/11/2026")  # solo cambia la fecha
    assert api.get(f"{base}/{hecho['txt']}").content == al_cierre
    with zipfile.ZipFile(io.BytesIO(api.get(f"{base}/{hecho['zip']}").content)) as z:
        assert z.namelist() == [hecho["txt"]] and z.read(hecho["txt"]) == al_cierre
    assert {f["fecha"] for f in hecho["filas"]} == {"30/11/2026"}
    assert api.get(f"{base}/..%5Carciba.db").status_code == 404


def test_genera_igual_con_fechas_de_otra_quincena(api):
    r = api.post("/api/retenciones", params={"nombre": "x.txt", "periodo": "2026111"}, content=TXT)
    assert r.status_code == 201, r.text
    assert any("Se incluyeron 3 líneas con fecha fuera" in a for a in r.json()["avisos"])
    assert {f["fecha"] for f in r.json()["filas"]} == {"15/11/2026"}  # van al cierre de la elegida
    assert len(api.get("/api/retenciones").json()) == 1


def test_genera_con_las_filas_editadas(api):
    filas = api.post("/api/retenciones/revisar", content=TXT).json()["filas"]
    sin_cambios = [{k: f[k] for k in ("linea", "comprobante", "codigo", "fecha", "alicuota", "importe")} for f in filas]
    r = api.post("/api/retenciones", params={"nombre": "x.txt", "periodo": "2026112"},
                 json={"original": TXT.decode(), "filas": sin_cambios})
    assert r.status_code == 201, r.text

    # Se saca la 3.ª, se edita el importe de la 2.ª y se agrega una nueva.
    editadas = [sin_cambios[0], {**sin_cambios[1], "importe": "1000,50"},
                {"comprobante": "123", "codigo": "500010", "fecha": "20/11/2026", "alicuota": "0,9", "importe": "200"}]
    r = api.post("/api/retenciones", params={"nombre": "x.txt", "periodo": "2026112", "lote": 2},
                 json={"original": TXT.decode(), "filas": editadas})
    assert r.status_code == 201, r.text
    hecho = r.json()
    assert hecho["editado"] and hecho["lineas"] == 3 and hecho["total_importe"] == "23303600.50"
    item = next(i for i in api.get("/api/retenciones").json() if i["zip"] == hecho["zip"])
    txt = api.get(f"/api/retenciones/2026112/{item['carpeta']}/{hecho['txt']}").content
    assert txt == (
        b"6,1661E+14;500010;30/11/2026;00.90;00000023302400.00\r\n"
        b"6,1662E+14;500010;30/11/2026;01.75;0000000001000.50\r\n"
        b"123;500010;30/11/2026;00.90;00000000000200.00"
    )

    mala = api.post("/api/retenciones", params={"nombre": "x.txt", "periodo": "2026112"},
                    json={"original": TXT.decode(), "filas": [{**sin_cambios[0], "fecha": "31/02/2026"}]})
    assert mala.status_code == 422 and "Fila 1" in mala.json()["detalles"][0]
    assert api.post("/api/retenciones", params={"nombre": "x.txt", "periodo": "2026112"},
                    json={"original": TXT.decode(), "filas": []}).status_code == 422


def test_cuit_del_agente_invalido(api):
    assert api.put("/api/ajustes", json={"cuit_agente_arba": "30709250530"}).status_code == 409


@pytest.mark.parametrize("texto", ["Iniciar DJ", "Iniciar la DJ", "Cargar por lote", "Carga por lote", "Presentación de DDJJ"])
def test_el_bot_de_arba_no_toca(texto):
    assert seguro.prohibido(texto)


@pytest.mark.parametrize("texto, permitido", [
    ("Presentación de DDJJ", True), ("Presentaciones", True), ("Presentar DDJJ", False), ("Presentación de DDJJ y pago", False),
])
def test_menus_permitidos(texto, permitido):
    assert bool(seguro.MENU_PERMITIDO.match(texto)) == permitido


@pytest.mark.parametrize("separador", [" ", "", "\t", "  \r\n"])
def test_lee_el_txt_en_un_renglon_o_pegado(separador):
    renglones = TXT.decode().split("\r\n")
    pegado = separador.join(renglones).encode()
    lectura = retenciones.leer(pegado)
    assert [l.alicuota for l in lectura.lineas] == [Decimal("0.90"), Decimal("1.75"), Decimal("1.50")]
    assert [l.importe for l in lectura.lineas] == [Decimal("23302400.00"), Decimal("271901.11"), Decimal("14012076.44")]
    if separador.strip(" \t") != "\r\n":
        assert not lectura.ordenado and lectura.avisos
