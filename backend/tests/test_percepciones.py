"""Percepciones de ARBA: diseño de registro, alícuotas, nombre del lote, hash y ZIP (datos inventados)."""

import hashlib
import io
import zipfile
from decimal import Decimal

import pytest
from app import percepciones
from openpyxl import load_workbook

CUIT = "30-70925053-8"
L1 = f"{CUIT}16/11/2026FA000100001234000010000.0000000070.0016/11/2026A"  # 0,70: bien
L2 = f"{CUIT}17/11/2026FA000100001235000010000.0000000075.0017/11/2026A"  # 0,75: ARBA la rechaza
L3 = f"{CUIT}18/11/2026CA000100001200-00001000.00-0000007.0010/11/2026A"  # nota de crédito
TXT = "\r\n".join([L1, L2, L3]).encode()


def test_el_diseno_tiene_71_posiciones():
    assert {len(L1), len(L2), len(L3)} == {71}
    lectura = percepciones.leer(TXT)
    assert lectura.largo == 71 and lectura.fijo
    nc = lectura.lineas[2]
    assert (nc.tipo, nc.sucursal, nc.emision, nc.monto, nc.importe) == ("C", "0001", "00001200", Decimal("-1000.00"), Decimal("-7.00"))
    assert percepciones.renglon(nc, 71, ".") == L3  # se arma igual que el original
    assert [str(l.alicuota) for l in lectura.lineas] == ["0.70", "0.75", "0.70"]


def test_alicuotas_y_observaciones():
    permitidas = percepciones.alicuotas(percepciones.ALICUOTAS_POR_DEFECTO)
    assert Decimal("0.70") in permitidas and Decimal("0.75") not in permitidas
    l1, l2, l3 = percepciones.leer(TXT).lineas
    assert percepciones.observar(l1, "2026112", permitidas) == []
    assert percepciones.observar(l3, "2026112", permitidas) == []
    assert any("0,75" in o for o in percepciones.observar(l2, "2026112", permitidas))
    assert any("no es de" in o for o in percepciones.observar(l1, "2026111", permitidas))
    assert percepciones.observar(l1, "2026110", permitidas) == []  # mensual: todo el mes


@pytest.mark.parametrize("cambio, error", [
    ({"cuit": "30-70925053-9"}, "dígito verificador"),
    ({"tipo": "X"}, "tipo de comprobante"),
    ({"sucursal": "0000"}, "sucursal"),
    ({"importe": "-70"}, "mayores a cero"),
    ({"fecha_emision": "17/11/2026"}, "fecha de emisión"),
    ({"operacion": "Z"}, "tipo de operación"),
])
def test_validar(api, cambio, error):
    fila = {**percepciones.leer(TXT).lineas[0].fila(), **cambio}
    r = api.post("/api/percepciones/validar", json={"filas": [fila], "periodo": "2026112"})
    assert r.status_code == 200 and any(error in o for o in r.json()["observaciones"][0]), r.json()


def test_detecta_el_periodo():
    assert percepciones.detectar_periodo(percepciones.leer(TXT)) == "2026112"
    otra = f"{CUIT}02/11/2026FA000100001236000010000.0000000070.0002/11/2026A".encode()
    assert percepciones.detectar_periodo(percepciones.leer(TXT + b"\r\n" + otra)) == "2026110"
    assert percepciones.nombre_arba("30709250538", "2026110", "P7", 1) == "AR-30709250538-2026110-P7-LOTE1"


def test_lee_separado_por_punto_y_coma_y_lo_arma_fijo(api):
    separado = f"{CUIT};16/11/2026;F;A;1;1234;10000,00;70,00;16/11/2026;A".encode()
    r = api.post("/api/percepciones/revisar", content=separado).json()
    assert r["lineas"] == 1 and r["avisos"] and r["observaciones"] == [[]]
    hecho = api.post("/api/percepciones", params={"nombre": "x.txt", "periodo": "2026112"}, json={"original": separado.decode()}).json()
    txt = api.get(f"/api/percepciones/2026112/{hecho['carpeta']}/{hecho['txt']}").content
    assert txt == f"{CUIT}16/11/2026FA000100001234000010000,0000000070,0016/11/2026A".encode()


def test_revisar_generar_y_descargar(api):
    r = api.post("/api/percepciones/revisar", content=TXT).json()
    assert r["periodo"] == "2026112" and r["lineas"] == 3 and r["largo"] == 71
    assert r["observaciones"][0] == [] and r["observaciones"][1]

    # Sin tocar: el TXT es el original y el ZIP lleva el MD5 en el nombre.
    hecho = api.post("/api/percepciones", params={"nombre": "sap.txt", "periodo": "2026112"}, json={"original": TXT.decode()}).json()
    assert hecho["txt"] == "AR-30709250538-2026112-P7-LOTE1.txt" and not hecho["editado"]
    assert hecho["zip"] == f"AR-30709250538-2026112-P7-LOTE1_{hecho['md5']}.zip"
    assert hecho["avisos"] == ["1 líneas tienen observaciones: quedaron en naranja en el Excel."]
    base = f"/api/percepciones/2026112/{hecho['carpeta']}"
    assert api.get(f"{base}/{hecho['txt']}").content == TXT
    zip_bytes = api.get(f"{base}/{hecho['zip']}").content
    assert hashlib.md5(zip_bytes).hexdigest() == hecho["md5"]
    assert api.get(f"{base}/{hecho['zip_sin_hash']}").content == zip_bytes
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as z:
        assert z.namelist() == [hecho["txt"]] and z.read(hecho["txt"]) == TXT
    hoja = load_workbook(io.BytesIO(api.get(f"{base}/Percepciones 2026112.xlsx").content)).active
    assert hoja["A2"].value == CUIT and "0,75" in hoja["L3"].value and hoja["G5"].value == "=SUM(G2:G4)"

    # Corregida la 0,75 a 0,70 (como en la página): la línea se rearma con el diseño.
    filas = [l.fila() for l in percepciones.leer(TXT).lineas]
    filas[1]["importe"] = "70.00"
    hecho = api.post("/api/percepciones", params={"nombre": "sap.txt", "periodo": "2026112", "actividad": "P7", "lote": 2},
                     json={"original": TXT.decode(), "filas": filas}).json()
    assert hecho["editado"] and hecho["avisos"] == []
    txt = api.get(f"/api/percepciones/2026112/{hecho['carpeta']}/{hecho['txt']}").content
    assert txt == "\r\n".join([L1, L2.replace("00000075.00", "00000070.00"), L3]).encode()

    assert api.get(f"{base}/..%5Carciba.db").status_code == 404
    assert len(api.get("/api/percepciones").json()) == 2


def test_alicuotas_en_ajustes(api):
    assert api.get("/api/ajustes").json()["alicuotas_percepcion_arba"] == percepciones.ALICUOTAS_POR_DEFECTO
    r = api.put("/api/ajustes", json={"alicuotas_percepcion_arba": "0.7; 0,75  1,5"})
    assert r.json()["alicuotas_percepcion_arba"] == "0,70 0,75 1,50"
    assert api.post("/api/percepciones/revisar", content=TXT).json()["observaciones"][1] == []
    assert api.put("/api/ajustes", json={"alicuotas_percepcion_arba": "0,7 hola"}).status_code == 422


def test_lineas_que_no_se_pueden_leer():
    with pytest.raises(percepciones.arciba.ArchivoInvalido):
        percepciones.leer(b"esto no es un lote")
