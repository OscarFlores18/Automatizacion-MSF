from app import percepciones, cuenta
from fabrica import CUIT_CM, CUIT_LOCAL


def agip(api):
    return next(c for c in api.get("/api/credenciales").json() if c["sistema"] == "agip")


def test_sin_credenciales(api):
    lista = api.get("/api/credenciales").json()
    assert [c["sistema"] for c in lista] == ["agip", "arba", "arca", "xubio"]
    assert all(c["usuario"] is None and not c["tiene_clave"] for c in lista)
    assert cuenta.leer() is None


def test_guardar_nunca_devuelve_la_clave(api, llavero):
    r = api.put("/api/credenciales/agip", json={"usuario": "30-00000001-" + CUIT_CM[-1], "clave": "clave-de-prueba"})
    assert r.status_code == 200
    assert r.json()["usuario"] == CUIT_CM and r.json()["tiene_clave"]
    assert "clave-de-prueba" not in r.text and "clave-de-prueba" not in api.get("/api/credenciales").text
    assert cuenta.leer() == (CUIT_CM, "clave-de-prueba")


def test_agip_conserva_donde_se_guardaba(api, llavero):
    """La cuenta de AGIP cargada antes de que hubiera varias credenciales se sigue leyendo."""
    llavero.set_password(cuenta.SERVICIO, cuenta.USUARIO_CUIT, CUIT_CM)
    llavero.set_password(cuenta.SERVICIO, CUIT_CM, "vieja")
    assert agip(api)["tiene_clave"] and cuenta.leer("agip") == (CUIT_CM, "vieja")


def test_cada_sistema_por_separado(api, llavero):
    api.put("/api/credenciales/agip", json={"usuario": CUIT_CM, "clave": "a"})
    assert api.put("/api/credenciales/arba", json={"usuario": CUIT_LOCAL, "clave": "s"}).json()["usuario"] == CUIT_LOCAL
    assert cuenta.leer("agip") == (CUIT_CM, "a") and cuenta.leer("arba") == (CUIT_LOCAL, "s")
    api.delete("/api/credenciales/arba")
    assert cuenta.leer("arba") is None and cuenta.leer("agip") == (CUIT_CM, "a")
    assert api.put("/api/credenciales/sap", json={"usuario": "x", "clave": "s"}).status_code == 409  # SAP ya no va


def test_agip_entra_con_correo_o_cuil(api, llavero):
    """miBA acepta el CUIL o el correo de la cuenta."""
    r = api.put("/api/credenciales/agip", json={"usuario": " Persona@Ejemplo.com ", "clave": "c"})
    assert r.status_code == 200 and r.json()["usuario"] == "persona@ejemplo.com"
    assert r.json()["etiqueta_usuario"] == "CUIL o correo electrónico"
    assert cuenta.leer() == ("persona@ejemplo.com", "c")
    assert api.put("/api/credenciales/agip", json={"usuario": "persona@ejemplo", "clave": "c"}).status_code == 409
    assert api.put("/api/credenciales/agip", json={"usuario": "usuario.suelto", "clave": "c"}).status_code == 409


def test_cambiar_de_cuit_borra_la_clave_anterior(api, llavero):
    api.put("/api/credenciales/agip", json={"usuario": CUIT_CM, "clave": "uno"})
    api.put("/api/credenciales/agip", json={"usuario": CUIT_LOCAL, "clave": "dos"})
    assert cuenta.leer() == (CUIT_LOCAL, "dos")
    assert (cuenta.SERVICIO, CUIT_CM) not in llavero.claves


def test_datos_invalidos(api):
    assert api.put("/api/credenciales/agip", json={"usuario": "30000000000", "clave": "x"}).status_code == 409
    assert api.put("/api/credenciales/agip", json={"usuario": CUIT_CM, "clave": ""}).status_code == 409
    assert api.put("/api/credenciales/arba", json={"usuario": "  ", "clave": "x"}).status_code == 409
    assert api.put("/api/credenciales/otro", json={"usuario": "x", "clave": "x"}).status_code == 409
    assert agip(api)["usuario"] is None


def test_borrar(api, llavero):
    api.put("/api/credenciales/agip", json={"usuario": CUIT_CM, "clave": "x"})
    assert not api.delete("/api/credenciales/agip").json()["tiene_clave"]
    assert llavero.claves == {}
    assert api.delete("/api/credenciales/agip").status_code == 200  # dos veces no falla


def test_ajustes(api):
    base = {"pausa_agip_s": 3.0, "representado": "MATERIALES SAN FERNANDO", "navegador_oculto": False, "comparar_earciba": True, "cuit_agente_arba": "30709250538",
            "alicuotas_percepcion_arba": percepciones.ALICUOTAS_POR_DEFECTO, "columnas_mayor": {},
            "cliente_descuento_nc": "SUDAMERICANA", "empresa_debito_credito": "ESBA FLORIDA S.A."}
    assert api.get("/api/ajustes").json() == base
    assert api.put("/api/ajustes", json={"pausa_agip_s": 5}).json() == base | {"pausa_agip_s": 5.0}
    assert api.put("/api/ajustes", json={"representado": "  Empresa   SA "}).json()["representado"] == "Empresa SA"
    assert api.put("/api/ajustes", json={"navegador_oculto": True, "comparar_earciba": False}).json() == base | {
        "pausa_agip_s": 5.0, "representado": "Empresa SA", "navegador_oculto": True, "comparar_earciba": False}
    from app.bots import navegador
    assert navegador.oculto()
    assert api.put("/api/ajustes", json={"representado": " "}).json()["representado"] == "MATERIALES SAN FERNANDO"
    assert api.put("/api/ajustes", json={"pausa_agip_s": 0}).status_code == 422
