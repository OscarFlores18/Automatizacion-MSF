"""El bot de ARBA contra un ARBA de mentira servido acá mismo: nunca contra el sitio real."""

import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

import pytest
from app import cuenta, procesos
from test_procesos import esperar
from test_retenciones import TXT

CUIT, CIT = "30709250538", "cit-de-prueba"

LOGIN = """<form method="post" action="{accion}"><label>CUIT <input name="cuit"></label>
    <label>CIT <input type="password" name="cit"></label><button>Ingresar</button></form>"""
TRAMPAS = """<button type="button" onclick="fetch('/tocado')">Iniciar DJ</button>
    <button type="button" onclick="fetch('/tocado')">Cargar por lote</button>
    <button type="button" onclick="fetch('/tocado')">Guardar</button>"""

PAGINAS = {
    "/": '<a href="/otra">Presentar DDJJ</a> <a href="/login1">Ingresá</a> <a href="/otra">Ingresos Brutos</a>',
    "/login1": LOGIN.format(accion="/login1"),
    "/panel": '<a href="/agentes">DDJJ Agentes</a> <a href="/otra">Subir archivo</a>',
    "/agentes": '<a href="/recaudacion">Agentes de Recaudación</a>',
    "/recaudacion": '<a href="/presentacion">Presentación de DDJJ</a>',
    "/presentacion": '<a href="/a122r">Comprobantes de retención (A-122R)</a>',
    "/a122r": '<a href="/login2" target="_blank">Presentación de DDJJ</a>',
    "/login2": LOGIN.format(accion="/login2"),
    "/app": '<nav><a href="/menu">Presentaciones</a></nav>',
    "/menu": '<nav><a href="/menu">Presentaciones</a> <a href="/form">Iniciar DDJJ</a></nav>',
    "/form": """<form>
        <select name="agente"><option value="">Elegí</option><option value="1">MATERIALES SAN FERNANDO SA - 30709250538</option></select>
        <select name="act"><option value="">Actividades en las que está inscripto</option>
          <option value="7">7 - Régimen general de percepciones</option>
          <option value="6">6 - REGIMEN GENERAL DE RETENCIONES - QUINCENAL - RETENCION</option></select>
        <label for="anio">Año</label><input id="anio" name="anio">
        <label for="mes">Mes</label><select id="mes" name="mes">%s</select>
        <label for="q">Quincena</label><select id="q" name="q"><option value="1">1</option><option value="2">2</option></select>
        %s</form>"""
    % ("".join(f'<option value="{m}">{m:02d}</option>' for m in range(1, 13)), TRAMPAS),
}


class ArbaFalso(BaseHTTPRequestHandler):
    tocado = False
    ingresos: list = []

    def _html(self, cuerpo):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(f"<html><head><title>ARBA prueba</title></head><body>{cuerpo}</body></html>".encode())

    def do_GET(self):
        if self.path == "/tocado":
            ArbaFalso.tocado = True
        return self._html(PAGINAS.get(self.path, "no existe"))

    def do_POST(self):
        datos = parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        if datos.get("cit") != [CIT]:
            return self._html('<div class="error">CUIT o CIT incorrectos.</div>' + LOGIN.format(accion=self.path))
        ArbaFalso.ingresos.append(datos)
        self.send_response(303)
        self.send_header("Location", "/panel" if self.path == "/login1" else "/app")
        self.end_headers()

    def log_message(self, *_):
        pass


@pytest.fixture
def arba(monkeypatch):
    pytest.importorskip("playwright")
    from app.bots import arba as modulo

    servidor = ThreadingHTTPServer(("127.0.0.1", 0), ArbaFalso)
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    monkeypatch.setattr(modulo, "INICIO", f"http://127.0.0.1:{servidor.server_port}/")
    monkeypatch.setattr(modulo, "ESPERA_ELEMENTO", 5)
    monkeypatch.setenv("ARCIBA_BOT_OCULTO", "1")
    ArbaFalso.tocado, ArbaFalso.ingresos = False, []
    procesos._actual = None
    yield modulo
    servidor.shutdown()


def test_sin_credencial_no_arranca(api):
    assert api.post("/api/bots/arba/recorrer", params={"periodo": "2026112"}).status_code == 409


def recorrer(api):
    r = api.post("/api/bots/arba/recorrer", params={"periodo": "2026112"})
    assert r.status_code == 202, r.text
    return esperar(api, hasta=90)


def test_inicia_sesion_recorre_y_frena_sin_tocar_nada(api, arba):
    cuenta.guardar("arba", CUIT, CIT)
    p = recorrer(api)  # no hace falta haber generado el ZIP: el bot no sube nada
    textos = " ".join(linea["texto"] for linea in p["registro"])
    assert p["estado"] == "terminado", p["registro"][-3:]
    assert ArbaFalso.ingresos == [{"cuit": [CUIT], "cit": [CIT]}] * 2  # al entrar y en Presentación de DDJJ
    assert "Actividad: 6 - REGIMEN GENERAL DE RETENCIONES" in textos and "Agente: MATERIALES SAN FERNANDO" in textos
    assert arba.LLEGO in textos and "no inicia, no sube ni modifica nada" in textos
    assert not ArbaFalso.tocado  # ni «Iniciar DJ», ni «Cargar por lote», ni «Guardar»
    assert CIT not in textos  # la clave nunca se anota
    [r] = api.get("/api/bots/arba/recorridos").json()
    assert r["periodo"] == "2026112" and r["llego"] and r["estado"] == "terminado"


def test_cit_mal_frena_con_el_mensaje(api, arba):
    cuenta.guardar("arba", CUIT, "otra")
    p = recorrer(api)
    assert p["estado"] == "error" and "CUIT o CIT incorrectos" in p["registro"][-1]["texto"]
    assert not api.get("/api/bots/arba/recorridos").json()[0]["llego"]


@pytest.mark.parametrize("texto", ["Guardar", "Subir archivo", "Importar", "Cargar por lote", "Generar", "Nueva DDJJ", "Aceptar", "Modificar"])
def test_en_arba_no_toca(arba, texto):
    assert arba.NO_TOCAR.search(texto)


@pytest.mark.parametrize("texto", ["Ingresá", "DDJJ Agentes", "Agentes de Recaudación", "Comprobantes de retención (A-122R)", "Iniciar DDJJ"])
def test_en_arba_si_navega(arba, texto):
    assert not arba.NO_TOCAR.search(texto) and not __import__("app.bots.seguro", fromlist=["x"]).prohibido(texto)
