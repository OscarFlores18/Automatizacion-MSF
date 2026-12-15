"""Depuración del TXT con el Libro Mayor: naranja, amarillo, descuento al cliente y 1-2-4. Datos inventados."""

import zipfile
from datetime import date
from io import BytesIO

from fabrica import CUIT_LOCAL, cuit, imp, nc, rp
from openpyxl import load_workbook
from test_api import crear, subir
from test_mayor import excel

from app import arciba, depuracion

CLIENTE = "CONSTRUCTORA SUDAMERICANA SA".ljust(30)
CUIT_CLIENTE = cuit("3000000003")
CUIT_900 = cuit("3000000006")
CUIT_SIN_VERIFICAR = cuit("3000000007")


def operacion(numero: int, total: str, **cambios):
    return rp(nro_comprobante=str(numero).zfill(16), total=imp(total), practicada=imp(total), **cambios)


MAYOR = [
    [date(2026, 10, 2), "Pago VEP AGIP septiembre", "", 500, None, None],   # fila 5: el pago
    [date(2026, 10, 5), "Fact A 100001234", "", None, 25, None],            # fila 6: en el TXT (queda)
    [date(2026, 10, 20), "NC 77", "", 10, None, None],                      # fila 7: NC en el TXT (queda)
    [date(2026, 10, 21), "NC A 4567", "", None, 630, None],                 # fila 8: se neutraliza con la 9
    [date(2026, 10, 22), "Anula NC A 4567", "", None, -630, None],          # fila 9
    [date(2026, 10, 23), "NC 901 vieja", "", 1000, None, None],             # fila 10: NC no encontrada
    [date(2026, 10, 24), "NC 902 vieja", "", 500, None, None],              # fila 11: NC no encontrada
    [date(2026, 10, 25), "Fact Sudamericana 11", "", None, 1450, None],     # fila 12: la línea 2 del TXT
]


def preparar(api):
    url = crear(api)
    subir(
        api, url, "RP",
        rp(),                                                                              # 1: en el mayor (queda)
        operacion(11, "1450.00", documento=CUIT_CLIENTE, inscripcion_ib=CUIT_CLIENTE, razon_social=CLIENTE),  # 2
        operacion(12, "50.00", documento=CUIT_CLIENTE, inscripcion_ib=CUIT_CLIENTE, razon_social=CLIENTE),    # 3
        operacion(13, "300.00", documento=CUIT_CLIENTE, inscripcion_ib=CUIT_CLIENTE, razon_social=CLIENTE),   # 4
        operacion(14, "7.00", documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib=CUIT_LOCAL),  # 5: 1 con su CUIT
        operacion(15, "8.00", documento=CUIT_900, situacion_ib="1", inscripcion_ib="09001234567"),  # 6: 1 con 900
        operacion(16, "9.00", documento=CUIT_SIN_VERIFICAR, situacion_ib="1", inscripcion_ib="00101567004"),  # 7
    )
    subir(api, url, "NC", nc())
    r = api.put(f"{url}/archivos/LM", params={"nombre": "Mayor ARCIBA.xlsx"}, content=excel(MAYOR))
    assert r.status_code == 200, r.text
    assert api.put(f"{url}/mayor/pago", json={"fila": 5}).status_code == 204
    return url


def test_naranja_amarillo_y_txt_final(api):
    url = preparar(api)
    d = api.get(f"{url}/depuracion").json()
    assert d["notas_no_encontradas"] == {"filas": [10, 11], "cantidad": 2, "total": "1500.00"}
    # 1.450 + 50 = 1.500: esas dos líneas del cliente van en naranja; la de 300 queda.
    assert d["descuento"]["estado"] == "exacta" and d["descuento"]["diferencia"] == "0.00"
    assert [x["linea"] for x in d["descuento"]["lineas"] if x["elegida"]] == [2, 3]
    assert [x["fila_mayor"] for x in d["descuento"]["lineas"]] == [12, None, None]

    # Amarillo es solo lo que se anula dentro del mayor (filas 8 y 9): lo que está en el mayor y en
    # el TXT queda.
    sacadas = {(e["archivo"], e["linea"]): e["color"] for e in d["eliminadas"]}
    assert sacadas == {("RP", 2): "naranja", ("RP", 3): "naranja"}
    assert d["conteo_mayor"] == {"amarillo": 2, "naranja": 3, "quedan": 3}  # el pago y las filas 6 y 7
    t = d["totales"]
    assert (t["final_rp"], t["final_nc"], t["final_a_pagar"], t["lineas_rp"]) == ("349.00", "10.00", "339.00", 5)
    assert t["sacado_naranja"] == "1500.00" and t["sacado_amarillo_rp"] == "0.00" and t["sacado_amarillo_nc"] == "0.00"

    # Los 1 que nadie verificó se buscan en AGIP; los 1 con CUIT o con 900 ya pasaron a 2.
    assert [v["documento"] for v in d["a_verificar"]] == [CUIT_SIN_VERIFICAR]
    naranjas = api.get(f"{url}/depuracion", params={"ver": "naranja"}).json()["pagina"]
    assert [m["fila"] for m in naranjas["filas"]] == [10, 11, 12]

    z = zipfile.ZipFile(BytesIO(api.get(f"{url}/depuracion/descargar").content))
    assert sorted(z.namelist()) == ["ARCIBA_NC_2026-10_depurado.txt", "ARCIBA_RP_2026-10_depurado.txt", "Depuracion_2026-10.xlsx"]
    lineas = z.read("ARCIBA_RP_2026-10_depurado.txt").decode().splitlines()
    registros = {r["documento"]: r for r in (arciba.separar(x, "RP") for x in lineas)}
    assert len(lineas) == 5
    assert (registros[CUIT_LOCAL]["situacion_ib"], registros[CUIT_LOCAL]["inscripcion_ib"]) == ("2", CUIT_LOCAL)
    assert (registros[CUIT_900]["situacion_ib"], registros[CUIT_900]["inscripcion_ib"]) == ("2", CUIT_900)
    assert registros[CUIT_SIN_VERIFICAR]["situacion_ib"] == "1"

    libro = load_workbook(BytesIO(z.read("Depuracion_2026-10.xlsx")))
    assert {"Resumen", "Sacado del TXT", "Libro Mayor con colores", "Libro Mayor depurado", "TXT final",
            "Correcciones 1-2-4", "A verificar en AGIP"} <= set(libro.sheetnames)
    colores = {f[0].value: f[0].fill.fgColor.rgb[-6:] for f in libro["Libro Mayor con colores"].iter_rows(min_row=2)}
    assert colores[8] == colores[9] == "FFF2CC" and colores[10] == "F8CBAD" and colores[12] == "F8CBAD"
    assert colores[6] != "FFF2CC"
    assert libro["Libro Mayor depurado"].max_row == 4


def test_verificado_en_agip_y_descuento_a_mano(api):
    url = preparar(api)
    # En AGIP figura IB con 9 cifras: queda 1 con el número completado a 11.
    r = api.put(f"/api/contribuyentes/{CUIT_SIN_VERIFICAR}", json={"situacion": "1", "inscripcion": "101567004"})
    assert r.json()["inscripcion"] == "00101567004"
    assert api.get(f"{url}/depuracion").json()["a_verificar"] == []

    assert api.put(f"{url}/depuracion/descuento", json={"indices": [1]}).status_code == 204
    d = api.get(f"{url}/depuracion").json()["descuento"]
    assert d["estado"] == "manual" and d["suma_elegidas"] == "1450.00" and d["diferencia"] == "50.00"
    assert api.put(f"{url}/depuracion/descuento", json={"indices": None}).status_code == 204
    assert api.get(f"{url}/depuracion").json()["descuento"]["estado"] == "exacta"

    assert api.put("/api/depuracion/cliente", json={"cliente": "OTRA EMPRESA"}).json() == {"cliente": "OTRA EMPRESA"}
    d = api.get(f"{url}/depuracion").json()
    assert d["descuento"]["estado"] == "sin_lineas" and any("OTRA EMPRESA" in a for a in d["avisos"])


def test_combinacion_exacta():
    from decimal import Decimal as D

    assert depuracion.combinacion_exacta([(0, D("10")), (1, D("20")), (2, D("5"))], D("25")) == [1, 2]
    assert depuracion.combinacion_exacta([(0, D("10")), (1, D("20"))], D("7")) is None
    assert depuracion.combinacion_exacta([(i, D(v)) for i, v in enumerate(["1", "2", "4", "8", "16"])], D("31")) == [0, 1, 2, 3, 4]


def test_sin_mayor_no_hay_depuracion(api):
    url = crear(api)
    subir(api, url, "RP", rp())
    assert api.get(f"{url}/depuracion").status_code == 409


def test_el_txt_final_tiene_los_mismos_cambios_que_el_excel(api):
    """Lo corregido en la hoja «TXT final» del Excel está igual en el TXT: salen de los mismos datos."""
    url = preparar(api)
    z = zipfile.ZipFile(BytesIO(api.get(f"{url}/depuracion/descargar").content))
    lineas = z.read("ARCIBA_RP_2026-10_depurado.txt").decode().splitlines()
    hoja = load_workbook(BytesIO(z.read("Depuracion_2026-10.xlsx")))["TXT final"]
    titulos = [c.value for c in hoja[1]]
    del_excel = {(f[titulos.index("Documento")], f[titulos.index("Situacion ib")], f[titulos.index("Inscripcion ib")])
                 for f in hoja.iter_rows(min_row=2, values_only=True)}
    del_txt = {(r["documento"], r["situacion_ib"], r["inscripcion_ib"]) for r in (arciba.separar(x, "RP") for x in lineas)}
    assert del_excel == del_txt and len(del_txt) == 5


def test_subir_a_earciba_pide_todo_resuelto(api, monkeypatch):
    from app import cuenta

    url = preparar(api)
    monkeypatch.setattr(cuenta, "leer", lambda nombre: {"usuario": "prueba"})
    d = api.get(f"{url}/depuracion").json()
    assert any("verificar en AGIP" in m for m in d["impedimentos"])
    r = api.post(f"{url}/earciba/cargar", json={"ensayo": False})
    assert r.status_code == 409 and "verificar en AGIP" in r.json()["detail"]


def test_sin_txt_de_notas_las_nc_salen_del_mayor(api):
    """Sin TXT de notas de crédito: las NC del mayor que no se neutralizan van todas en naranja."""
    url = crear(api)
    subir(api, url, "RP", rp(),
          operacion(11, "1450.00", documento=CUIT_CLIENTE, inscripcion_ib=CUIT_CLIENTE, razon_social=CLIENTE),
          operacion(12, "60.00", documento=CUIT_CLIENTE, inscripcion_ib=CUIT_CLIENTE, razon_social=CLIENTE))
    assert api.put(f"{url}/archivos/LM", params={"nombre": "m.xlsx"}, content=excel(MAYOR)).status_code == 200
    api.put(f"{url}/mayor/pago", json={"fila": 5})
    d = api.get(f"{url}/depuracion").json()
    assert d["notas_no_encontradas"] == {"filas": [7, 10, 11], "cantidad": 3, "total": "1510.00"}
    assert d["descuento"]["estado"] == "exacta" and [x["linea"] for x in d["descuento"]["lineas"] if x["elegida"]] == [2, 3]
    assert d["totales"]["final_nc"] == "0.00"


def test_el_periodo_sale_tambien_del_libro_mayor(api):
    r = api.post("/api/detectar-periodo", params={"tipo": "LM"}, content=excel(MAYOR))
    assert r.status_code == 200 and r.json()["periodo"] == "2026-10" and r.json()["lineas"] == 8


def test_aprobacion_se_invalida_si_cambia_el_txt_final(api, monkeypatch):
    from app import cuenta, servicio

    url = preparar(api)
    # Con impedimentos no se puede aprobar.
    assert api.post(f"{url}/depuracion/aprobar").status_code == 409
    # Los datos inventados tienen otros errores de cálculo: acá solo importa la aprobación.
    monkeypatch.setattr(servicio, "impedimentos_depurado", lambda resultado: [])
    api.put(f"/api/contribuyentes/{CUIT_SIN_VERIFICAR}", json={"situacion": "1", "inscripcion": "101567004"})
    d = api.get(f"{url}/depuracion").json()
    assert d["impedimentos"] == [] and d["aprobacion"]["aprobada"] is False

    # Sin el OK de los cuatro pasos tampoco.
    r = api.post(f"{url}/depuracion/aprobar")
    assert r.status_code == 409 and "falta el OK" in r.json()["detail"]
    for paso in ("conciliacion", "calculo", "clasificacion", "archivos"):
        assert api.post(f"{url}/depuracion/revision/{paso}").status_code == 200
    ap = api.post(f"{url}/depuracion/aprobar").json()
    assert ap["aprobada"] and ap["vigente"] and ap["lineas"] == 5
    # Cambia una categoría: la aprobación deja de valer y el bot no arranca.
    api.put(f"/api/contribuyentes/{CUIT_SIN_VERIFICAR}", json={"situacion": "4", "inscripcion": None})
    ap = api.get(f"{url}/depuracion").json()["aprobacion"]
    assert ap["aprobada"] and not ap["vigente"]
    monkeypatch.setattr(cuenta, "leer", lambda nombre: {"usuario": "prueba"})
    r = api.post(f"{url}/earciba/cargar", json={"ensayo": False})
    assert r.status_code == 409 and "aprobalo de nuevo" in r.json()["detail"]
    assert api.delete(f"{url}/depuracion/aprobar").status_code == 204
    assert api.get(f"{url}/depuracion").json()["aprobacion"]["aprobada"] is False


def test_txt_final_linea_por_linea_y_archivos_separados(api):
    url = preparar(api)
    filas = api.get(f"{url}/depuracion/txt-final").json()
    assert filas["total"] == 5
    por_doc = {f["documento"]: f for f in filas["filas"]}
    local = por_doc[CUIT_LOCAL]
    assert (local["situacion_antes"], local["situacion"], local["estado"]) == ("1", "2", "corregido") and local["motivo"]
    assert por_doc[CUIT_SIN_VERIFICAR]["estado"] == "revisar" and por_doc[CUIT_SIN_VERIFICAR]["agip"] == "pendiente"
    assert api.get(f"{url}/depuracion/txt-final", params={"filtro": "revisar"}).json()["total"] == 1

    txt = api.get(f"{url}/depuracion/archivo/txt")
    assert txt.status_code == 200 and len(txt.content.decode().splitlines()) == 5
    final = load_workbook(BytesIO(api.get(f"{url}/depuracion/archivo/excel_final").content))
    assert "TXT final" in final.sheetnames and "Sacado del TXT" not in final.sheetnames
    eliminados = load_workbook(BytesIO(api.get(f"{url}/depuracion/archivo/eliminados").content))
    assert eliminados["Sacado del TXT"].max_row == 3  # títulos + las 2 naranjas
    marcado = load_workbook(BytesIO(api.get(f"{url}/depuracion/archivo/mayor").content)).active
    marca = marcado.max_column - 1
    assert marcado.cell(8, marca).value == "Amarillo" and marcado.cell(10, marca).value == "Naranja"
    assert marcado.cell(8, 1).fill.fgColor.rgb.endswith("FFF2CC")


def test_ok_por_paso_en_orden_y_se_invalida_si_cambia(api):
    url = preparar(api)
    rev = api.get(f"{url}/depuracion").json()["revision"]
    assert all(not r["ok"] for r in rev.values())
    # No se puede saltear un paso.
    r = api.post(f"{url}/depuracion/revision/calculo")
    assert r.status_code == 409 and "Conciliación" in r.json()["detail"]
    for paso in ("conciliacion", "calculo", "clasificacion"):
        rev = api.post(f"{url}/depuracion/revision/{paso}").json()
    assert rev["clasificacion"]["vigente"] and not rev["archivos"]["ok"]
    # Cambia una categoría: el OK de Clasificación deja de valer; Conciliación y Cálculo siguen.
    api.put(f"/api/contribuyentes/{CUIT_SIN_VERIFICAR}", json={"situacion": "4", "inscripcion": None})
    rev = api.get(f"{url}/depuracion").json()["revision"]
    assert rev["conciliacion"]["vigente"] and rev["calculo"]["vigente"] and not rev["clasificacion"]["vigente"]
    # Cambia el descuento: deja de valer todo desde Conciliación.
    api.put(f"{url}/depuracion/descuento", json={"indices": [1]})
    rev = api.get(f"{url}/depuracion").json()["revision"]
    assert not rev["conciliacion"]["vigente"] and not rev["calculo"]["vigente"]
    assert api.delete(f"{url}/depuracion/revision/conciliacion").status_code == 204
    assert api.get(f"{url}/depuracion").json()["revision"]["conciliacion"]["ok"] is False


def test_excel_de_cada_paso_y_vista_previa(api):
    url = preparar(api)
    # Un solo libro por paso: «Libro Mayor» con colores y «TXT».
    r = api.get(f"{url}/depuracion/excel/conciliacion")
    assert r.status_code == 200 and "ARCIBA_Conciliacion_" in r.headers["content-disposition"]
    libro = load_workbook(BytesIO(r.content))
    assert libro.sheetnames == ["Libro Mayor", "TXT"]
    assert libro["Libro Mayor"].cell(8, 1).fill.fgColor.rgb.endswith("FFF2CC")

    # La vista previa trae las dos hojas enteras.
    vista = api.get(f"{url}/depuracion/excel/conciliacion/vista").json()
    pintado, v = vista["hojas"]
    assert (pintado["hoja"], v["hoja"]) == ("Libro Mayor", "TXT")
    assert pintado["colores"] == {"amarillo": 2, "naranja": 3} and len(pintado["filas"]) == pintado["total"]
    assert v["total"] == 8 and v["colores"] == {"naranja": 2}
    naranjas = [f["n"] for f in v["filas"] if f["celdas"][0].get("f") == "F8CBAD"]
    assert naranjas == [3, 4]  # líneas 2 y 3 del TXT (la fila 1 son los títulos)
    assert v["titulos"]["celdas"][0] == {"v": "Línea", "f": "1B2F57", "l": "FFFFFF", "b": True}

    # Cálculo: sin lo amarillo ni lo naranja, con el total en verde.
    depurado, v = api.get(f"{url}/depuracion/excel/calculo/vista").json()["hojas"]
    assert v["total"] == 7 and v["filas"][-1]["celdas"][0]["v"] == "Total" and v["colores"] == {"verde": 1}
    assert depurado["total"] == pintado["total"] - 5 and depurado["colores"] == {}
    # Clasificación: lo corregido en verde y el 1 sin buscar en celeste.
    v = api.get(f"{url}/depuracion/excel/clasificacion/vista").json()["hojas"][1]
    assert v["total"] == 6 and v["colores"] == {"celeste": 1, "verde": 2}

    # Archivos finales: el Excel es solo el del TXT final, el mismo que se baja.
    libro = load_workbook(BytesIO(api.get(f"{url}/depuracion/excel/archivos").content))
    assert libro.sheetnames == ["TXT final"]
    hojas = api.get(f"{url}/depuracion/excel/archivos/vista").json()["hojas"]
    assert [h["hoja"] for h in hojas] == ["TXT final"] and hojas[0]["colores"] == {"celeste": 1, "verde": 2}

    # Y el TXT final tal cual se baja, línea por línea.
    txt = api.get(f"{url}/depuracion/archivo/txt").content.decode("utf-8").splitlines()
    vista_txt = api.get(f"{url}/depuracion/txt-final-vista").json()["archivos"]
    assert vista_txt[0]["tipo"] == "RP" and vista_txt[0]["lineas"] == txt and len(txt) == hojas[0]["total"] - 1
    # Mismo orden en los dos: cada fila del Excel es la misma línea del TXT (comprobante en la misma posición).
    from app import arciba
    ini = 0
    for campo, largo in arciba.CAMPOS_RP:
        if campo == "nro_comprobante":
            break
        ini += largo
    col = hojas[0]["titulos"]["celdas"].index(next(c for c in hojas[0]["titulos"]["celdas"] if c["v"] == "Nro comprobante"))
    assert [f["celdas"][col]["v"] for f in hojas[0]["filas"][1:]] == [l[ini:ini + 16] for l in txt]


def test_lo_que_traba_se_decide_en_aprobacion_y_se_puede_deshacer(api, monkeypatch):
    """Sin combinación exacta y con un IVA que no va: la persona decide, los OK siguen valiendo y se aprueba."""
    from app import cuenta

    url = crear(api)
    cliente = {"documento": CUIT_CLIENTE, "inscripcion_ib": CUIT_CLIENTE, "razon_social": CLIENTE}

    def percepcion(numero, sujeto, total, **cambios):
        return operacion(numero, total, iva=imp("0.00"), monto_sujeto=imp(sujeto), monto_comprobante=imp(sujeto), **cambios)

    subir(api, url, "RP", rp(), percepcion(11, "58000.00", "1450.00", **cliente), percepcion(12, "1600.00", "40.00", **cliente),
          percepcion(13, "12000.00", "300.00", **cliente),
          rp(tipo_comprobante="09", letra=" ", tipo_operacion="1", certificado="1".zfill(16)))  # con 210 de IVA y sin letra
    assert api.put(f"{url}/archivos/LM", params={"nombre": "m.xlsx"}, content=excel(MAYOR)).status_code == 200
    api.put(f"{url}/mayor/pago", json={"fila": 5})
    for paso in ("conciliacion", "calculo", "clasificacion", "archivos"):
        assert api.post(f"{url}/depuracion/revision/{paso}").status_code == 200

    def ver():
        return api.get(f"{url}/depuracion").json()

    d = ver()
    assert d["descuento"]["estado"] == "sin_combinacion" and d["descuento"]["objetivo"] == "1510.00"
    assert d["descuento"]["propuesta"] == {"indices": [1, 2], "lineas": [2, 3], "suma": "1490.00", "diferencia": "20.00"}
    (linea,) = d["lineas_con_error"]
    assert linea["linea"] == 5 and linea["se_puede_mover"] and linea["decision"] is None and len(d["impedimentos"]) == 2

    descuento, resolver = f"{url}/depuracion/resolver/descuento", f"{url}/depuracion/resolver/linea"
    assert api.put(descuento, json={"accion": "propuesta"}).status_code == 204
    assert api.put(resolver, json={"clave": linea["clave"], "accion": "mover"}).status_code == 204
    d = ver()
    assert d["impedimentos"] == [] and all(r["vigente"] for r in d["revision"].values())
    assert d["lineas_con_error"][0]["decision"] == "mover" and d["totales"]["lineas_rp"] == 3
    r = arciba.separar(api.get(f"{url}/depuracion/archivo/txt").content.decode().splitlines()[-1], "RP")
    assert (r["iva"], r["otros_conceptos"], r["monto_sujeto"], r["total"]) == tuple(imp(x) for x in ("0.00", "210.00", "1000.00", "25.00"))
    assert api.post(f"{url}/depuracion/aprobar").json()["vigente"]

    # Aun aprobado, el bot no sube nada: «Eliminar» de e-ARCIBA borra la DDJJ entera.
    monkeypatch.setattr(cuenta, "leer", lambda nombre: {"usuario": "prueba"})
    r = api.post(f"{url}/earciba/cargar", json={"ensayo": False})
    assert r.status_code == 409 and "apagada" in r.json()["detail"]

    # Deshacer: vuelve a faltar y la aprobación deja de valer. «Dejar» también destraba, sin cambiar la línea.
    api.put(resolver, json={"clave": linea["clave"], "accion": None})
    d = ver()
    assert len(d["impedimentos"]) == 1 and not d["aprobacion"]["vigente"]
    api.put(resolver, json={"clave": linea["clave"], "accion": "dejar"})
    assert ver()["impedimentos"] == []
    # Elegir otras líneas después: lo aceptado era para otra diferencia. Y pasarse no se acepta.
    api.put(f"{url}/depuracion/descuento", json={"indices": [1, 2, 3]})
    assert len(ver()["impedimentos"]) == 1
    r = api.put(descuento, json={"accion": "actual"})
    assert r.status_code == 409 and "de más" in r.json()["detail"]
    assert api.put(descuento, json={"accion": "nada"}).status_code == 204
    d = ver()
    assert d["impedimentos"] == [] and d["descuento"]["diferencia"] == "1510.00"
    assert api.put(resolver, json={"clave": "otra", "accion": "dejar"}).status_code == 409


def test_la_mas_cercana_sin_pasarse_y_exacta_con_muchas_lineas():
    from decimal import Decimal as D

    importes = [(i, D(i + 1) * 3) for i in range(24)]
    claves, suma = depuracion.mas_cercana(importes, D("100"))
    assert suma == 99 and sum(dict(importes)[c] for c in claves) == 99
    assert depuracion.mas_cercana(importes, D("2")) is None
    exacta = depuracion.combinacion_exacta(importes, D("300"))  # todas: 900; con 24 antes no se probaban
    assert sum(dict(importes)[c] for c in exacta) == 300


def test_vista_del_txt_dice_donde_esta_cada_campo(api):
    url = preparar(api)
    a = api.get(f"{url}/depuracion/txt-final-vista").json()["archivos"][0]
    letra = next(c for c in a["campos"] if c["titulo"] == "Letra")
    assert [x[letra["desde"]:letra["desde"] + letra["largo"]] for x in a["lineas"]] == ["A"] * 5
    assert len(a["sap"]) == 5 and sum(c["largo"] for c in a["campos"]) == 226
