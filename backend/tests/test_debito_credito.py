"""Débito y Crédito: del Libro Mayor y los papeles de trabajo a lo que va por banco. Importes inventados."""

from io import BytesIO

import pytest
from app import debito_credito as dc
from app.mayor import MayorInvalido
from app.servicio import ErrorDeUso
from openpyxl import Workbook, load_workbook

URL = "/api/debito-credito/2026-11"
# Por banco: débito y crédito. Los totales por cuenta son 1.100,50 y 220,25.
MOVIMIENTOS = [
    ("05/11/2026", "Impuesto al débito", "Banco Santander Río cta cte", 100.50, 0),
    ("10/11/2026", "Impuesto al débito", "BBVA Francés", 600, 0),
    ("20/11/2026", "Impuesto al débito", "BBVA Francés", 400, 0),
    ("05/11/2026", "Impuesto al crédito", "Banco Santander Río cta cte", 20.25, 0),
    ("10/11/2026", "Impuesto al crédito", "BBVA Francés", 200, 0),
]


def _bytes(libro) -> bytes:
    salida = BytesIO()
    libro.save(salida)
    return salida.getvalue()


def mayor(movimientos=MOVIMIENTOS, agrupado=False) -> bytes:
    libro = Workbook()
    h = libro.active
    h.append(["EMPRESA DE PRUEBA SA"])
    if agrupado:
        h.append(["Fecha", "Comprobante", "Descripción", "Debe", "Haber", "Saldo"])
        for cuenta in ("Impuesto al débito", "Gastos bancarios", "Impuesto al crédito"):
            h.append([cuenta])
            h.append(["Saldo inicial", None, None, None, None, 0])
            saldo = 0
            for f, c, d, debe, haber in movimientos:
                if c == cuenta:
                    saldo += debe - haber
                    h.append([f, "AS-1", d, debe, haber, saldo])
            if cuenta == "Gastos bancarios":
                h.append(["06/11/2026", "AS-9", "Comisión BBVA por débito automático", 999, 0, 999])
            h.append(["Total " + cuenta, None, None, saldo])
    else:
        h.append(["Fecha", "Cuenta", "Descripción", "Debe", "Haber"])
        for fila in [*movimientos, ("06/11/2026", "Gastos bancarios", "Comisión BBVA", 999, 0)]:
            h.append(fila)
    return _bytes(libro)


def papel(meses=("oct-26", "nov-26", "dic-26"), **celdas) -> bytes:
    libro = Workbook()
    h = libro.active
    h.title = "Compensación"
    h.append(["PAPELES DE PRUEBA"])
    h.append(["MES", "SANTANDER RIO", "BBVA", "MERCADO PAGO", "TOTAL"])
    for m in meses:
        for _ in range(2):
            n = h.max_row + 1
            h.append([m, 5 if m.startswith("oct") else None, None, None, f"=SUM(B{n}:D{n})"])
    for donde, valor in celdas.items():
        h[donde] = valor
    return _bytes(libro)


class _Respuesta:
    def __init__(self, status_code, cuerpo):
        self.status_code, self.cuerpo, self.text = status_code, cuerpo, str(cuerpo)

    def json(self):
        return self.cuerpo


def subir(api, cual, contenido):
    if cual == "mayor":  # no se sube desde la página: lo carga el bot
        try:
            return _Respuesta(200, dc.cargar("2026-11", "mayor", "mayor.xlsx", contenido, origen="Bot de Xubio"))
        except ErrorDeUso as e:
            return _Respuesta(409, {"detail": str(e)})
        except MayorInvalido as e:
            return _Respuesta(422, {"detail": str(e)})
    return api.put(f"{URL}/archivos/{cual}", params={"nombre": f"{cual}.xlsx"}, content=contenido)


def preparar(api, **opciones):
    assert subir(api, "papel", opciones.get("papel", papel())).status_code == 200
    r = subir(api, "mayor", opciones.get("mayor", mayor()))
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.parametrize("agrupado", [False, True])
def test_suma_el_debe_por_banco_y_por_cuenta(api, agrupado):
    r = preparar(api, mayor=mayor(agrupado=agrupado))
    assert r["listo"] and not r["problemas"] and not r["avisos"]
    assert [(b["banco"], b["debito"], b["credito"], b["total"]) for b in r["bancos"]] == [
        ("SANTANDER RIO", 100.5, 20.25, 120.75), ("BBVA", 1000, 200, 1200), ("MERCADO PAGO", 0, 0, 0)]
    assert [c["saldo"] for c in r["cuentas"]] == [1100.5, 220.25]  # la otra cuenta no se cuenta


def test_asiento_con_los_saldos_y_fechas_del_mes(api):
    a = preparar(api)["asiento"]
    assert (a["filtro_desde"], a["filtro_hasta"], a["fecha_anterior"], a["fecha"]) == ("01/10/2026", "31/12/2026", "31/10/2026", "30/11/2026")
    assert a["concepto"].endswith("10-26 a 11-26")
    assert [(x["debe"], x["haber"]) for x in a["lineas"]] == [(0, 1100.5), (0, 220.25), (1320.75, 0)]


def test_cada_banco_compensa_lo_suyo_y_entre_todos_suman_el_asiento(api):
    r = preparar(api)
    c = r["compensaciones"]
    assert [(x["banco"], x["importe"], x["disponible"], x["queda"]) for x in c] == [
        ("SANTANDER RIO", 120.75, 1320.75, 1200), ("BBVA", 1200, 1200, 0)]
    assert sum(x["importe"] for x in c) == r["asiento"]["lineas"][2]["debe"]


def test_completa_una_copia_de_los_papeles_sin_tocar_lo_demas(api):
    original = papel()
    preparar(api, papel=original)
    hoja = load_workbook(BytesIO(api.get(f"{URL}/archivos/actualizado").content)).active
    antes = load_workbook(BytesIO(original)).active
    cambiadas = {c.coordinate: c.value for f in hoja.iter_rows() for c in f if c.value != antes[c.coordinate].value}
    assert cambiadas == {"B5": 100.5, "B6": 20.25, "C5": 1000, "C6": 200}
    assert api.get(f"{URL}/archivos/papel").content == original


def test_si_la_planilla_tiene_otro_anio_usa_las_filas_vacias_y_avisa(api):
    r = preparar(api, papel=papel(("oct-25", "nov-25", "dic-25")))
    assert r["listo"] and r["papel"]["etiqueta"] == "nov-25" and "«nov-25»" in r["avisos"][0]


def test_no_pisa_lo_que_ya_esta_escrito(api):
    r = preparar(api, papel=papel(C5=777))
    assert not r["listo"] and "No se pisa" in r["problemas"][0]
    assert api.get(f"{URL}/archivos/actualizado").status_code == 409
    # Las filas de otro año con datos tampoco se usan.
    assert "0 filas" in subir(api, "papel", papel(("nov-25",), B3=1)).json()["problemas"][0]


def test_banco_que_no_se_reconoce_lo_elige_la_persona(api):
    r = preparar(api, mayor=mayor([*MOVIMIENTOS, ("21/11/2026", "Impuesto al débito", "Transferencia", 50, 0)]))
    assert not r["listo"] and "de qué banco" in r["problemas"][0]
    fila = next(m["fila"] for m in r["movimientos"] if m["banco"] is None)
    r = api.put(f"{URL}/banco", json={"fila": fila, "banco": "MERCADO PAGO"}).json()
    assert r["listo"] and r["bancos"][2]["debito"] == 50
    assert api.put(f"{URL}/banco", json={"fila": fila, "banco": "OTRO"}).status_code == 409


def test_si_hay_haber_frena(api):
    r = preparar(api, mayor=mayor([*MOVIMIENTOS, ("30/11/2026", "Impuesto al débito", "Reclasificación", 0, 1100.5)]))
    assert not r["listo"] and "1.100,50 en el Haber" in r["problemas"][0]


def test_compensaciones_se_registran_una_vez_y_despues_del_asiento(api):
    preparar(api)
    bbva, datos = f"{URL}/compensaciones/BBVA", {"anticipo": "9", "numero": "123"}
    assert api.put(bbva, json=datos).status_code == 409  # falta confirmar el asiento
    api.put(f"{URL}/asiento", json={"respuesta": "no"})
    assert api.put(bbva, json=datos).status_code == 409
    api.put(f"{URL}/asiento", json={"respuesta": "si"})
    assert api.put(bbva, json=datos).json()["compensaciones"][1]["hecha"]["importe"] == 1200
    assert "dos veces" in api.put(bbva, json=datos).json()["detail"]
    assert subir(api, "mayor", mayor()).status_code == 409  # con una hecha no se cambian los importes
    assert api.put(f"{bbva}/comprobante", params={"nombre": "c.pdf"}, content=b"no es").status_code == 409
    assert api.put(f"{bbva}/comprobante", params={"nombre": "c.pdf"}, content=b"%PDF-1").status_code == 200
    assert api.get(f"{URL}/archivos/comprobante:BBVA").content == b"%PDF-1"
    api.delete(bbva)
    assert subir(api, "mayor", mayor()).json()["asiento"]["revision"] is None  # archivo nuevo: se revisa de nuevo


def test_archivos_que_no_son(api):
    assert subir(api, "mayor", b"hola").status_code == 422
    assert subir(api, "papel", mayor()).status_code == 422
    assert "Fecha, Debe y Haber" in subir(api, "mayor", papel()).json()["detail"]
    assert "no tiene movimientos" in subir(api, "mayor", mayor([("05/10/2026", "Impuesto al débito", "BBVA", 1, 0)])).json()["detail"]
    assert api.get("/api/debito-credito/2026-13").status_code == 409


def test_el_libro_mayor_no_se_sube_a_mano(api):
    assert api.put(f"{URL}/archivos/mayor", params={"nombre": "m.xlsx"}, content=mayor()).status_code == 422


def test_historial_de_meses(api):
    assert api.get("/api/debito-credito").json() == []
    subir(api, "papel", papel())
    r = api.get("/api/debito-credito").json()
    assert [(m["periodo"], m["listo"], m["con_mayor"]) for m in r] == [("2026-11", False, False)]
    subir(api, "mayor", mayor())
    api.put(f"{URL}/asiento", json={"respuesta": "si"})
    api.put(f"{URL}/compensaciones/BBVA", json={"anticipo": "9", "numero": "123"})
    m = api.get("/api/debito-credito").json()[0]
    assert (m["listo"], m["total"], m["asiento"], m["bancos"], m["hechas"]) == (True, 1320.75, True, 2, 1)


def test_el_bot_pide_la_credencial_y_no_confunde_cuentas(api):
    r = api.post(f"{URL}/bot/mayor")
    assert r.status_code == 409 and "credencial de Xubio" in r.json()["detail"]
    assert [dc.cuenta_de(t) for t in ("Impuesto al débito", "Imp. al Crédito", "Impuesto Ley Computable", "Impuesto débitos y créditos", "Débito automático")] == [
        "debito", "credito", None, None, None]


# Un Xubio de mentira: mismo menú, iframe, filtros y botón que los libros de IVA.
MARCO = """<input formcontrolname="fechaDesdeControl"><input formcontrolname="fechaHastaControl">
<mat-select onclick="document.querySelector('#op').hidden=false">Cuenta</mat-select>
<div id="op" hidden><mat-option aria-selected="false" onclick="this.setAttribute('aria-selected','true')">Impuesto al débito</mat-option>
<mat-option aria-selected="false" onclick="this.setAttribute('aria-selected','true')">Impuesto al crédito</mat-option>
<mat-option aria-selected="false" onclick="this.setAttribute('aria-selected','true')">Caja</mat-option></div>
<button onclick="aplicar()">Aplicar</button><button>Guardar</button>
<a id="exportar aut_exportar" href="/mayor.xlsx" hidden>Exportar</a><script>
function aplicar() {
  const v = [...document.querySelectorAll('input')].map(i => i.value), m = [...document.querySelectorAll('mat-option')].map(o => o.getAttribute('aria-selected'));
  if (v.join() === '01/11/2026,30/11/2026' && m.join() === 'true,true,false') document.getElementById('exportar aut_exportar').hidden = false;
}</script>"""


def _xubio_falso(monkeypatch, menu):
    from contextlib import contextmanager

    pytest.importorskip("playwright")
    from app.bots import navegador, xubio
    from playwright.sync_api import sync_playwright

    cuerpos = {
        "/NXV/inicio": f"<b id='resaltarCompania'>Otra SA</b><ul id='compania-lista'><li class='licomp'><a href='/NXV/Relogin?tenant=2'>Esba Florida SA</a></li></ul>{menu}",
        "/NXV/Relogin": f"<b id='resaltarCompania'>Esba Florida SA</b>{menu}",
        "/NXV/contabilidad/mayor": "<b id='resaltarCompania'>Esba Florida SA</b><iframe src='/marco'></iframe>",
        "/marco": MARCO,
    }

    def contestar(ruta):
        camino = ruta.request.url.split("xubio.com", 1)[1].split("?")[0]
        if camino == "/mayor.xlsx":
            return ruta.fulfill(body=mayor(), headers={"Content-Disposition": "attachment; filename=m.xlsx"})
        ruta.fulfill(body=f"<meta charset='utf-8'>{cuerpos.get(camino, '')}", content_type="text/html")

    @contextmanager
    def abrir():
        with sync_playwright() as pw:
            chrome = pw.chromium.launch(channel="chrome", headless=True)
            pagina = chrome.new_context(accept_downloads=True).new_page()
            pagina.route("**/*", contestar)
            pagina.goto("https://xubio.com/NXV/inicio")
            yield pagina
            chrome.close()

    monkeypatch.setattr(navegador, "abrir", abrir)
    monkeypatch.setattr(xubio, "ingresar", lambda pagina, p: None)
    return xubio


def test_el_bot_baja_el_mayor_de_esba_con_los_filtros(api, monkeypatch):
    from app import procesos

    xubio = _xubio_falso(monkeypatch, "<a href='/NXV/contabilidad/mayor'>Libro Mayor</a>")
    p = procesos.Proceso(id="t", periodo=procesos.GENERAL, titulo="t")
    assert xubio.bajar_mayor(p, "2026-11") == {"movimientos": 5}
    r = api.get(URL).json()
    assert r["archivos"]["mayor"] | {"cargado": ""} == {"nombre": "libro mayor imp debito y credito noviembre 2026.xlsx", "origen": "Bot de Xubio", "cargado": ""}


def test_si_la_pantalla_no_es_la_esperada_frena_con_captura(api, monkeypatch):
    from app import procesos
    from app.bots.seguro import Frenado

    xubio = _xubio_falso(monkeypatch, "<a href='#'>Libro Mayor</a>")
    with pytest.raises(Frenado, match="captura"):
        xubio.bajar_mayor(procesos.Proceso(id="t", periodo=procesos.GENERAL, titulo="t"), "2026-11")
    assert not api.get(URL).json()["archivos"]
