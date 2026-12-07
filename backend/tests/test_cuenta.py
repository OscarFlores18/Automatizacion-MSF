from app import cuenta
from fabrica import CUIT_CM, CUIT_LOCAL


def test_sin_cuenta(api):
    assert api.get("/api/cuenta").json() == {"cuit": None, "tiene_clave": False}
    assert cuenta.leer() is None


def test_guardar_nunca_devuelve_la_clave(api, llavero):
    r = api.put("/api/cuenta", json={"cuit": "30-00000001-" + CUIT_CM[-1], "clave": "clave-de-prueba"})
    assert r.status_code == 200
    assert r.json() == {"cuit": CUIT_CM, "tiene_clave": True}
    assert "clave-de-prueba" not in r.text and "clave-de-prueba" not in api.get("/api/cuenta").text
    assert cuenta.leer() == (CUIT_CM, "clave-de-prueba")


def test_cambiar_de_cuit_borra_la_clave_anterior(api, llavero):
    api.put("/api/cuenta", json={"cuit": CUIT_CM, "clave": "uno"})
    api.put("/api/cuenta", json={"cuit": CUIT_LOCAL, "clave": "dos"})
    assert cuenta.leer() == (CUIT_LOCAL, "dos")
    assert (cuenta.SERVICIO, CUIT_CM) not in llavero.claves


def test_datos_invalidos(api):
    assert api.put("/api/cuenta", json={"cuit": "30000000000", "clave": "x"}).status_code == 409
    assert api.put("/api/cuenta", json={"cuit": CUIT_CM, "clave": ""}).status_code == 409
    assert api.get("/api/cuenta").json()["cuit"] is None


def test_borrar(api, llavero):
    api.put("/api/cuenta", json={"cuit": CUIT_CM, "clave": "x"})
    assert api.delete("/api/cuenta").json() == {"cuit": None, "tiene_clave": False}
    assert llavero.claves == {}
    assert api.delete("/api/cuenta").status_code == 200  # dos veces no falla
