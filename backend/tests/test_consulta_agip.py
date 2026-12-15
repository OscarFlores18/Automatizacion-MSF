"""El bot que busca en AGIP los CUIT con categoría 1. Sin navegador: solo cómo lee y qué guarda."""

from test_depuracion import CUIT_SIN_VERIFICAR, preparar

from app import arciba, procesos
from app.bots import earciba_consulta
from app.bots.earciba_consulta import interpretar


def test_lo_que_figura_en_agip_pasa_a_categoria_y_codigo():
    assert interpretar("IB", "101567004") == ("IB", arciba.LOCAL, "101567004")
    assert interpretar("Contribuyente Local (IB)", "00101567004") == ("IB", arciba.LOCAL, "00101567004")
    assert interpretar("CM", "") == ("CM", arciba.CONVENIO, None)
    assert interpretar("Convenio Multilateral", None) == ("CM", arciba.CONVENIO, None)
    assert interpretar("RS", "") == ("RS", arciba.CONVENIO, None)
    assert interpretar("No inscripto", "") == ("NI", arciba.NO_INSCRIPTO, None)
    # Lo que no se entiende no se inventa: queda sin resolver.
    assert interpretar("", "123") is None
    assert interpretar("IB", "") is None
    assert interpretar("Algo raro", "123") is None


def test_lo_que_encuentra_el_bot_corrige_el_txt_final(api):
    url = preparar(api)
    earciba_consulta._guardar(CUIT_SIN_VERIFICAR, "IB", arciba.LOCAL, "101567004", "IB")
    fila = {f["documento"]: f for f in api.get(f"{url}/depuracion/txt-final").json()["filas"]}[CUIT_SIN_VERIFICAR]
    assert (fila["situacion"], fila["inscripcion"], fila["agip"], fila["estado"]) == ("1", "00101567004", "IB", "ok")
    assert api.get(f"{url}/depuracion/txt-final", params={"filtro": "agip"}).json()["total"] == 1
    earciba_consulta._guardar(CUIT_SIN_VERIFICAR, "CM", arciba.CONVENIO, None, "CM")
    fila = api.get(f"{url}/depuracion/txt-final", params={"filtro": "agip"}).json()["filas"][0]
    assert (fila["situacion"], fila["inscripcion"], fila["agip"]) == ("2", CUIT_SIN_VERIFICAR, "CM")


def test_el_bot_pide_la_cuenta_y_manda_los_cuit_de_los_1(api, monkeypatch):
    from app import cuenta

    url = preparar(api)
    r = api.post(f"{url}/earciba/consultar-cuit", json={})
    assert r.status_code == 409 and "cuenta miBA" in r.json()["detail"]
    monkeypatch.setattr(cuenta, "leer", lambda nombre: {"usuario": "prueba"})
    pedido = {}

    def iniciar(periodo, titulo, trabajo):
        monkeypatch.setattr(earciba_consulta, "consultar", lambda p, per, cuits, aunque=False: pedido.update(cuits=cuits, aunque=aunque))
        trabajo(None)
        return procesos.Proceso(id="x", periodo=periodo, titulo=titulo)

    monkeypatch.setattr(procesos, "iniciar", iniciar)
    assert api.post(f"{url}/earciba/consultar-cuit", json={}).status_code == 202
    assert [c["documento"] for c in pedido["cuits"]] == [CUIT_SIN_VERIFICAR] and pedido["aunque"] is False


def test_se_puede_volver_a_buscar_lo_que_ya_busco_el_bot(api, monkeypatch):
    from app import cuenta

    url = preparar(api)
    monkeypatch.setattr(cuenta, "leer", lambda nombre: {"usuario": "prueba"})
    pedidos = []

    def iniciar(periodo, titulo, trabajo):
        monkeypatch.setattr(earciba_consulta, "consultar", lambda p, per, cuits, aunque=False: pedidos.append([c["documento"] for c in cuits]))
        trabajo(None)
        return procesos.Proceso(id="x", periodo=periodo, titulo=titulo)

    monkeypatch.setattr(procesos, "iniciar", iniciar)
    buscar = lambda **k: api.post(f"{url}/earciba/consultar-cuit", json=k).status_code  # noqa: E731
    earciba_consulta._guardar(CUIT_SIN_VERIFICAR, "CM", arciba.CONVENIO, None, "CM")
    d = api.get(f"{url}/depuracion").json()
    assert d["a_verificar"] == [] and [v["documento"] for v in d["ya_buscados"]] == [CUIT_SIN_VERIFICAR]
    assert buscar() == 409  # no queda ninguno pendiente
    assert buscar(de_nuevo=True) == 202 and pedidos == [[CUIT_SIN_VERIFICAR]]
    # Lo que corrigió una persona no se pisa.
    api.put(f"/api/contribuyentes/{CUIT_SIN_VERIFICAR}", json={"situacion": "4", "inscripcion": None,
                                                              "fuente": "AGIP e-ARCIBA (consulta manual) · NI", "motivo": "x"})
    assert api.get(f"{url}/depuracion").json()["ya_buscados"] == [] and buscar(de_nuevo=True) == 409


E = earciba_consulta
ORIGINAL = {"id": 101, "nombre": "Original", "estado": E.PRESENTADA}
NUEVA = {"id": 104, "nombre": "Rectificativa 1", "estado": E.ABIERTA}
CARTEL = "¿Está seguro que desea eliminar la DDJJ 2026-Octubre Rectificativa 1?"


class Pagina:
    """e-ARCIBA de mentira: contesta cada consulta y anota qué botones se aprietan."""

    def __init__(self, ddjj=(ORIGINAL,), crea=True, leer=("IB", "101567004"), cartel=CARTEL, **seleccion):
        self.ddjj, self.crea, self.leer, self.cartel_eliminar = list(ddjj), crea, leer, cartel
        self.seleccion = {"id": 104, "estado": E.ABIERTA, "nombre": "Rectificativa 1", "anio": 2026, "mes": 10, "con_tilde": False, **seleccion}
        self.cartel, self.hecho, self.mouse = None, [], self

    def click(self, x, y):
        self.hecho.append("abrir R/P")

    def wait_for_timeout(self, ms):
        pass

    def locator(self, selector):
        return selector

    def apretar(self, cual):
        self.hecho.append(cual)
        if cual == "Guardar" and self.crea:
            self.ddjj.append(NUEVA)
        elif cual == "Eliminar":
            self.cartel = {"texto": self.cartel_eliminar, "botones": [{"id": "Si", "texto": "Si"}, {"id": "No", "texto": "No"}]}
        elif cual in ("Si", "No"):
            self.cartel = None
            if cual == "Si":
                self.ddjj.remove(NUEVA)

    def evaluate(self, script, a):
        if script == E._DDJJ:
            return list(self.ddjj)
        if script == E._BOTON:
            texto = {"btnAgrega": "Nueva DDJJ", "btnGraba": "Guardar", "btnDdjjEliminaTree": "Eliminar"}[a["selector"].split("#")[-1]]
            return {"id": texto, "texto": texto, "disabled": False}
        if script == E._COMPLETAR:
            return {**a, "importacion": False, "agente": "1", "valido": True}
        if script == E._CARTEL:
            return self.cartel
        if script == E._FILA_RP:
            return {"x": 1, "y": 1}
        if script == E._LEER_CUIT:
            return {"fin": True, "ing_brutos": self.leer[0], "nro": self.leer[1]}
        return self.seleccion if script == E._SELECCIONAR else True


def _consultar(monkeypatch, pagina, cuits=1, igual=True):
    from contextlib import nullcontext

    from app.bots import earciba, miba, navegador, seguro

    monkeypatch.setattr(navegador, "guardar_captura", lambda pagina, nombre: None)
    monkeypatch.setattr(navegador, "abrir", lambda: nullcontext(pagina))
    monkeypatch.setattr(miba, "ingresar", lambda pagina, p: None)
    monkeypatch.setattr(miba, "elegir_representado", lambda pagina, p: None)
    monkeypatch.setattr(earciba, "abrir", lambda pagina, p: None)
    monkeypatch.setattr(seguro, "clic", lambda el, *a, **k: pagina.apretar(el.lstrip("#")))
    monkeypatch.setattr(E, "PAUSA", 0)
    p = procesos.Proceso(id="t", periodo="2026-10", titulo="prueba")
    try:
        r = E.consultar(p, "2026-10", [{"documento": CUIT_SIN_VERIFICAR, "razon_social": "X"}] * cuits, igual)
    except E.Frenado as e:
        r = str(e)
    return r, " ".join(x["texto"] for x in p.registro if x["nivel"] == "error")


def test_agrega_consulta_y_elimina_solo_la_ddjj_nueva(api, monkeypatch):
    preparar(api)
    pagina = Pagina()
    r, errores = _consultar(monkeypatch, pagina)
    assert r["estado"] == "terminado" and r["ddjj"] == "Rectificativa 1" and [c["en"] for c in r["corregidos"]] == ["IB"]
    assert pagina.hecho == ["Nueva DDJJ", "Guardar", "abrir R/P", "Eliminar", "Si"]
    assert pagina.ddjj == [ORIGINAL] and not errores
    assert r["busqueda"] == {"hechos": 1, "total": 1, "documento": CUIT_SIN_VERIFICAR, "razon_social": "X"}


def test_si_la_lista_no_contesta_no_agrega_nada(api, monkeypatch):
    preparar(api)
    pagina = Pagina(ddjj=())
    contesta = pagina.evaluate
    pagina.evaluate = lambda script, a: False if script == E._RECARGAR else contesta(script, a)
    r, _ = _consultar(monkeypatch, pagina)
    assert "no contesta la lista" in r and not pagina.hecho


def test_elimina_la_nueva_aunque_no_pueda_leer(api, monkeypatch):
    preparar(api)
    pagina = Pagina(leer=(None, None))
    r, _ = _consultar(monkeypatch, pagina, cuits=3)
    assert "no pudo leer" in r and pagina.hecho[-2:] == ["Eliminar", "Si"] and pagina.ddjj == [ORIGINAL]


def test_no_elimina_si_no_es_seguro_que_sea_la_nueva(api, monkeypatch):
    preparar(api)
    # Quedó seleccionada otra, está presentada o tiene ✓: ni siquiera aprieta «Eliminar».
    for mal in ({"id": 101}, {"estado": E.PRESENTADA}, {"con_tilde": True}):
        pagina = Pagina(**mal)
        r, errores = _consultar(monkeypatch, pagina)
        assert "Eliminar" not in pagina.hecho and "IMPORTANTE" in errores and r["estado"] == "con_pendientes"
    # El cartel nombra a otra DDJJ: contesta «No».
    pagina = Pagina(cartel=CARTEL.replace("Rectificativa 1", "Original"))
    _, errores = _consultar(monkeypatch, pagina)
    assert pagina.hecho[-2:] == ["Eliminar", "No"] and "IMPORTANTE" in errores and ORIGINAL in pagina.ddjj


def test_cuando_no_agrega_nada(api, monkeypatch):
    preparar(api)
    # Ya hay una presentada y no se confirmó: frena con el texto que la pantalla reconoce.
    pagina = Pagina()
    r, _ = _consultar(monkeypatch, pagina, igual=False)
    assert r.startswith(E.YA_HAY_DDJJ) and pagina.hecho == []
    # Hay una sin presentar: no la toca, aunque se haya confirmado.
    pagina = Pagina(ddjj=[NUEVA, ORIGINAL])
    r, _ = _consultar(monkeypatch, pagina)
    assert "sin presentar" in r and pagina.hecho == []


def test_nueva_ddjj_solo_si_es_una_sola_y_esta_abierta():
    assert E.nueva_ddjj([ORIGINAL], [NUEVA, ORIGINAL]) == NUEVA
    assert E.nueva_ddjj([ORIGINAL], [ORIGINAL]) is None
    assert E.nueva_ddjj([], [NUEVA, ORIGINAL]) is None
    assert E.nueva_ddjj([ORIGINAL], [{**NUEVA, "estado": 0}, ORIGINAL]) is None
    assert E.nueva_ddjj([ORIGINAL], [{**NUEVA, "id": None}, ORIGINAL]) is None
