import shutil
import threading
import time

import pytest
from app import procesos
from fabrica import CUIT_LOCAL, nc, rp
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
    assert p["estado"] == "terminado" and (p["actual"], p["total"]) == (3, 3)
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
