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
    assert percepciones.observar(l1, "2026110", permitidas) == []
    assert percepciones.observar(l3, "2026110", permitidas) == []
    assert any("0,75" in o for o in percepciones.observar(l2, "2026110", permitidas))
    assert any("no es de" in o for o in percepciones.observar(l1, "2026120", permitidas))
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
    r = api.post("/api/percepciones/validar", json={"filas": [fila], "periodo": "2026110"})
    assert r.status_code == 200 and any(error in o for o in r.json()["observaciones"][0]), r.json()


def test_detecta_el_periodo():
    assert percepciones.detectar_periodo(percepciones.leer(TXT)) == "2026110"  # actividad 7: mensual
    otra = f"{CUIT}02/11/2026FA000100001236000010000.0000000070.0002/11/2026A".encode()
    assert percepciones.detectar_periodo(percepciones.leer(TXT + b"\r\n" + otra)) == "2026110"
    assert percepciones.nombre_arba("30709250538", "2026110", "P7", 1) == "AR-30709250538-2026110-P7-LOTE1"


def test_lee_separado_por_punto_y_coma_y_lo_arma_fijo(api):
    separado = f"{CUIT};16/11/2026;F;A;1;1234;10000,00;70,00;16/11/2026;A".encode()
    r = api.post("/api/percepciones/revisar", content=separado).json()
    assert r["lineas"] == 1 and r["avisos"] and r["observaciones"] == [[]]
    hecho = api.post("/api/percepciones", params={"nombre": "x.txt", "periodo": "2026110"}, json={"original": separado.decode()}).json()
    txt = api.get(f"/api/percepciones/2026110/{hecho['carpeta']}/{hecho['txt']}").content
    assert txt == f"{CUIT}16/11/2026FA000100001234000010000,0000000070,0016/11/2026A\r\n".encode()


def test_revisar_generar_y_descargar(api):
    r = api.post("/api/percepciones/revisar", content=TXT).json()
    assert r["periodo"] == "2026110" and r["lineas"] == 3 and r["largo"] == 71
    assert r["observaciones"][0] == [] and r["observaciones"][1]

    # Sin tocar: el TXT es el original y el ZIP lleva el MD5 en el nombre.
    hecho = api.post("/api/percepciones", params={"nombre": "sap.txt", "periodo": "2026110"}, json={"original": TXT.decode()}).json()
    assert hecho["txt"] == "AR-30709250538-2026110-P7-LOTE1.txt" and not hecho["editado"]
    assert hecho["zip"] == f"AR-30709250538-2026110-P7-LOTE1_{hecho['md5']}.zip"
    assert hecho["avisos"] == ["1 líneas tienen observaciones: quedaron en naranja en el Excel."]
    base = f"/api/percepciones/2026110/{hecho['carpeta']}"
    assert api.get(f"{base}/{hecho['txt']}").content == TXT
    zip_bytes = api.get(f"{base}/{hecho['zip']}").content
    assert hashlib.md5(zip_bytes).hexdigest() == hecho["md5"]
    assert api.get(f"{base}/{hecho['zip_sin_hash']}").content == zip_bytes
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as z:
        assert z.namelist() == [hecho["txt"]] and z.read(hecho["txt"]) == TXT
    hoja = load_workbook(io.BytesIO(api.get(f"{base}/Percepciones 2026110.xlsx").content)).active
    assert hoja["A2"].value == CUIT and "0,75" in hoja["L3"].value and hoja["G5"].value == "=SUM(G2:G4)"

    # Corregida la 0,75 a 0,70 (como en la página): la línea se rearma con el diseño.
    filas = [l.fila() for l in percepciones.leer(TXT).lineas]
    filas[1]["importe"] = "70.00"
    hecho = api.post("/api/percepciones", params={"nombre": "sap.txt", "periodo": "2026110", "actividad": "P7", "lote": 2},
                     json={"original": TXT.decode(), "filas": filas}).json()
    assert hecho["editado"] and hecho["avisos"] == []
    txt = api.get(f"/api/percepciones/2026110/{hecho['carpeta']}/{hecho['txt']}").content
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


# --- El TXT de SAP (82 posiciones, con alícuota) y el Excel que la corrige --------------------------

S1 = f"{CUIT}02/11/2026FA000170005479300006618000.0008.0000000165450.0002/11/2026A"  # va 2,50
S2 = f"{CUIT}02/11/2026FA000170005479500002543200.0008.0000000063580.0002/11/2026A"  # va 2,50
S3 = f"{CUIT}03/11/2026FA000220000307500000100000.0008.0000000008000.0003/11/2026A"  # 8: no está en el Excel
SAP = (" ".join([S1, S2, S3]) + "??").encode()  # todo en un renglón y basura al final, como viene


def _excel(filas) -> bytes:
    from openpyxl import Workbook

    libro = Workbook()
    hoja = libro.active
    hoja.append([])  # la primera fila vacía, como el de ejemplo
    for f in filas:
        hoja.append(f)
    salida = io.BytesIO()
    libro.save(salida)
    return salida.getvalue()


EXCEL = _excel([
    [CUIT, "02/11/2026", "FA", 17, 54793, 6618000, "02.50", 165450, "02/11/2026", "A", 2.5],
    [CUIT, "02/11/2026", "FA", 17, 54795, 2543200, "02.50", 63580, "02/11/2026", "A", 2.5],
    [CUIT, "05/11/2026", "FA", 17, 99999, 1000, "01.30", 13, "05/11/2026", "A", 1.3],  # no está en el TXT
])


def test_lee_el_de_sap_en_un_renglon():
    assert {len(S1), len(S2), len(S3)} == {82}
    lectura = percepciones.leer(SAP)
    assert lectura.largo == 82 and not lectura.fijo and len(lectura.lineas) == 3
    l = lectura.lineas[0]
    assert (l.sucursal, l.emision, l.monto, l.alicuota_txt, l.importe, l.alicuota) == (
        "00017", "00054793", Decimal("6618000.00"), "08.00", Decimal("165450.00"), Decimal("2.50"))
    assert percepciones.renglon(l, 82, ".") == S1
    assert percepciones.detectar_periodo(lectura) == "2026110"  # la actividad 7 es mensual
    # Sin el Excel, la alícuota que no da con percepción ÷ monto queda observada.
    obs = percepciones.observar(l, "2026110", percepciones.alicuotas("2,50 8,00"))
    assert any("08.00" in o for o in obs)


def test_el_excel_corrige_solo_la_alicuota():
    lectura = percepciones.leer(SAP)
    lineas, avisos = percepciones.corregir_con_excel(lectura, percepciones.leer_excel(EXCEL))
    assert [l.alicuota_txt for l in lineas] == ["02.50", "02.50", "08.00"]
    assert [l.en_excel for l in lineas] == [True, True, False]
    assert "2 de 3" in avisos[0] and any("00022-00003075" in a for a in avisos) and any("filas 4" in a for a in avisos)
    txt = percepciones.armar_txt(lineas, lectura, SAP)
    assert txt == "\r\n".join([S1.replace("08.00", "02.50", 1), S2.replace("08.00", "02.50", 1), S3]).encode() + b"\r\n"


def test_el_excel_con_un_comprobante_repetido_no_se_usa():
    doble = _excel([[CUIT, "", "FA", 17, 54793, 1, "02.50"], [CUIT, "", "FA", 17, 54793, 1, "01.30"]])
    lineas, avisos = percepciones.corregir_con_excel(percepciones.leer(SAP), percepciones.leer_excel(doble))
    assert lineas[0].alicuota_txt == "08.00" and any("repetidos" in a for a in avisos)


def test_excel_invalido():
    with pytest.raises(percepciones.arciba.ArchivoInvalido):
        percepciones.leer_excel(b"no es un excel")
    with pytest.raises(percepciones.arciba.ArchivoInvalido):
        percepciones.leer_excel(_excel([["nada"]]))


def test_revisar_y_generar_con_el_excel(api):
    import base64

    excel = base64.b64encode(EXCEL).decode()
    r = api.post("/api/percepciones/revisar", json={"original": SAP.decode(), "excel": excel}).json()
    assert r["periodo"] == "2026110" and r["largo"] == 82
    assert [f["alicuota_txt"] for f in r["filas"]] == ["02.50", "02.50", "08.00"]
    assert r["filas"][0]["alicuota_sap"] == "08.00"
    assert r["observaciones"][0] == [] and r["observaciones"][2] == []
    hecho = api.post("/api/percepciones", params={"nombre": "ArbaPercepciones.txt", "periodo": "2026110"},
                     json={"original": SAP.decode(), "excel": excel}).json()
    assert hecho["txt"] == "AR-30709250538-2026110-P7-LOTE1.txt"
    assert hecho["zip"] == f"AR-30709250538-2026110-P7-LOTE1_{hecho['md5']}.zip"
    base = f"/api/percepciones/2026110/{hecho['carpeta']}"
    txt = api.get(f"{base}/{hecho['txt']}").content
    assert txt.split(b"\r\n")[0] == S1.replace("08.00", "02.50", 1).encode()
    zip_bytes = api.get(f"{base}/{hecho['zip']}").content
    assert hashlib.md5(zip_bytes).hexdigest() == hecho["md5"]
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as z:
        assert z.read(hecho["txt"]) == txt


def test_el_bot_de_percepciones_puede_pasar_por_los_menus_de_presentacion():
    from app.bots import seguro

    for menu in ("Presentación de DDJJ", "Presentación web", "Presentación", "Presentaciones"):
        assert seguro.MENU_PERMITIDO.match(menu)
    for boton in ("Presentar", "Presentar DDJJ", "Confirmar presentación", "Enviar"):
        assert not seguro.MENU_PERMITIDO.match(boton) and seguro.prohibido(boton)


def test_las_filas_editadas_del_de_sap_conservan_la_alicuota():
    lectura = percepciones.leer(SAP)
    filas = [l.fila() for l in lectura.lineas]
    filas[2]["operacion"] = "M"  # editada en la página
    nueva = dict(filas[0], linea=None, emision="00054900", alicuota_txt=None, alicuota_sap=None)  # agregada
    lineas = percepciones.desde_filas(filas + [nueva], lectura)
    txt = percepciones.armar_txt(lineas, lectura, SAP).decode().split("\r\n")
    assert txt[2] == S3[:-1] + "M"
    assert txt[3][52:57] == "02.50" and len(txt[3]) == 82


def test_al_generar_con_filas_ya_corregidas_el_aviso_cuenta_contra_el_txt():
    lectura = percepciones.leer(SAP)
    excel = percepciones.leer_excel(EXCEL)
    filas = [l.fila() for l in percepciones.corregir_con_excel(lectura, excel)[0]]
    lineas, avisos = percepciones.corregir_con_excel(
        percepciones.Lectura(percepciones.desde_filas(filas, lectura), lectura.largo, lectura.decimal), excel)
    assert "2 de 3" in avisos[0] and [l.alicuota_txt for l in lineas] == ["02.50", "02.50", "08.00"]


def test_las_percepciones_son_por_mes(api):
    for periodo in ("2026111", "2026112"):
        with pytest.raises(percepciones.arciba.ArchivoInvalido, match="por mes"):
            percepciones.validar_periodo(periodo)
    r = api.post("/api/percepciones", params={"nombre": "x.txt", "periodo": "2026112"}, json={"original": TXT.decode()})
    assert r.status_code >= 400 and "por mes" in r.text
