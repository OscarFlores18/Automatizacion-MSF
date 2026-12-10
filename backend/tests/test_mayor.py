"""Libro Mayor de ARCIBA contra el TXT. Datos inventados: todavía no hay una muestra real de Xubio."""

from datetime import date
from io import BytesIO

from fabrica import imp, nc, rp, txt
from openpyxl import Workbook, load_workbook
from test_api import crear, subir

TITULOS = ["Fecha", "Concepto", "Comprobante", "Debe", "Haber", "Saldo"]


def excel(filas, titulos=TITULOS) -> bytes:
    libro = Workbook()
    hoja = libro.active
    hoja.append(["EMPRESA DE PRUEBA SA"])
    hoja.append(["Cuenta: Percepciones IIBB CABA a pagar"])
    hoja.append([])
    hoja.append(titulos)
    for f in filas:
        hoja.append(f)
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()


MAYOR = [
    [None, "Saldo anterior", None, None, None, 500],                            # fila 5
    [date(2026, 10, 8), "Pago VEP AGIP septiembre", "OP-11", 500, None, 0],      # fila 6
    [date(2026, 10, 5), "Fact A 100001234", "", None, 25, 25],                  # fila 7
    ["06/10/2026", "Fact A 5", "", None, "40,00", "65,00"],                       # fila 8
    [date(2026, 10, 20), "NC 77", "", 10, None, 55],                             # fila 9
    [date(2026, 10, 25), "Ajuste", "", None, 7.5, 62.5],                         # fila 10
    [date(2026, 11, 2), "Fact de noviembre", "", None, 3, 65.5],                 # fila 11
    ["Total", None, None, 510, 75.5, None],                                      # fila 12
]


def preparar(api):
    url = crear(api)
    subir(api, url, "RP", rp(), rp(nro_comprobante="5".zfill(16), total=imp("40.00"), practicada=imp("40.00")),
          rp(nro_comprobante="9".zfill(16), total=imp("99.99"), practicada=imp("99.99")))
    subir(api, url, "NC", nc())
    r = api.put(f"{url}/archivos/LM", params={"nombre": "Mayor ARCIBA.xlsx"}, content=excel(MAYOR))
    assert r.status_code == 200, r.text
    assert r.json()["columnas_reconocidas"] and r.json()["lineas"] == 6
    return url


def test_cruce_pago_y_a_pagar(api):
    url = preparar(api)
    m = api.get(f"{url}/mayor").json()
    assert m["error"] is None and m["columnas"]["cargo"] == "Debe" and m["columnas"]["descripcion"] == "Concepto"
    assert m["saldo_anterior"] == "500.00"
    assert any("Fila 12" in s for s in m["salteadas"])  # el renglón de totales no es un movimiento
    # El pago se sugiere (saldo anterior y «VEP»), pero lo confirma una persona.
    assert m["pago"]["elegido"] is None and m["pago"]["sugerido"] == 6
    assert len(m["pago"]["candidatos"][0]["motivos"]) == 2
    assert m["movimientos_del_mes"] == 5 and m["movimientos_fuera"] == 1
    assert m["cruce"]["en_los_dos"] == 3 and m["cruce"]["solo_txt_operaciones"] == 1

    assert api.put(f"{url}/mayor/pago", json={"fila": 6}).status_code == 204
    m = api.get(f"{url}/mayor").json()
    assert m["pago"]["elegido"] == 6 and m["pago"]["importe"] == "500.00" and m["pago"]["diferencia_con_saldo"] == "0.00"
    assert m["a_pagar"] == {
        "segun_txt": "154.99", "percepciones_y_retenciones_txt": "164.99", "notas_txt": "10.00",
        "segun_mayor": "62.50", "abonos_mayor": "72.50", "cargos_mayor": "10.00", "diferencia": "92.49",
    }
    assert m["cruce"]["solo_mayor"] == 1
    filas = {f["fila"]: f for f in m["pagina"]["filas"]}
    assert filas[6]["tipo"] == "pago" and not filas[6]["en_txt"]
    assert filas[7]["en_txt"] and filas[7]["txt"]["comprobante"] == "100001234" and filas[7]["txt"]["por_numero"]
    assert filas[9]["tipo"] == "nota" and filas[9]["txt"]["archivo"] == "NC"
    assert not filas[10]["en_txt"] and filas[10]["tipo"] == "abono"
    assert api.get(f"{url}/mayor", params={"ver": "todos"}).json()["pagina"]["total"] == 6
    assert api.get(f"{url}/mayor", params={"ver": "sin_txt"}).json()["pagina"]["total"] == 1


def test_txt_separado_en_columnas_con_marca_del_mayor(api):
    url = preparar(api)
    todo = api.get(f"{url}/txt").json()
    assert todo["hay_mayor"] and todo["total"] == 3
    assert todo["filas"][0]["registro"]["nro_comprobante"].lstrip("0") == "100001234"
    assert [f["en_mayor"] for f in todo["filas"]] == [True, True, False]
    assert api.get(f"{url}/txt", params={"cruce": "sin_mayor"}).json()["total"] == 1
    assert api.get(f"{url}/txt", params={"archivo": "NC"}).json()["filas"][0]["en_mayor"] is True


def test_excel_en_amarillo_lo_que_esta_en_los_dos(api):
    url = preparar(api)
    api.put(f"{url}/mayor/pago", json={"fila": 6})
    libro = load_workbook(BytesIO(api.get(f"{url}/excel").content))
    mov = libro["Movimientos"]
    assert mov["B1"].value == "En el Libro Mayor"
    assert [mov[f"B{i}"].value for i in (2, 3, 4)] == ["Sí", "Sí", "No"]
    assert mov["A2"].fill.fgColor.rgb.endswith("FFF2CC") and mov["A4"].fill.fill_type is None
    hoja = libro["Libro Mayor"]
    assert hoja.max_row == 7
    assert hoja["E2"].number_format == "#,##0.00"  # dos decimales con separador de miles
    resumen = {f[0].value: f[1].value for f in libro["Resumen"].iter_rows(min_row=2)}
    assert float(resumen["Diferencia TXT − Libro Mayor"]) == 92.49


def test_columnas_que_no_se_reconocen_se_eligen_a_mano(api):
    url = crear(api)
    subir(api, url, "RP", rp())
    raro = excel([[date(2026, 10, 5), "Fact", 0, 25]], ["Fec.", "Leyenda X", "Importe D", "Importe H"])
    r = api.put(f"{url}/archivos/LM", params={"nombre": "mayor.xlsx"}, content=raro)
    assert r.status_code == 200 and not r.json()["columnas_reconocidas"]
    m = api.get(f"{url}/mayor").json()
    assert m["cargado"] and "fecha, cargo y abono" in m["error"] and "Importe D" in m["titulos"]

    assert api.put("/api/mayor/columnas", json={"fecha": "Fec.", "cargo": "Importe D", "abono": "Importe D"}).status_code == 409
    assert api.put("/api/mayor/columnas", json={"fecha": "Fec.", "cargo": "Importe D", "abono": "Importe H"}).status_code == 200
    m = api.get(f"{url}/mayor").json()
    assert m["error"] is None and m["cruce"]["en_los_dos"] == 1


def test_el_mayor_no_se_pierde_al_cargar_otro_txt_y_tiene_que_ser_excel(api):
    url = preparar(api)
    subir(api, url, "RP", rp())
    assert api.get(f"{url}/mayor").json()["cargado"]
    assert api.get(url).json()["archivos"]["LM"]["nombre"] == "Mayor ARCIBA.xlsx"
    r = api.put(f"{url}/archivos/LM", params={"nombre": "mayor.txt"}, content=b"hola")
    assert r.status_code == 422
    sin = crear(api, mes=9)
    assert api.get(f"{sin}/mayor").json() == {"cargado": False}
    assert api.get(f"{sin}/txt").json()["hay_mayor"] is False


def test_lo_que_se_neutraliza_dentro_del_mayor_va_en_amarillo(api):
    from openpyxl.styles import PatternFill

    url = crear(api)
    subir(api, url, "RP", rp())
    libro = Workbook()
    hoja = libro.active
    hoja.append(TITULOS)                                                           # fila 1
    hoja.append([date(2026, 10, 3), "NC A 4567", "", None, 63000, None])          # fila 2: la NC
    hoja.append([date(2026, 10, 9), "Fact A 9", "", None, 1500, None])            # fila 3
    hoja.append([date(2026, 10, 12), "Anula NC A 4567", "", None, -63000, None])  # fila 4: se neutraliza con la 2
    hoja.append([date(2026, 10, 15), "Fact A 100001234", "", None, 25, None])     # fila 5: está en el TXT
    hoja.append([date(2026, 10, 20), "Reversa fact 9", "", 1500, None, None])     # fila 6: Debe contra el Haber de la 3
    hoja.append([date(2026, 10, 22), "Otra", "", None, 800, None])                # fila 7: no se neutraliza
    pintado = PatternFill("solid", fgColor="FFFFFF00")
    for fila in (2, 4, 7):
        hoja.cell(fila, 5).fill = pintado
    salida = BytesIO()
    libro.save(salida)
    assert api.put(f"{url}/archivos/LM", params={"nombre": "mayor.xlsx"}, content=salida.getvalue()).status_code == 200

    m = api.get(f"{url}/mayor").json()
    filas = {f["fila"]: f for f in m["pagina"]["filas"]}
    assert (filas[2]["neutraliza_con"], filas[4]["neutraliza_con"]) == (4, 2)
    assert (filas[3]["neutraliza_con"], filas[6]["neutraliza_con"]) == (6, 3)
    assert all(filas[f]["amarillo"] for f in (2, 3, 4, 6)) and not filas[5]["amarillo"] and not filas[7]["amarillo"]
    assert filas[4]["tipo"] == "neutralizada" and filas[5]["tipo"] == "operacion"
    # El amarillo que trae el Excel se lee para comparar: la fila 7 estaba pintada y no se neutraliza.
    assert [f for f in filas if filas[f]["marcado_original"]] == [2, 4, 7]
    assert m["cruce"]["neutralizadas"] == 4 and m["cruce"]["marcadas_original"] == 3
    assert m["cruce"]["distintas_del_original"] == 3  # 3 y 6 se neutralizan sin pintar; 7 pintada sin neutralizar
    assert [f["fila"] for f in api.get(f"{url}/mayor", params={"ver": "distintas"}).json()["pagina"]["filas"]] == [3, 6, 7]
    assert api.get(f"{url}/mayor", params={"ver": "neutralizadas"}).json()["pagina"]["total"] == 4
    assert api.get(f"{url}/mayor", params={"ver": "sin_txt"}).json()["pagina"]["total"] == 1

    hoja = load_workbook(BytesIO(api.get(f"{url}/excel").content))["Libro Mayor"]
    assert hoja["M1"].value == "Se neutraliza con la fila" and hoja["M2"].value == 4
    assert hoja["A4"].fill.fgColor.rgb.endswith("FFF2CC") and hoja["A7"].fill.fill_type is None


def test_mayor_de_sap_con_una_sola_columna_cargo_abono(api):
    """Como lo exporta SAP: «Cargo/Abono» con signo (negativo = percepción), fechas dd/mm/aa en texto
    y una fila de la cuenta con el saldo, sin fecha. Datos inventados."""
    url = crear(api)
    subir(api, url, "RP", rp())  # total 25,00
    titulos = ["F. Conta.", "F. Vto.", "Serie", "Nº Doc.", "Asiento", "Comentarios", "Código SAP", "Razón Social",
               "Cargo/Abono", "Cargo/Abono (moneda)", "Saldo", "Saldo (moneda)"]
    libro = Workbook()
    hoja = libro.active
    hoja.append(titulos)
    hoja.append(["Pasivo", "2100000000", None, None, None, "Percepciones IIBB", None, None, None, None, "-1000", "ARS"])
    hoja.append(["05/10/26", "05/10/26", "Primario", "RF 100", "1", "Facturas clientes - C000001", "41", "Ventas", -25.0, "ARS", -1025.0, "ARS"])
    hoja.append(["06/10/26", "06/10/26", "Primario", "RF 101", "2", "Facturas clientes - C000002", "41", "Ventas", -300.0, "ARS", -1325.0, "ARS"])
    hoja.append(["07/10/26", "07/10/26", "Primario", "RC 50", "3", "Notas de crédito clientes - C000002", "41", "Ventas", 300.0, "ARS", -1025.0, "ARS"])
    hoja.append(["12/10/26", "12/10/26", "Primario", "PP 9", "4", "Pago Arciba-09-2026", "11", "Banco", 1000.0, "ARS", -25.0, "ARS"])
    salida = BytesIO()
    libro.save(salida)
    r = api.put(f"{url}/archivos/LM", params={"nombre": "Libro mayor SAP.xlsx"}, content=salida.getvalue())
    assert r.status_code == 200 and r.json()["columnas_reconocidas"] and r.json()["lineas"] == 4

    m = api.get(f"{url}/mayor").json()
    assert m["error"] is None and m["columnas"]["importe"] == "Cargo/Abono" and m["columnas"]["fecha"] == "F. Conta."
    assert m["saldo_anterior"] == "1000.00"  # el saldo de la fila de la cuenta, dado vuelta
    assert m["pago"]["sugerido"] == 6
    filas = {f["fila"]: f for f in m["pagina"]["filas"]}
    assert filas[3]["abono"] == "25.00" and filas[3]["en_txt"] and not filas[3]["amarillo"]
    assert filas[4]["amarillo"] and filas[5]["amarillo"] and filas[5]["cargo"] == "300.00"  # factura y NC que se anulan
