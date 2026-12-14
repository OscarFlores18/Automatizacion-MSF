import shutil
import threading
import time

import pytest
from app import procesos
from fabrica import CUIT_LOCAL, nc, rp, txt
from test_api import crear, subir


def esperar(api, hasta=5.0):
    """Hasta que el proceso deje de correr."""
    fin = time.monotonic() + hasta
    while time.monotonic() < fin:
        p = api.get("/api/proceso").json()
        if p and p["estado"] != "corriendo":
            return p
        time.sleep(0.05)
    raise AssertionError("el proceso no terminó")


@pytest.fixture(autouse=True)
def sin_proceso():
    from app.db import DATOS

    # La carpeta de datos de las pruebas es una sola: lo de otras pruebas no cuenta.
    for carpeta in ("salidas", "procesos"):
        shutil.rmtree(DATOS / carpeta, ignore_errors=True)
    procesos._actual = None
    yield
    p = procesos.cancelar()
    if p:
        time.sleep(0.1)
    procesos._actual = None


def test_procesar_genera_si_no_falta_nada(api):
    url = crear(api)
    subir(api, url, "RP", rp())
    r = api.post(f"{url}/procesar")
    assert r.status_code == 202 and r.json()["estado"] == "corriendo"
    p = esperar(api)
    assert p["estado"] == "terminado" and p["titulo"] == "Ejecución completa"
    estados = {e["nombre"]: e["estado"] for e in p["etapas"]}
    assert estados == {
        "Lectura de archivos": "ok",
        "Conciliación de notas de crédito": "omitida",
        "Clasificación de contribuyentes": "ok",
        "Generación y control del TXT": "ok",
        "Comparación con e-ARCIBA": "omitida",  # sin cuenta de AGIP
        "Importación y presentación": "bloqueada",  # nunca automática
    }
    assert p["resultado"]["carpeta"] == api.get(f"{url}/salidas").json()[0]["carpeta"]
    assert any("1 operación" in linea["texto"] for linea in p["registro"])
    assert api.get(f"{url}/procesos").json()[0]["id"] == p["id"]


def test_con_pendientes_no_genera_ni_inventa(api):
    url = crear(api)
    subir(api, url, "RP", rp(documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib="0" * 11))
    subir(api, url, "NC", nc(nro_comprobante="999".zfill(16)))
    p = esperar(api) if api.post(f"{url}/procesar").status_code == 202 else None
    assert p["estado"] == "con_pendientes"
    textos = " ".join(linea["texto"] for linea in p["registro"])
    assert "1 CUIT sin situación" in textos and "No se generan los archivos" in textos
    assert api.get(f"{url}/salidas").json() == []
    estados = [e["estado"] for e in p["etapas"]]
    assert estados == ["aviso", "aviso", "aviso", "bloqueada", "omitida", "bloqueada"]
    assert "no hay una regla aprobada" in p["etapas"][1]["detalle"]


def test_sin_archivos_es_error(api):
    url = crear(api)
    api.post(f"{url}/procesar")
    p = esperar(api)
    assert p["estado"] == "error" and "no hay archivos" in p["registro"][-1]["texto"]


def test_uno_a_la_vez_y_cancelar(api):
    url = crear(api)
    empezo = threading.Event()

    def lento(p):
        empezo.set()
        for i in range(100):
            p.avance("Consultando", i + 1, 100)
            p.esperar(0.05)

    procesos.iniciar("2026-10", "Lento", lento)
    assert empezo.wait(2)
    r = api.post(f"{url}/procesar")
    assert r.status_code == 409 and "Ya hay un proceso" in r.json()["detail"]

    api.post("/api/proceso/cancelar")
    p = esperar(api)
    assert p["estado"] == "cancelado" and p["actual"] < 100
    assert api.post(f"{url}/procesar").status_code == 202  # ya se puede otro
    esperar(api)


def test_al_abrir_marca_los_cortados(api):
    crear(api)
    p = procesos.Proceso(id="2026-12-01_100000_000000", periodo="2026-10", titulo="Viejo")
    procesos._guardar(p)
    procesos.marcar_cortados()
    [guardado] = api.get("/api/periodos/2026-10/procesos").json()
    assert guardado["estado"] == "cortado" and "se cerró" in guardado["registro"][-1]["texto"]


def test_sin_archivos_cierra_las_etapas(api):
    url = crear(api)
    api.post(f"{url}/procesar")
    p = esperar(api)
    assert [e["estado"] for e in p["etapas"]] == ["error"] + ["omitida"] * 5


def test_el_control_detecta_un_txt_tocado(api):
    from app import servicio
    from app.db import Sesion

    url = crear(api)
    subir(api, url, "RP", rp(), rp(nro_comprobante="100001235".zfill(16)))
    api.post(f"{url}/procesar", json={"comparar": False})
    p = esperar(api)
    assert p["estado"] == "terminado"
    carpeta = p["resultado"]["carpeta"]
    archivo = servicio.carpeta_salidas("2026-10") / carpeta / "ARCIBA_RP_2026-10.txt"
    with Sesion() as s:
        ev = servicio.evaluar(s, "2026-10")
        assert servicio.controlar_salida("2026-10", carpeta, ev) == []
        archivo.write_bytes(txt("RP", rp()))
        assert "tiene 1 líneas y tendría que tener 2" in servicio.controlar_salida("2026-10", carpeta, ev)[0]
        archivo.write_bytes(txt("RP", rp(), rp(nro_comprobante="100001235".zfill(16), total="0000000000099,00")))
        fallas = " ".join(servicio.controlar_salida("2026-10", carpeta, ev))
        assert "no coincide campo por campo" in fallas and "total" in fallas


def test_compara_con_earciba_sin_tocar_nada(api, llavero, monkeypatch):
    from app import cuenta
    from app.bots import earciba

    cuenta.guardar("agip", "prueba@ejemplo.com", "clave-inventada")
    leidas = []

    def consultar_falso(p):
        leidas.append(p.periodo)
        p.avance("Leer las declaraciones juradas", 4, 4)  # no cambia el avance de las etapas
        return {}

    ddjj = {"periodo": "2026-10", "secuencia": 0, "presentada": True, "operaciones": 1, "importe_operaciones": 25.0}
    monkeypatch.setattr(earciba, "consultar", consultar_falso)
    monkeypatch.setattr(earciba, "del_periodo", lambda _: (ddjj, "2026-12-09T10:00:00"))

    url = crear(api)
    subir(api, url, "RP", rp())
    api.post(f"{url}/procesar")
    p = esperar(api)
    assert leidas == ["2026-10"] and p["estado"] == "terminado"
    assert p["etapas"][4]["estado"] == "ok" and "coincide" in p["etapas"][4]["detalle"]

    ddjj["importe_operaciones"] = 30.0
    api.post(f"{url}/procesar")
    p = esperar(api)
    assert p["estado"] == "con_pendientes" and p["etapas"][4]["estado"] == "aviso"
    assert "$ 30,00" in p["etapas"][4]["detalle"] and "$ 25,00" in p["etapas"][4]["detalle"]


def test_si_earciba_falla_no_reintenta(api, monkeypatch):
    from app import cuenta, servicio
    from app.bots import earciba

    cuenta.guardar("agip", "prueba@ejemplo.com", "clave-inventada")
    llamadas = []

    def falla(p):
        llamadas.append(1)
        raise servicio.ErrorDeUso("miBA no dejó entrar.")

    monkeypatch.setattr(earciba, "consultar", falla)
    url = crear(api)
    subir(api, url, "RP", rp())
    api.post(f"{url}/procesar")
    p = esperar(api)
    assert llamadas == [1] and p["estado"] == "con_pendientes"
    assert p["etapas"][3]["estado"] == "ok"  # los archivos se generaron igual
    assert p["etapas"][4]["estado"] == "error" and "miBA no dejó entrar" in p["etapas"][4]["detalle"]


def test_ejecuciones_de_todos_los_periodos(api):
    for mes in (9, 10):
        url = crear(api, mes)
        subir(api, url, "RP", rp(fecha=f"05/{mes:02d}/2026"))
        api.post(f"{url}/procesar", json={"comparar": False})
        esperar(api)
    procesos.iniciar(procesos.GENERAL, "Probar", lambda p: None)
    esperar(api)
    lista = api.get("/api/ejecuciones").json()
    assert [e["periodo"] for e in lista] == ["2026-10", "2026-09"]


def test_detectar_el_mes_y_crear_el_periodo(api):
    r = api.post("/api/detectar-periodo", params={"tipo": "RP"}, content=txt("RP", rp(), rp(), rp(fecha="30/09/2026")))
    assert r.json() == {"lineas": 3, "periodo": "2026-10", "sin_fecha": 0,
                        "meses": [{"periodo": "2026-09", "lineas": 1}, {"periodo": "2026-10", "lineas": 2}]}
    r = api.post("/api/detectar-periodo", params={"tipo": "NC"}, content=txt("NC", nc()))
    assert r.json()["periodo"] == "2026-10"
    assert api.get("/api/periodos").json() == []  # detectar no guarda nada

    assert api.put("/api/periodos/2026-10").json() == {"id": "2026-10"}
    assert api.put("/api/periodos/2026-10").status_code == 200  # si ya existe, no pasa nada
    assert api.put("/api/periodos/2021-12").status_code == 409
    assert api.put("/api/periodos/2099-01").status_code == 409
    assert api.put("/api/periodos/2026-13").status_code == 409


def test_hallazgos_con_tipo_importe_y_recomendacion(api):
    url = crear(api)
    subir(api, url, "RP", rp(documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib="0" * 11), rp(fecha="30/09/2026"))
    r = api.get(f"{url}/problemas").json()
    assert r["por_nivel"] == {"error": 1, "aviso": 1} and r["por_tipo"] == {"contribuyente": 1, "fecha": 1}
    error = next(p for p in r["filas"] if p["nivel"] == "error")
    assert error["tipo"] == "contribuyente" and error["importe"] == "25.00" and error["comprobante"] == "A 100001234"
    assert "Contribuyentes" in error["recomendacion"]
    assert [p["tipo"] for p in api.get(f"{url}/problemas", params={"nivel": "aviso"}).json()["filas"]] == ["fecha"]
    assert api.get(f"{url}/problemas", params={"tipo": "importe"}).json()["total"] == 0
    assert api.get(f"{url}/problemas", params={"buscar": CUIT_LOCAL}).json()["total"] == 1


def test_conciliacion_busca_y_filtra(api):
    url = crear(api)
    subir(api, url, "RP", rp())
    subir(api, url, "NC", nc(), nc(nro_nc="78".zfill(12), nro_comprobante="999".zfill(16)))
    todas = api.get(f"{url}/notas").json()
    assert todas["total"] == 2 and todas["filas"][0]["razon_social"].startswith("CORRALÓN")
    assert api.get(f"{url}/notas", params={"filtro": "conciliadas"}).json()["total"] == 1
    assert api.get(f"{url}/notas", params={"filtro": "sin_conciliar"}).json()["total"] == 1
    assert api.get(f"{url}/notas", params={"buscar": "999"}).json()["total"] == 1


def test_detalle_de_una_ejecucion(api):
    url = crear(api)
    subir(api, url, "RP", rp())
    api.post(f"{url}/procesar", json={"comparar": False})
    p = esperar(api)
    detalle = api.get(f"/api/ejecuciones/{p['id']}").json()
    assert detalle["resultado"]["registros"] == 1 and detalle["resultado"]["errores"] == 0
    assert api.get("/api/ejecuciones/2026-01-01_000000_000000").status_code == 404
    assert api.get("/api/ejecuciones/..%2F..%2Fsecreto").status_code == 404


def test_evidencias_solo_png_de_la_carpeta(api):
    from app.bots import navegador

    shutil.rmtree(navegador.CAPTURAS, ignore_errors=True)  # las de otras pruebas no cuentan
    carpeta = navegador.CAPTURAS / "2026-12-09_100000"
    carpeta.mkdir(parents=True, exist_ok=True)
    (carpeta / "despues-del-ingreso.png").write_bytes(b"PNG-de-prueba")
    (carpeta / "despues-del-ingreso.html").write_text("<html>")
    lista = api.get("/api/evidencias").json()
    assert lista[0] == {"carpeta": "2026-12-09_100000", "archivo": "despues-del-ingreso.png",
                        "nombre": "despues del ingreso", "fecha": "2026-12-09T10:00:00"}
    assert api.get("/api/evidencias", params={"desde": "2026-12-10T00:00:00"}).json() == []
    assert api.get("/api/evidencias/2026-12-09_100000/despues-del-ingreso.png").status_code == 200
    assert api.get("/api/evidencias/2026-12-09_100000/despues-del-ingreso.html").status_code == 404


def test_cada_bot_avisa_a_que_seccion_pertenece(api, llavero, monkeypatch):
    """El avance se muestra solo en su sección: lo de ARCIBA no aparece en ARBA Percepciones."""
    from app import cuenta, procesos

    for sistema, usuario in (("arba", "20000000001"), ("xubio", "prueba@example.com"), ("agip", "prueba@example.com")):
        cuenta.guardar(sistema, usuario, "clave-de-prueba")
    monkeypatch.setattr(procesos.threading, "Thread", lambda **k: type("Hilo", (), {"start": lambda self: None})())
    esperado = {
        "/api/bots/arba/recorrer?periodo=2026101": "retenciones", "/api/bots/arba/percepciones?periodo=2026100": "percepciones",
        "/api/debito-credito/2026-10/bot/mayor": "debito-credito", "/api/bots/earciba/consultar": "arciba",
    }
    for url, seccion in esperado.items():
        monkeypatch.setattr(procesos, "_actual", None)
        r = api.post(url)
        assert r.status_code == 202, r.text
        assert r.json()["seccion"] == seccion
