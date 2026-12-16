"""Débito y Crédito: del Libro Mayor y los papeles de trabajo a lo que va por banco. Importes inventados."""

import json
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
    assert r["listo"] and not r["problemas"] and not r["avisos"] and not r["mayor_con_errores"]
    assert [(b["banco"], b["debito"], b["credito"], b["total"]) for b in r["bancos"]] == [
        ("SANTANDER RIO", 100.5, 20.25, 120.75), ("BBVA", 1000, 200, 1200), ("MERCADO PAGO", 0, 0, 0)]
    assert [c["saldo"] for c in r["cuentas"]] == [1100.5, 220.25]  # la otra cuenta no se cuenta


def test_asiento_con_los_saldos_y_fechas_del_mes(api):
    a = preparar(api)["asiento"]
    assert (a["filtro_desde"], a["filtro_hasta"], a["fecha_anterior"], a["fecha"]) == ("01/10/2026", "31/12/2026", "31/10/2026", "30/11/2026")
    assert (a["concepto_anterior"], a["concepto"], a["ya_hecho"]) == ("RECLASIFICACION IMP DEB CRED 10-26", "RECLASIFICACION IMP DEB CRED 11-26", None)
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
    assert r["listo"] and r["papel"]["etiqueta"] == "nov-25" and "«nov-25»" in r["papel"]["aviso"]


def test_no_pisa_lo_que_ya_esta_escrito(api):
    r = preparar(api, papel=papel(C5=777))
    assert not r["listo"] and "No se pisa" in r["problemas"][0]
    assert api.get(f"{URL}/archivos/actualizado").status_code == 409
    # Las filas de otro año con datos tampoco se usan.
    assert "0 filas" in subir(api, "papel", papel(("nov-25",), B3=1)).json()["problemas"][0]


def test_detecta_el_mes_de_los_papeles(api, monkeypatch):
    from datetime import date

    monkeypatch.setattr(dc, "_hoy", lambda: date(2026, 12, 15))
    detectar = lambda *a, **k: dc.detectar_periodo(papel(*a, **k))  # noqa: E731
    assert detectar() == "2026-11"
    assert detectar(("oct-25", "nov-25", "dic-25")) == "2026-11"  # la planilla reusada del año pasado
    assert detectar(C5=1000) == "2026-11"  # noviembre ya completo y diciembre sin terminar
    monkeypatch.setattr(dc, "_hoy", lambda: date(2027, 1, 10))
    assert detectar(C5=1000) == "2026-12"
    with pytest.raises(MayorInvalido, match="detectar"):
        detectar(("ago-26", "sep-26"))

    monkeypatch.setattr(dc, "_hoy", lambda: date(2026, 12, 15))
    r = api.put("/api/debito-credito/archivos/papel", params={"nombre": "p.xlsx"}, content=papel()).json()
    assert r["periodo"] == "2026-11"
    # Si no era ese, se pasa a otro mes.
    assert api.put(f"{URL}/mes", json={"periodo": "2026-12"}).json()["periodo"] == "2026-12"
    assert [m["periodo"] for m in api.get("/api/debito-credito").json()] == ["2026-12"]


def test_banco_que_no_se_reconoce_lo_elige_la_persona(api):
    r = preparar(api, mayor=mayor([*MOVIMIENTOS, ("21/11/2026", "Impuesto al débito", "Transferencia", 50, 0)]))
    assert not r["listo"] and "de qué banco" in r["problemas"][0]
    fila = next(m["fila"] for m in r["movimientos"] if m["banco"] is None)
    r = api.put(f"{URL}/banco", json={"fila": fila, "banco": "MERCADO PAGO"}).json()
    assert r["listo"] and r["bancos"][2]["debito"] == 50
    assert api.put(f"{URL}/banco", json={"fila": fila, "banco": "OTRO"}).status_code == 409


def test_si_hay_haber_frena(api):
    r = preparar(api, mayor=mayor([*MOVIMIENTOS, ("30/11/2026", "Impuesto al débito", "Reclasificación", 0, 1100.5)]))
    assert r["mayor_con_errores"] and not r["listo"] and "1.100,50 en el Haber" in r["problemas"][0]


HECHO = [("30/11/2026", "Impuesto al débito", "Asiento Manual N° 1 RECLASIFICACION IMP DEB CRED 11-26", 0, 1100.5),
         ("30/11/2026", "Impuesto al crédito", "Asiento Manual N° 1 RECLASIFICACION IMP DEB CRED 11-26", 0, 220.25)]


def test_si_el_asiento_ya_esta_en_xubio_no_lo_pide_de_nuevo(api):
    inicial = ("31/10/2026", "Impuesto al débito", "Saldo Inicial", 0, 0)
    r = preparar(api, mayor=mayor([inicial, *MOVIMIENTOS, *HECHO]))
    assert r["listo"] and not r["avisos"] and "Asiento Manual N° 1" in r["asiento"]["ya_hecho"]
    assert [(x["debe"], x["haber"]) for x in r["asiento"]["lineas"]] == [(0, 1100.5), (0, 220.25), (1320.75, 0)]
    assert [c["importe"] for c in r["compensaciones"]] == [120.75, 1200] and [c["saldo"] for c in r["cuentas"]] == [0, 0]
    # Otra cosa en el Haber, aunque dé cero, la mira una persona.
    otra = [(f, c, "Ajuste", d, h) for f, c, _, d, h in HECHO]
    assert not preparar(api, mayor=mayor([*MOVIMIENTOS, *otra]))["listo"]


def test_vista_previa_de_los_dos_archivos(api):
    assert api.get(f"{URL}/vista/papel").status_code == 404
    preparar(api, mayor=mayor([*MOVIMIENTOS, *HECHO]))
    celdas = lambda cual: {f"{chr(65 + i)}{f['n']}": c for f in api.get(f"{URL}/vista/{cual}").json()["hojas"][0]["filas"] for i, c in enumerate(f["celdas"])}  # noqa: E731
    p = celdas("actualizado")
    assert (p["C5"], p["E5"]["v"], p["E6"]["v"]) == ({"v": "1.000,00", "f": "E2EFDA"}, "1.100,50", "220,25")
    m = celdas("mayor")
    assert (m["D3"], m["E8"]) == ({"v": "100,50", "f": "E2EFDA"}, {"v": "1.100,50", "f": "F8CBAD"})
    # Si todavía no se puede completar, se ve tal como se cargó.
    assert subir(api, "papel", papel(C5=777)).status_code == 200
    assert api.get(f"{URL}/vista/actualizado").status_code == 409
    v = api.get(f"{URL}/vista/papel").json()
    assert v["hojas"][0]["formulas"]["E5"] == "=SUM(B5:D5)" and v["hojas"][0]["filas"][4]["celdas"][4]["v"] == "777"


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


# Un Xubio de mentira, con los nombres y el comportamiento de la pantalla real del Libro Mayor:
# la ventana de filtros, la lista de cuentas que se abre al apretar «+» y Acciones → Exportar.
PANTALLA = """<b id='resaltarCompania'>Esba Florida SA</b><a id="FAFWebReportFiltersLink">Filtros</a>
<div class="barra" hidden><a href="#" class="TOOLBARBtnStandard agrupador" onclick="ver('.agrupadorAcciones')">Acciones</a>
<div class="agrupadorAcciones" hidden><a href="#" botonid="Exportar" onclick="ver('.lista')">Exportar</a></div>
<ul class="lista" hidden><li class="enabled" onclick="location='/mayor.xlsx'">Exportar a Excel</li><li class="enabled">Exportar a TXT...</li></ul></div>
<div id="FAFWebReportFilterPopupDiv">FECHAS
<div class="widget" name="wdg_p_CuentaReportCode"><input type="textbox"><a class="action" onmousedown="abrir()">+</a></div>
<div><a class="btnFilterAcep" onclick="aceptar()">Aceptar</a></div><div><a class="btnFilterCanc">Cancelar</a></div></div><div id="div_loading" hidden></div>
<script>
const uno = s => document.querySelector(s), ver = s => { uno(s).hidden = false; };
function abrir() {
  const d = document.createElement('div');
  d.className = 'fafselector panel';
  d.innerHTML = '<input type="checkbox" id="selectAll"><table>' + CUENTAS.map((c, n) => `<tr recordid="${n}" onclick="dar(this)"><td><input type="checkbox" onclick="this.checked = !this.checked"><div class="caption">${c}</div></td></tr>`).join('')
    + '</table><div class="botonera"><div onclick="cerrar()"><a>Aceptar</a></div></div>';
  document.body.appendChild(d);
}
const dar = f => { const c = f.querySelector('input'); c.checked = !c.checked; };
let marcadas = '';
function cerrar() {
  marcadas = [...document.querySelectorAll('tr[recordid]')].filter(f => f.querySelector('input').checked).map(f => f.textContent).join();
  uno('[name=wdg_p_CuentaReportCode] input').value = 'Sel. Múltiple'; uno('.fafselector').remove();
}
function aceptar() {
  const fechas = [...document.querySelectorAll('.widgetDate input')].map(i => i.value).join();
  uno('#FAFWebReportFilterPopupDiv').hidden = true;
  if (fechas === '01,11,2026,30,11,2026' && marcadas === 'Impuesto al Débito,Impuesto al Crédito') ver('.barra');
}
</script>""".replace("FECHAS", "".join(
    f'<div class="widget" name="wdg_p_{n}"><div class="widgetDate">' + "".join(f'<input type="textbox" name="{c}">' for c in ("day", "month", "year")) + "</div></div>"
    for n in ("FechaDesde", "FechaHasta")))
CUENTAS = ["Caja", "Impuesto al Débito", "IVA Crédito Fiscal", "Impuesto al Crédito", "Impuesto Ley Computable"]


# El cartel de cookies que sale tarde y tapa la pantalla, con la lista de cuentas ya abierta. Un clic
# del mouse afuera de la lista la cierra.
COOKIES = """<div id="onetrust-banner-sdk" hidden style="position:fixed;inset:0;z-index:99;background:#fff">
<button id="onetrust-accept-btn-handler" onclick="document.title='aceptadas'">Aceptar todas las cookies</button>
<button id="onetrust-reject-all-handler" onclick="uno('#onetrust-banner-sdk').hidden = true">Rechazarlas todas</button></div>
<script>const abrirLista = abrir; abrir = () => { abrirLista(); ver('#onetrust-banner-sdk'); };
document.addEventListener('mousedown', e => { const l = uno('.fafselector'); if (l && !l.contains(e.target) && !e.target.closest('.action')) l.remove(); });</script>"""


def _xubio_falso(monkeypatch, menu, cuentas=CUENTAS, excel=None, extra=""):
    from contextlib import contextmanager

    pytest.importorskip("playwright")
    from app.bots import navegador, xubio
    from playwright.sync_api import sync_playwright

    cuerpos = {
        "/NXV/inicio": f"<b id='resaltarCompania'>Otra SA</b><ul id='compania-lista'><li class='licomp'><a href='/NXV/Relogin?tenant=2'>Esba Florida SA</a></li></ul>{menu}",
        "/NXV/Relogin": f"<b id='resaltarCompania'>Esba Florida SA</b>{menu}",
        "/NXV/contabilidad/mayor": PANTALLA.replace("CUENTAS", json.dumps(cuentas)) + extra,
    }

    def contestar(ruta):
        camino = ruta.request.url.split("xubio.com", 1)[1].split("?")[0]
        if camino == "/mayor.xlsx":
            return ruta.fulfill(body=excel or mayor(), headers={"Content-Disposition": "attachment; filename=m.xlsx"})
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


@pytest.mark.parametrize("extra", ["", COOKIES], ids=["limpio", "con cartel de cookies"])
def test_el_bot_baja_el_mayor_de_esba_con_los_filtros(api, monkeypatch, extra):
    from app import procesos

    xubio = _xubio_falso(monkeypatch, "<a href='/NXV/contabilidad/mayor'>Libro Mayor</a>", extra=extra)
    p = procesos.Proceso(id="t", periodo=procesos.GENERAL, titulo="t")
    assert xubio.bajar_mayor(p, "2026-11") == {"movimientos": 5}  # y con el cartel: lo rechaza y sigue
    r = api.get(URL).json()
    assert r["archivos"]["mayor"] | {"cargado": "", "tamano": 0} == {"nombre": "libro mayor imp debito y credito noviembre 2026.xlsx", "origen": "Bot de Xubio", "cargado": "", "tamano": 0}


def _controlar(api, monkeypatch, excel):
    from app import procesos
    from app.bots import navegador

    xubio = _xubio_falso(monkeypatch, "<a href='/NXV/contabilidad/mayor'>Libro Mayor</a>", excel=excel)
    monkeypatch.setattr(navegador, "oculto", lambda: False)
    vistas = []

    def mirar(pagina, p):  # la persona: la ventana sigue en el Libro Mayor y el resultado ya se ve en la página
        vistas.append((pagina.url.rstrip("#"), p.resultado["en_cero"], p.registro[-1]["nivel"]))

    monkeypatch.setattr(xubio, "_esperar_a_la_persona", mirar)
    p = procesos.Proceso(id="t", periodo=procesos.GENERAL, titulo="t")
    antes = api.get(URL).json()["archivos"]
    r = xubio.controlar_asiento(p, "2026-11")
    assert [v[0] for v in vistas] == ["https://xubio.com/NXV/contabilidad/mayor"] and vistas[0][1:] == (r["en_cero"], "aviso")
    d = api.get(URL).json()
    assert d["archivos"] == antes  # el Libro Mayor cargado no cambia
    return r, d["asiento"], p.registro[-1]


def test_el_bot_controla_que_quedaron_en_cero_y_espera_en_esa_pantalla(api, monkeypatch):
    preparar(api)
    r, a, ultima = _controlar(api, monkeypatch, mayor([*MOVIMIENTOS, *HECHO], agrupado=True))
    assert r == {"en_cero": True} and ultima["nivel"] == "ok" and "quedaron en cero" in ultima["texto"]
    assert a["revision"]["respuesta"] == "si" and a["revision"]["por"] == "bot"
    assert [(c["debe"], c["haber"], c["saldo"]) for c in a["control"]["cuentas"]] == [(1100.5, 1100.5, 0), (220.25, 220.25, 0)]
    # Cambiar un archivo borra el control.
    assert subir(api, "mayor", mayor()).json()["asiento"]["control"] is None


def test_si_queda_saldo_el_bot_lo_dice_y_no_deja_pasar_a_arca(api, monkeypatch):
    preparar(api)
    api.put(f"{URL}/asiento", json={"respuesta": "si"})
    r, a, ultima = _controlar(api, monkeypatch, mayor([*MOVIMIENTOS, HECHO[0]], agrupado=True))
    assert r == {"en_cero": False, "estado": "con_pendientes"} and a["revision"]["respuesta"] == "no"
    assert "«Impuesto al crédito» 220,25" in ultima["texto"] and "al débito»" not in ultima["texto"]
    assert api.post(f"{URL}/bot/arca").status_code == 409


def test_con_una_duda_el_bot_no_contesta_por_la_persona(api):
    preparar(api)
    ajuste = [(f, c, "Ajuste", d, h) for f, c, _, d, h in HECHO]
    otro = ("21/11/2026", "Impuesto al débito", "BBVA Francés", 10, 0)
    cierra = ("30/11/2026", "Impuesto al débito", "RECLASIFICACION", 0, 10)
    for excel, duda in ((mayor([*MOVIMIENTOS, *HECHO]), "No se pudo leer el saldo"),
                        (mayor([*MOVIMIENTOS, *ajuste], agrupado=True), "no es el asiento"),
                        (mayor([*MOVIMIENTOS, otro, *HECHO, cierra], agrupado=True), "volvé a traerlo"),
                        (mayor([*MOVIMIENTOS[:3], HECHO[0]], agrupado=True), "«Impuesto al crédito» no tiene movimientos")):
        control = dc.controlar_asiento("2026-11", excel)
        assert control["en_cero"] is None and duda in " ".join(control["dudas"])
        assert api.get(URL).json()["asiento"]["revision"] is None


def test_si_no_puede_leer_el_excel_igual_deja_la_pantalla(api, monkeypatch):
    preparar(api)
    r, a, ultima = _controlar(api, monkeypatch, b"hola")
    assert r == {"en_cero": None, "estado": "con_pendientes"} and a["revision"] is None and "no pudo leer" in ultima["texto"]


def test_el_control_no_toca_lo_compensado_y_pide_credencial(api):
    assert "papeles" in api.post(f"{URL}/bot/asiento").json()["detail"]
    preparar(api)
    assert "credencial de Xubio" in api.post(f"{URL}/bot/asiento").json()["detail"]
    api.put(f"{URL}/asiento", json={"respuesta": "si"})
    api.put(f"{URL}/compensaciones/BBVA", json={"anticipo": "7", "numero": "1"})
    assert dc.controlar_asiento("2026-11", mayor(agrupado=True))["en_cero"] is False
    assert api.get(URL).json()["asiento"]["revision"]["respuesta"] == "si"


def test_la_espera_termina_cuando_cierran_chrome():
    pytest.importorskip("playwright")
    from app import procesos
    from app.bots import xubio
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True)
        pagina = chrome.new_page()
        pagina.evaluate("() => { setTimeout(() => window.close(), 1200); }")
        xubio._esperar_a_la_persona(pagina, procesos.Proceso(id="t", periodo=procesos.GENERAL, titulo="t"))
        assert pagina.is_closed()
        chrome.close()


def test_si_la_pantalla_no_es_la_esperada_frena_con_captura(api, monkeypatch):
    from app import procesos
    from app.bots.seguro import Frenado

    xubio = _xubio_falso(monkeypatch, "<a href='#'>Libro Mayor</a>")
    with pytest.raises(Frenado, match="captura"):
        xubio.bajar_mayor(procesos.Proceso(id="t", periodo=procesos.GENERAL, titulo="t"), "2026-11")
    assert not api.get(URL).json()["archivos"]


def test_si_hay_dos_cuentas_parecidas_no_elige(api, monkeypatch):
    from app import procesos
    from app.bots.seguro import Frenado

    xubio = _xubio_falso(monkeypatch, "<a href='/NXV/contabilidad/mayor'>Libro Mayor</a>",
                         ["Impuesto al Crédito", "Imp. débito Galicia", "Imp. débito Nación"])
    with pytest.raises(Frenado, match="«Impuesto al débito».*Imp. débito Galicia"):
        xubio.bajar_mayor(procesos.Proceso(id="t", periodo=procesos.GENERAL, titulo="t"), "2026-11")


def test_fechas_con_guiones_como_las_muestra_xubio(api):
    con_guiones = [(f.replace("/", "-"), *resto) for f, *resto in MOVIMIENTOS]
    assert len(dc.leer_mayor(mayor(con_guiones), "2026-11").movimientos) == 5


def test_excel_viejo_danado_no_rompe(api):
    r = subir(api, "mayor", dc.XLS + b"cualquier cosa")
    assert r.status_code == 422 and "dañado" in r.json()["detail"]


# Un ARCA de mentira: ingreso, buscador del portal, elegir a ESBA y el menú de Cuentas Tributarias.
PORTAL = """<input id='buscadorInput' onkeydown="if (event.key === 'Enter') window.open('https://sct.afip.gob.ar/inicio')">"""
ARCA = {
    "auth.afip.gob.ar/contribuyente_/login.xhtml": "<input id='F1:username'><button id='F1:btnSiguiente' onclick=\"document.getElementById('c').hidden=false\">Siguiente</button>"
        "<div id='c' hidden><input id='F1:password' type='password'><button id='F1:btnIngresar' onclick=\"location='https://portalcf.afip.gob.ar/portal'\">Ingresar</button></div>",
    "portalcf.afip.gob.ar/portal": PORTAL,
    "sct.afip.gob.ar/inicio": "<p>Elegí una persona para ingresar al servicio de Cuentas Tributarias</p><a href='/otra'>OTRA SA</a><a href='/esba'>ESBA FLORIDA S.A.</a>",
    "sct.afip.gob.ar/creditos": "<p>ESBA FLORIDA S.A. Selección de origen de la transacción</p><button onclick=\"document.title='tocado'\">Confirmar</button>"
        "<script>setTimeout(() => window.close(), 2500)</script>",
}
MENU = "<p>ESBA FLORIDA S.A. Sistema de Cuentas Tributarias</p><a href='#' onclick='s.hidden=false'>Transacciones</a><div id='s' hidden><a href='/creditos'>Utilización de Créditos Especiales</a></div>"


def _compensar(api, monkeypatch, menu):
    from contextlib import contextmanager

    pytest.importorskip("playwright")
    from app import cuenta, procesos
    from app.bots import arca, navegador
    from playwright.sync_api import sync_playwright

    paginas = {**ARCA, "sct.afip.gob.ar/esba": menu}

    @contextmanager
    def abrir():
        with sync_playwright() as pw:
            chrome = pw.chromium.launch(channel="chrome", headless=True)
            contexto = chrome.new_context()
            contexto.route("**/*", lambda r: r.fulfill(body="<meta charset='utf-8'>" + paginas.get(r.request.url.split("//")[1], ""), content_type="text/html"))
            yield contexto.new_page()
            chrome.close()

    monkeypatch.setattr(navegador, "abrir", abrir)
    monkeypatch.setattr(navegador, "oculto", lambda: False)
    monkeypatch.setattr(cuenta, "leer", lambda s: ("20000000001", "clave-de-prueba"))
    preparar(api)
    p = procesos.Proceso(id="t", periodo=procesos.GENERAL, titulo="t")
    return arca.compensar(p, "2026-11"), " ".join(x["texto"] for x in p.registro)


def test_el_bot_de_arca_llega_a_creditos_especiales_y_sigue_la_persona(api, monkeypatch):
    r, registro = _compensar(api, monkeypatch, MENU)
    assert r == {"llego": True}
    assert "Contribuyente: ESBA FLORIDA" in registro and "SANTANDER RIO 120,75 · BBVA 1.200,00" in registro
    assert "clave-de-prueba" not in registro
    assert not any(c["hecha"] for c in api.get(URL).json()["compensaciones"])  # solo se registra a mano


def test_si_arca_cambio_no_adivina_y_sigue_la_persona(api, monkeypatch):
    r, registro = _compensar(api, monkeypatch, "<p>ESBA FLORIDA S.A. Sistema de Cuentas Tributarias</p><a>Transacciones</a><script>setTimeout(() => window.close(), 20000)</script>")
    assert r == {"llego": False} and "no encontré Transacciones" in registro


def test_arca_se_abre_despues_de_confirmar_el_asiento(api):
    preparar(api)
    assert "en cero" in api.post(f"{URL}/bot/arca").json()["detail"]
    api.put(f"{URL}/asiento", json={"respuesta": "si"})
    assert "credencial de ARCA" in api.post(f"{URL}/bot/arca").json()["detail"]


def test_quitar_un_excel(api):
    preparar(api)
    assert api.put(f"{URL}/banco", json={"fila": 3, "banco": "BBVA"}).status_code == 200
    assert api.put(f"{URL}/asiento", json={"respuesta": "si"}).status_code == 200
    guardados = len(list((dc.CARPETA / "2026-11").glob("*.xlsx")))
    r = api.delete(f"{URL}/archivos/mayor").json()
    assert list(r["archivos"]) == ["papel"] and not r["listo"] and not r["movimientos"]
    assert api.delete(f"{URL}/archivos/mayor").status_code == 404
    # Al traerlo de nuevo no queda nada de lo anterior: ni el banco elegido a mano ni el OK del asiento.
    r = subir(api, "mayor", mayor()).json()
    assert r["listo"] and r["asiento"]["revision"] is None and not any(m["a_mano"] for m in r["movimientos"])
    assert list(api.delete(f"{URL}/archivos/papel").json()["archivos"]) == ["mayor"]
    assert api.delete(f"{URL}/archivos/mayor").json()["archivos"] == {}
    assert api.get("/api/debito-credito").json() == []  # un mes sin archivos no figura
    assert len(list((dc.CARPETA / "2026-11").glob("*.xlsx"))) == guardados + 1  # en la carpeta siguen todos


def test_no_se_quita_un_excel_con_compensaciones_hechas(api):
    preparar(api)
    api.put(f"{URL}/asiento", json={"respuesta": "si"})
    assert api.put(f"{URL}/compensaciones/BBVA", json={"anticipo": "7", "numero": "1"}).status_code == 200
    for cual in ("papel", "mayor"):
        assert api.delete(f"{URL}/archivos/{cual}").status_code == 409
    assert api.get(URL).json()["listo"]
