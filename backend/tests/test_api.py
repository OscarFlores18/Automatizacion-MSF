from io import BytesIO

from fabrica import CUIT_CM, CUIT_LOCAL, CUIT_OTRO, imp, nc, rp, txt
from openpyxl import load_workbook


def crear(api, mes=10):
    assert api.post("/api/periodos", json={"anio": 2026, "mes": mes}).status_code == 201
    return f"/api/periodos/2026-{mes:02d}"


def subir(api, url, tipo, *registros):
    r = api.put(f"{url}/archivos/{tipo}", params={"nombre": "mayor.txt"}, content=txt(tipo, *registros))
    assert r.status_code == 200, r.text


def descargar(api, url, prefijo):
    salida = api.get(f"{url}/salidas").json()[0]
    nombre = next(a for a in salida["archivos"] if a.startswith(prefijo))
    return api.get(f"{url}/salidas/{salida['carpeta']}/{nombre}").content


def test_flujo_completo(api):
    url = crear(api)
    subir(
        api, url, "RP",
        rp(inscripcion_ib="90112345678"),  # CM con número de jurisdicción: va el CUIT
        rp(documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib="0" * 11, nro_comprobante="5".zfill(16)),
        rp(documento=CUIT_OTRO, situacion_ib="4", inscripcion_ib="99999999999", nro_comprobante="6".zfill(16)),
    )
    subir(api, url, "NC", nc(), nc(nro_nc="78".zfill(12), nro_comprobante="999".zfill(16)))

    resumen = api.get(url).json()
    assert resumen["contribuyentes_incompletos"] == 1
    assert resumen["notas_por_estado"] == {"encontrada": 1, "no_encontrada": 1}
    assert resumen["errores"] == 1 and resumen["notas_pendientes"] == 1
    assert resumen["totales"]["estimado"] == "65.00"  # 75 − 10; la pendiente no descuenta
    assert api.post(f"{url}/generar").status_code == 409

    r = api.put(f"/api/contribuyentes/{CUIT_LOCAL}", json={"situacion": "1", "inscripcion": "000"})
    assert r.status_code == 409
    r = api.put(f"/api/contribuyentes/{CUIT_LOCAL}", json={"situacion": "1", "inscripcion": "12345678-90"})
    assert r.json()["inscripcion"] == "01234567890"

    [pendiente] = api.get(f"{url}/notas", params={"filtro": "pendientes"}).json()["filas"]
    decision = {"ids": [pendiente["id"]], "decision": "excluir", "nota": "No es nuestra"}
    assert api.post(f"{url}/notas/decision", json=decision).status_code == 204

    assert api.post(f"{url}/generar").status_code == 201
    lineas = descargar(api, url, "ARCIBA_RP").decode("utf-8").split("\r\n")
    assert lineas.pop() == "" and all(len(linea) == 226 for linea in lineas)
    assert [linea[87:99] for linea in lineas] == ["2" + CUIT_CM, "101234567890", "4" + "0" * 11]
    assert descargar(api, url, "ARCIBA_NC") == txt("NC", nc())

    libro = load_workbook(BytesIO(descargar(api, url, "Revision")))
    hoja = libro["Notas de crédito"]
    assert [hoja.cell(f, 1).fill.fgColor.rgb for f in (2, 3)] == ["00FFF2CC", "00F8CBAD"]
    assert libro["Contribuyentes"]["A2"].value in (CUIT_CM, CUIT_LOCAL, CUIT_OTRO)  # texto, no número
    movimientos = libro["Movimientos"]
    assert movimientos["A1"].font.bold and not movimientos["A2"].font.bold
    assert movimientos["B2"].value == "Sin mayor"
    assert movimientos["J2"].value == 1210 and movimientos["J2"].number_format == "#,##0.00"


def test_nc_busca_en_meses_anteriores_y_no_adivina(api):
    septiembre, octubre = crear(api, 9), crear(api, 10)
    subir(api, septiembre, "RP", rp(fecha="10/09/2026"))
    subir(
        api, octubre, "NC",
        nc(fecha="10/09/2026"),
        nc(nro_nc="2".zfill(12), fecha="11/09/2026"),  # mismo comprobante, otra fecha
        nc(nro_nc="3".zfill(12), fecha="10/09/2026", documento=CUIT_OTRO),  # mismo número e importe, otro cliente
    )
    estados = [n["estado"] for n in api.get(f"{octubre}/notas").json()["filas"]]
    assert estados == ["encontrada", "con_diferencias", "no_encontrada"]
    assert api.get(octubre).json()["anterior"] == {"id": "2026-09", "estimado": "25.00"}


def test_avisa_si_las_nc_superan_al_comprobante(api):
    url = crear(api)
    subir(api, url, "RP", rp())
    grande = {"monto_nc": imp("600.00"), "a_deducir": imp("15.00")}
    subir(api, url, "NC", nc(**grande), nc(nro_nc="9".zfill(12), **grande))
    [problema] = api.get(f"{url}/problemas").json()["filas"]
    assert problema["nivel"] == "aviso" and problema["campo"] == "monto_nc"


def test_lo_verificado_no_se_pisa_al_volver_a_cargar(api):
    url = crear(api)
    subir(api, url, "RP", rp())
    api.put(f"/api/contribuyentes/{CUIT_CM}", json={"situacion": "1", "inscripcion": "1234567890"})
    subir(api, url, "RP", rp())
    resumen = api.get(url).json()
    assert resumen["operaciones"] == 1 and resumen["reemplazos"] == 1
    [c] = api.get("/api/contribuyentes").json()["filas"]
    assert c["situacion"] == "1"


def test_situaciones_contradictorias_las_define_una_persona(api):
    url = crear(api)
    subir(api, url, "RP", rp(), rp(situacion_ib="4", inscripcion_ib="0" * 11, nro_comprobante="8".zfill(16)))
    assert api.get(url).json()["contribuyentes_incompletos"] == 1


def test_un_archivo_malo_no_borra_el_anterior(api):
    url = crear(api)
    subir(api, url, "RP", rp())
    r = api.put(f"{url}/archivos/RP", params={"nombre": "x.txt"}, content=b"cualquier cosa")
    assert r.status_code == 422 and r.json()["detalles"]
    assert api.get(url).json()["operaciones"] == 1


def test_excel_no_interpreta_formulas(api):
    url = crear(api)
    subir(api, url, "RP", rp(razon_social="=1+1".ljust(30)))
    libro = load_workbook(BytesIO(api.get(f"{url}/excel").content))
    assert libro["Contribuyentes"]["B2"].value == "=1+1"
    assert libro["Contribuyentes"]["B2"].data_type == "s"


def test_local_rs_y_convenio_por_900(api):
    url = crear(api)
    subir(
        api, url, "RP",
        rp(documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib="09001234567"),  # dice local, es CM
        rp(documento=CUIT_OTRO, situacion_ib="1", inscripcion_ib="0" * 11, nro_comprobante="6".zfill(16)),
    )
    contribuyentes = {c["documento"]: c for c in api.get("/api/contribuyentes").json()["filas"]}
    assert (contribuyentes[CUIT_LOCAL]["situacion"], contribuyentes[CUIT_LOCAL]["inscripcion"]) == ("2", CUIT_LOCAL)

    # Cargado como local con su propio CUIT (en AGIP figura CM o RS): se informa como 2.
    r = api.put(f"/api/contribuyentes/{CUIT_OTRO}", json={"situacion": "1", "inscripcion": CUIT_OTRO})
    assert (r.json()["situacion"], r.json()["inscripcion"]) == ("2", CUIT_OTRO)
    # Local con el Nro. inscrip. IB de 9 cifras: se completa con ceros.
    r = api.put(f"/api/contribuyentes/{CUIT_OTRO}", json={"situacion": "1", "inscripcion": "101567004"})
    assert (r.json()["situacion"], r.json()["inscripcion"]) == ("1", "00101567004")
    # Cargado a mano como local con un número 900: queda como convenio.
    r = api.put(f"/api/contribuyentes/{CUIT_OTRO}", json={"situacion": "1", "inscripcion": "900-123456-7"})
    assert (r.json()["situacion"], r.json()["inscripcion"]) == ("2", CUIT_OTRO)


def test_seguridad_local(api):
    assert api.get("/api/salud", headers={"origin": "https://otra.com"}).status_code == 403
    assert api.get("/api/salud", headers={"host": "otra.com"}).status_code == 400
    assert api.get("/api/salud", headers={"origin": "http://localhost:4220"}).status_code == 200
    url = crear(api)
    assert api.get(f"{url}/salidas/..%5C..%5C/arciba.db").status_code == 404


def test_periodo_inexistente(api):
    assert api.get("/api/periodos/2030-01").status_code == 404


def test_clientes_a_corregir_en_sap(api):
    """El listado para San Fernando: lo que vino mal de SAP y lo correcto, sin tocar nada en SAP."""
    url = crear(api)
    subir(
        api, url, "RP",
        rp(situacion_ib="1", inscripcion_ib="90012345678"),  # Local con número de Convenio
        rp(documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib="0" * 11, nro_comprobante="5".zfill(16)),  # número raro
        rp(documento=CUIT_OTRO, situacion_ib="4", inscripcion_ib="12345678901", nro_comprobante="6".zfill(16)),  # formato, no error de SAP
    )
    assert api.get(url).json()["clientes_a_corregir"] == 2

    def filas():
        hoja = load_workbook(BytesIO(api.get(f"{url}/clientes-a-corregir").content))["Para corregir en SAP"]
        return {f[0]: f for f in hoja.iter_rows(min_row=2, values_only=True)}

    antes = filas()
    assert set(antes) == {CUIT_CM, CUIT_LOCAL}
    assert antes[CUIT_CM][2:6] == ("Local", "90012345678", "Convenio Multilateral", CUIT_CM)
    assert "Figura Local y es Convenio Multilateral" in antes[CUIT_CM][6] and "falta confirmarlo" in antes[CUIT_CM][6]
    assert antes[CUIT_LOCAL][4] is None and antes[CUIT_LOCAL][6] == "Falta verificarlo en AGIP."

    api.put(f"/api/contribuyentes/{CUIT_LOCAL}", json={"situacion": "1", "inscripcion": "12345678-90"})
    despues = filas()
    assert despues[CUIT_LOCAL][4:7] == ("Local", "01234567890", "El número de inscripción no es el correcto.")
    assert "Para corregir en SAP" in load_workbook(BytesIO(api.get(f"{url}/excel").content)).sheetnames
