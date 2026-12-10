"""Trazabilidad: hash de cada carga, historial del padrón, cambios del TXT y versiones."""

import hashlib
from io import BytesIO

from fabrica import CUIT_CM, CUIT_LOCAL, CUIT_OTRO, nc, rp, txt
from openpyxl import load_workbook
from test_api import crear, subir


def test_la_carga_guarda_hash_tamano_usuario_y_el_original(api):
    url = crear(api)
    contenido = txt("RP", rp())
    r = api.put(f"{url}/archivos/RP", params={"nombre": "sap.txt"}, content=contenido)
    assert r.json()["sha256"] == hashlib.sha256(contenido).hexdigest()

    cargado = api.get(url).json()["archivos"]["P"]
    assert cargado["sha256"] == hashlib.sha256(contenido).hexdigest()
    assert cargado["tamanio"] == len(contenido) and cargado["usuario"]
    # El original se descarga tal cual, byte por byte.
    assert api.get(f"{url}/originales/{cargado['id']}").content == contenido
    assert api.get(f"{url}/originales/999").status_code == 404


def test_reporte_de_cambios_campo_por_campo(api):
    url = crear(api)
    subir(
        api, url, "RP",
        rp(inscripcion_ib="90112345678"),  # Convenio: el formato pide el CUIT
        rp(documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib="90012345678", nro_comprobante="5".zfill(16)),
    )
    cambios = api.get(f"{url}/cambios").json()
    por_linea = {(c["linea"], c["campo"]): c for c in cambios["filas"]}
    assert por_linea[1, "inscripcion_ib"] | {"motivo": ""} == {
        "archivo": "P", "linea": 1, "documento": CUIT_CM, "comprobante": "A 100001234", "campo": "inscripcion_ib",
        "original": "90112345678", "corregido": CUIT_CM, "motivo": ""}
    assert "Convenio Multilateral" in por_linea[1, "inscripcion_ib"]["motivo"]
    assert (por_linea[2, "situacion_ib"]["original"], por_linea[2, "situacion_ib"]["corregido"]) == ("1", "2")
    assert por_linea[2, "situacion_ib"]["motivo"].startswith("Regla del 900")
    assert api.get(f"{url}/cambios", params={"buscar": "A 5"}).json()["total"] == 2

    # La regla del 900 no pasa callada: queda un aviso para confirmarla.
    avisos = api.get(f"{url}/problemas", params={"buscar": CUIT_LOCAL}).json()["filas"]
    assert any("número de Convenio" in p["mensaje"] for p in avisos)

    # Aprobado por una persona: el motivo lo dice.
    api.put(f"/api/contribuyentes/{CUIT_LOCAL}", json={"situacion": "2", "fuente": "Padrón AGIP"})
    motivos = {c["motivo"] for c in api.get(f"{url}/cambios").json()["filas"] if c["documento"] == CUIT_LOCAL}
    assert len(motivos) == 1 and "Padrón aprobado" in motivos.pop()

    assert api.post(f"{url}/generar").status_code == 201
    salida = api.get(f"{url}/salidas").json()[0]
    revision = next(a for a in salida["archivos"] if a.startswith("Revision"))
    hoja = load_workbook(BytesIO(api.get(f"{url}/salidas/{salida['carpeta']}/{revision}").content))["Cambios en el TXT"]
    assert [c.value for c in hoja[1]][:7] == ["Archivo", "Línea", "CUIT", "Comprobante", "Campo", "Valor original", "Valor corregido"]
    assert hoja.max_row == 1 + len(api.get(f"{url}/cambios").json()["filas"])


def test_padron_aprobado_con_fuente_responsable_e_historial(api):
    url = crear(api)
    subir(api, url, "RP", rp(documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib="0" * 11))
    [c] = api.get("/api/contribuyentes").json()["filas"]
    assert c["verificado"] is None and c["situacion"] == "1" and c["inscripcion"] is None

    r = api.put(f"/api/contribuyentes/{CUIT_LOCAL}", json={
        "situacion": "1", "inscripcion": "1234567890", "fuente": "Consulta padrón AGIP",
        "motivo": "Constancia de inscripción", "consultado": "2026-11-02"})
    c = r.json()
    assert c["verificado"] and c["fuente"] == "Consulta padrón AGIP" and c["responsable"]
    assert c["consultado"].startswith("2026-11-02")

    historial = api.get(f"/api/contribuyentes/{CUIT_LOCAL}/historial").json()
    aprobacion = [h for h in historial if h["campo"] in ("inscripcion", "estado")]
    assert {(h["campo"], h["anterior"], h["nuevo"]) for h in aprobacion} == {
        ("inscripcion", None, "01234567890"), ("estado", "sin aprobar", "aprobado")}
    assert all(h["motivo"] == "Constancia de inscripción" and h["usuario"] for h in aprobacion)
    # Lo que vino del archivo también quedó registrado, con su fuente.
    assert any(h["campo"] == "situacion" and h["fuente"] == "Archivo mayor.txt" for h in historial)

    # Un archivo nuevo no pisa lo aprobado.
    subir(api, url, "RP", rp(documento=CUIT_LOCAL, situacion_ib="4", inscripcion_ib="0" * 11))
    [c] = api.get("/api/contribuyentes").json()["filas"]
    assert (c["situacion"], c["inscripcion"]) == ("1", "01234567890")
    assert api.get("/api/contribuyentes/30000000000/historial").status_code == 404


def test_inscripcion_generica_no_se_acepta(api):
    url = crear(api)
    subir(api, url, "RP", rp(documento=CUIT_LOCAL, situacion_ib="1", inscripcion_ib="0" * 11))
    r = api.put(f"/api/contribuyentes/{CUIT_LOCAL}", json={"situacion": "1", "inscripcion": "9001000000009"})
    assert r.status_code == 409 and "genérico" in r.json()["detail"]


def test_notas_de_credito_por_periodo(api):
    """Mismo mes y mes anterior se cruzan solas; las más viejas las decide una persona."""
    anterior, viejo = crear(api, 9), crear(api, 7)
    subir(api, viejo, "RP", rp(fecha="05/07/2026", nro_comprobante="1".zfill(16)))
    subir(api, anterior, "RP", rp(fecha="05/09/2026", nro_comprobante="2".zfill(16)))
    url = crear(api)
    subir(api, url, "RP", rp(nro_comprobante="3".zfill(16)))
    subir(
        api, url, "NC",
        nc(nro_nc="1".zfill(12), nro_comprobante="3".zfill(16)),
        nc(nro_nc="2".zfill(12), nro_comprobante="2".zfill(16), fecha="05/09/2026"),
        nc(nro_nc="3".zfill(12), nro_comprobante="1".zfill(16), fecha="05/07/2026"),
        nc(nro_nc="4".zfill(12), nro_comprobante="9".zfill(16), documento=CUIT_OTRO),  # sin factura
    )
    notas = {n["nro_nc"].lstrip("0"): n for n in api.get(f"{url}/notas").json()["filas"]}
    assert {k: (n["antiguedad"], n["estado"], n["incluida"]) for k, n in notas.items()} == {
        "1": ("mismo", "encontrada", True),
        "2": ("anterior", "encontrada", True),
        "3": ("antigua", "encontrada", None),
        "4": ("mismo", "no_encontrada", None),
    }
    assert notas["3"]["periodo_factura"] == "2026-07" and "e-ARCIBA puede no admitirla" in notas["3"]["detalle"]
    assert [n["nro_nc"].lstrip("0") for n in api.get(f"{url}/notas", params={"filtro": "antiguas"}).json()["filas"]] == ["3"]

    # Las especiales aparecen en Hallazgos con período de la factura y estado.
    hallazgos = api.get(f"{url}/problemas", params={"tipo": "nota"}).json()["filas"]
    assert {h["comprobante"] for h in hallazgos} == {"3", "4"}
    assert all("Pendiente" in h["mensaje"] for h in hallazgos)
    assert api.post(f"{url}/generar").status_code == 409

    decision = {"ids": [notas["3"]["id"], notas["4"]["id"]], "decision": "excluir", "nota": "No la admite"}
    api.post(f"{url}/notas/decision", json=decision)
    hallazgos = api.get(f"{url}/problemas", params={"tipo": "nota"}).json()["filas"]
    assert all("Resuelta: excluida (No la admite)" in h["mensaje"] for h in hallazgos)
    assert api.post(f"{url}/generar").status_code == 201


def test_cada_generacion_es_una_version_con_manifiesto(api):
    url = crear(api)
    subir(api, url, "RP", rp())
    primera = api.post(f"{url}/generar").json()
    assert primera["control"] == [] and primera["bloqueado"] is False

    # Aunque sea en el mismo segundo, otra carpeta: nunca se pisa la anterior.
    subir(api, url, "RP", rp(), rp(nro_comprobante="8".zfill(16)))
    segunda = api.post(f"{url}/generar").json()
    salidas = api.get(f"{url}/salidas").json()
    assert [s["carpeta"] for s in salidas] == [segunda["carpeta"], primera["carpeta"]]

    m = salidas[0]["manifiesto"]
    txt_rp = "ARCIBA_RP_2026-10.txt"
    assert "manifiesto.json" not in salidas[0]["archivos"]
    contenido = api.get(f"{url}/salidas/{segunda['carpeta']}/{txt_rp}").content
    assert m["archivos"][txt_rp] == {"sha256": hashlib.sha256(contenido).hexdigest(), "bytes": len(contenido), "registros": 2}
    assert m["anterior"] == primera["carpeta"] and m["diferencias"][txt_rp] == {"agregadas": 1, "quitadas": 0}
    assert m["originales"][-1]["sha256"] and m["usuario"] and m["bloqueado"] is False
