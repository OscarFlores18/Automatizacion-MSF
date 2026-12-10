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
    r = api.post(f"{url}/earciba/consultar-cuit", json={"ensayo": False})
    assert r.status_code == 409 and "cuenta miBA" in r.json()["detail"]
    monkeypatch.setattr(cuenta, "leer", lambda nombre: {"usuario": "prueba"})
    pedido = {}

    def iniciar(periodo, titulo, trabajo):
        monkeypatch.setattr(earciba_consulta, "consultar", lambda p, per, cuits, ensayo: pedido.update(cuits=cuits, ensayo=ensayo))
        trabajo(None)
        return procesos.Proceso(id="x", periodo=periodo, titulo=titulo)

    monkeypatch.setattr(procesos, "iniciar", iniciar)
    assert api.post(f"{url}/earciba/consultar-cuit", json={"ensayo": False}).status_code == 202
    assert [c["documento"] for c in pedido["cuits"]] == [CUIT_SIN_VERIFICAR] and pedido["ensayo"] is False


def _sin_navegador(monkeypatch, leer_cuit):
    """Reemplaza el navegador y las pantallas: queda el orden de lo que hace el bot."""
    from app.bots import earciba, miba, navegador, seguro

    hecho = []

    monkeypatch.setattr(navegador, "guardar_captura", lambda pagina, nombre: None)
    monkeypatch.setattr(miba, "ingresar", lambda pagina, p: None)
    monkeypatch.setattr(miba, "elegir_representado", lambda pagina, p: None)
    monkeypatch.setattr(earciba, "abrir", lambda pagina, p: None)
    monkeypatch.setattr(earciba, "leer", lambda pagina: [])

    class Pagina:
        def locator(self, selector):
            return selector

        def wait_for_timeout(self, ms):
            pass

    monkeypatch.setattr(earciba_consulta, "_buscar", lambda pagina, patron, *a, **k: {"id": "b", "texto": "Agregar", "disabled": False})
    monkeypatch.setattr(seguro, "clic", lambda el, permitido="", **k: hecho.append(f"clic {permitido}"))
    monkeypatch.setattr(earciba_consulta, "_campo", lambda pagina, etiqueta, valor: hecho.append(f"campo {valor}"))
    monkeypatch.setattr(earciba_consulta, "_clic", lambda pagina, patron, permitido: hecho.append(f"ir {patron.pattern[:12]}"))
    monkeypatch.setattr(earciba_consulta, "_buscar_cuit", leer_cuit)
    monkeypatch.setattr(earciba_consulta, "_eliminar_rp", lambda pagina, p: hecho.append("ELIMINAR R/P"))
    monkeypatch.setattr(earciba_consulta, "PAUSA", 0)
    monkeypatch.setattr(navegador, "abrir", lambda: _con(Pagina()))
    return hecho


def _con(valor):
    from contextlib import nullcontext

    return nullcontext(valor)


def test_siempre_elimina_retenciones_percepciones_al_final(api, monkeypatch):
    preparar(api)
    p = procesos.Proceso(id="t", periodo="2026-10", titulo="prueba")
    hecho = _sin_navegador(monkeypatch, lambda pagina, documento: ("IB", "101567004"))
    r = earciba_consulta.consultar(p, "2026-10", [{"documento": CUIT_SIN_VERIFICAR, "razon_social": "X"}], False)
    assert [c["en"] for c in r["corregidos"]] == ["IB"] and hecho[-1] == "ELIMINAR R/P"
    assert "campo manual" in hecho  # tipo de carga de datos: Manual

    # Aunque no pueda leer nada y frene, elimina igual.
    hecho = _sin_navegador(monkeypatch, lambda pagina, documento: (None, None))
    cuits = [{"documento": CUIT_SIN_VERIFICAR, "razon_social": "X"}] * 3
    try:
        earciba_consulta.consultar(p, "2026-10", cuits, False)
        raise AssertionError("tenía que frenar")
    except earciba_consulta.Frenado:
        pass
    assert hecho[-1] == "ELIMINAR R/P"

    # En el ensayo no agrega nada, así que no hay nada que eliminar.
    hecho = _sin_navegador(monkeypatch, lambda pagina, documento: ("IB", "1"))
    assert earciba_consulta.consultar(p, "2026-10", cuits, True)["ensayo"] and hecho == []
