"""Los bots contra un miBA de mentira servido acá mismo: nunca contra el sitio real."""

import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

import pytest
from app import cuenta, procesos
from app.bots import seguro
from test_procesos import esperar

USUARIO, CLAVE = "persona@ejemplo.com", "clave-de-prueba"

PORTAL = """<button onclick="location.href='/login'">Iniciar sesión</button>"""
LOGIN = """<form method="post" action="/login">{error}{extra}
  <input placeholder="20123456789 / email@dominio.com" name="u"><input type="password" name="c">
  <button>Iniciar sesión</button></form>"""


MENU = """<h1>Portal del Contribuyente</h1><select id="cuit_representado" name="cuit_representado">
  <option value="20000000001">PERSONA DE PRUEBA [20-00000000-1]</option>
  <option value="30000000015">EMPRESA DE PRUEBA SA [30-00000001-5]</option></select>
  <button>Presentar DDJJ</button>
  <div id="aplicaciones"><a class="learn-more" href="#"><h5 class="titulo_servicio">Gestion-AR Agtes. de Recaudacion</h5><p>DDJJ a computar en e-Arciba</p></a>
  <a class="learn-more" href="/eArciba/#declaraciones-juradas" onclick="void(30000000015)"><h5 class="titulo_servicio">e-Arciba</h5></a></div>"""

# Un e-ARCIBA de mentira: solo el store «Ddjjs» que lee el bot (y un botón que no debe tocar).
DDJJ = [
    {"periodo": "2026-10", "secuencia": 0, "tipoDeclaracionDesc": "Original", "tipoEstadoDdjjDesc": "Presentada",
     "tipoEstadoDdjjId": 3, "fechaCreacion": "05/11/2026", "fechaPresentacion": "05/11/2026", "fechaVenc": "12/11/2026",
     "importado": True, "cuit": 30000000015, "firmante": {"mail": "no-guardar@ejemplo.com"},
     "liqImpuesto": {"totalOperaciones": {"cantidad": 2, "importe": 150.5}, "totalNotasCredito": {"cantidad": 0, "importe": 0},
                     "importeQueDeposita": 150.5}},
    {"periodo": "2026-11", "secuencia": 0, "tipoEstadoDdjjDesc": "En proceso", "tipoEstadoDdjjId": 1, "liqImpuesto": {}},
]
EARCIBA = """<button onclick="document.title='TOCADO'">Presentar</button><script>
window.Ext = {data: {StoreManager: {lookup: () => ({isLoading: () => false, getCount: () => %d, lastOptions: {},
  getRange: () => %s.map(d => ({data: d}))})}}};</script>""" % (len(DDJJ), __import__("json").dumps(DDJJ))


class MibaFalso(BaseHTTPRequestHandler):
    captcha = False
    caidas: dict = {}  # {ruta: cuántas veces contesta 500 antes de andar}
    ingresos = 0

    def _html(self, cuerpo, codigo=200):
        self.send_response(codigo)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(f"<html><head><title>Prueba</title></head><body>{cuerpo}</body></html>".encode())

    def do_GET(self):
        if MibaFalso.caidas.get(self.path, 0) > 0:
            MibaFalso.caidas[self.path] -= 1
            return self._html("Error", 500)
        if self.path == "/login":
            extra = "<iframe title='reCAPTCHA' src='about:blank'></iframe>" if MibaFalso.captcha else ""
            return self._html(LOGIN.format(error="", extra=extra))
        if self.path.startswith("/eArciba/"):
            return self._html(EARCIBA)
        if self.path in ("/adentro", "/menu_principal.php"):
            return self._html(MENU)
        return self._html(PORTAL)

    def do_POST(self):
        MibaFalso.ingresos += 1
        datos = parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        if datos.get("u") == [USUARIO] and datos.get("c") == [CLAVE]:
            self.send_response(303)
            self.send_header("Location", "/menu_principal.php")
            self.end_headers()
        else:
            self._html(LOGIN.format(error="<div class='alert-error'>Usuario o contraseña incorrectos.</div>", extra=""))

    def log_message(self, *_):
        pass


@pytest.fixture
def miba(monkeypatch):
    pytest.importorskip("playwright")
    from app.bots import miba as modulo

    servidor = ThreadingHTTPServer(("127.0.0.1", 0), MibaFalso)
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{servidor.server_port}"
    monkeypatch.setattr(modulo, "PORTAL", base + "/")
    monkeypatch.setattr(modulo, "LOGIN", "/login")
    monkeypatch.setattr(modulo, "ESPERA_PERSONA", 3)
    monkeypatch.setenv("ARCIBA_BOT_OCULTO", "1")
    monkeypatch.setattr(modulo, "PAUSA_REINTENTO", 0)
    MibaFalso.captcha, MibaFalso.caidas, MibaFalso.ingresos = False, {}, 0
    procesos._actual = None
    yield modulo
    servidor.shutdown()


def probar(api):
    r = api.post("/api/bots/agip/probar")
    assert r.status_code == 202, r.text
    return esperar(api, hasta=60)


def test_sin_cuenta_no_arranca(api):
    assert api.post("/api/bots/agip/probar").status_code == 409


def test_entra_con_la_cuenta_y_guarda_captura(api, miba):
    cuenta.guardar("agip", USUARIO, CLAVE)
    api.put("/api/ajustes", json={"representado": "30-00000001-5"})
    p = probar(api)
    assert p["estado"] == "terminado", p["registro"]
    assert p["resultado"]["pagina"] == "Prueba"
    textos = " ".join(linea["texto"] for linea in p["registro"])
    assert "Sesión iniciada" in textos and CLAVE not in textos  # la clave nunca se anota
    assert "Opera por EMPRESA DE PRUEBA SA" in textos
    # La lista queda para elegir en Configuración.
    assert api.get("/api/representados").json()["opciones"] == [
        {"cuit": "20000000001", "nombre": "PERSONA DE PRUEBA"}, {"cuit": "30000000015", "nombre": "EMPRESA DE PRUEBA SA"}]
    assert api.get("/api/bots/procesos").json()[0]["id"] == p["id"]


def test_por_defecto_materiales_san_fernando(api, miba):
    cuenta.guardar("agip", USUARIO, CLAVE)
    p = probar(api)  # el sitio de prueba no la tiene: frena y dice cuáles hay
    assert p["estado"] == "error" and "«MATERIALES SAN FERNANDO» coincide con ninguna" in p["registro"][-1]["texto"]
    assert len(api.get("/api/representados").json()["opciones"]) == 2


def test_representado_sin_elegir_o_que_no_esta(api, miba):
    cuenta.guardar("agip", USUARIO, CLAVE)
    api.put("/api/ajustes", json={"representado": ""})
    p = probar(api)
    assert p["estado"] == "error" and "EMPRESA DE PRUEBA SA" in p["registro"][-1]["texto"]
    api.put("/api/ajustes", json={"representado": "otra empresa"})
    p = probar(api)
    assert p["estado"] == "error" and "ninguna opción" in p["registro"][-1]["texto"]
    api.put("/api/ajustes", json={"representado": "empresa de prueba"})
    assert probar(api)["estado"] == "terminado"


def test_clave_mal_frena_con_el_mensaje(api, miba):
    cuenta.guardar("agip", USUARIO, "otra")
    p = probar(api)
    assert p["estado"] == "error"
    assert "Usuario o contraseña incorrectos" in p["registro"][-1]["texto"]


def test_si_agip_falla_reintenta_sin_repetir_la_clave(api, miba):
    cuenta.guardar("agip", USUARIO, CLAVE)
    api.put("/api/ajustes", json={"representado": "EMPRESA DE PRUEBA"})
    MibaFalso.caidas = {"/": 2, "/menu_principal.php": 1}
    p = probar(api)
    assert p["estado"] == "terminado", p["registro"]
    textos = " ".join(linea["texto"] for linea in p["registro"])
    assert "Pruebo de nuevo (3 de 4)" in textos and "al elegir la empresa" in textos
    assert MibaFalso.ingresos == 1


def test_si_fallan_los_servicios_los_vuelve_a_pedir_sin_recargar(api, miba, monkeypatch):
    cuenta.guardar("agip", USUARIO, CLAVE)
    api.put("/api/ajustes", json={"representado": "EMPRESA DE PRUEBA"})
    monkeypatch.setitem(globals(), "MENU", MENU + """<script>
      const caja = document.querySelector('#aplicaciones'), bien = caja.innerHTML; let n = 0;
      caja.innerHTML = '<a onclick="void(20000000001)">de la otra</a>';
      document.querySelector('select').onchange = () => { caja.innerHTML = n++ ? bien : 'Ha ocurrido un error.'; };</script>""")
    p = probar(api)
    assert p["estado"] == "terminado", p["registro"]
    assert "Pruebo de nuevo" not in " ".join(linea["texto"] for linea in p["registro"])


def test_si_agip_no_se_recupera_lo_dice(api, miba):
    cuenta.guardar("agip", USUARIO, CLAVE)
    MibaFalso.caidas = {"/": 99}
    p = probar(api)
    assert p["estado"] == "error" and "AGIP no responde bien" in p["registro"][-1]["texto"]
    assert MibaFalso.ingresos == 0


def test_captcha_sin_ventana_frena(api, miba):
    cuenta.guardar("agip", USUARIO, CLAVE)
    MibaFalso.captcha = True
    p = probar(api)
    assert p["estado"] == "error" and "captcha" in p["registro"][-1]["texto"]


def test_consultar_earciba_solo_lee(api, miba):
    from app.bots import earciba

    cuenta.guardar("agip", USUARIO, CLAVE)
    api.put("/api/ajustes", json={"representado": "EMPRESA DE PRUEBA"})
    api.post("/api/periodos", json={"anio": 2026, "mes": 10})
    r = api.post("/api/bots/earciba/consultar")
    assert r.status_code == 202, r.text
    p = esperar(api, hasta=60)
    assert p["estado"] == "terminado", p["registro"]
    assert "No se tocó nada en e-ARCIBA" in p["registro"][-2]["texto"]

    guardado = earciba.ARCHIVO.read_text(encoding="utf-8")
    assert "no-guardar@ejemplo.com" not in guardado and "30000000015" not in guardado  # ni firmante ni CUIT
    datos = api.get("/api/periodos/2026-10/earciba").json()
    assert datos["ddjj"]["estado"] == "Presentada" and datos["ddjj"]["operaciones"] == 2
    assert datos["ddjj"]["importe_operaciones"] == 150.5 and datos["ddjj"]["fecha_presentacion"] == "05/11/2026"
    assert datos["nuestro"]["operaciones"] == 0 and datos["consultado"]


@pytest.mark.parametrize("texto", ["Presentar DDJJ", "Confirmar", "Enviar", "Firmar", "Pagar", "Generar VEP", "Cerrar DJ", "Rectificar"])
def test_botones_prohibidos(texto):
    assert seguro.prohibido(texto)


@pytest.mark.parametrize("texto", ["Iniciar sesión", "Importar", "Buscar", "Ver detalle", "Página siguiente"])
def test_botones_permitidos(texto):
    assert not seguro.prohibido(texto)
