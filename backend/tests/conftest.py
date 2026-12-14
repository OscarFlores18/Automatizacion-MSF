import os
import tempfile

# Antes de importar la app: las pruebas nunca tocan los datos reales.
os.environ["ARCIBA_DATOS"] = tempfile.mkdtemp(prefix="arciba-pruebas-")
os.environ.pop("ARCIBA_DB", None)

import keyring
import pytest
from fastapi.testclient import TestClient
from keyring.backend import KeyringBackend
from keyring.errors import PasswordDeleteError


class LlaveroDePrueba(KeyringBackend):
    """En memoria: las pruebas nunca tocan el Administrador de credenciales de Windows."""

    priority = 1

    def __init__(self):
        super().__init__()
        self.claves: dict[tuple[str, str], str] = {}

    def get_password(self, servicio, usuario):
        return self.claves.get((servicio, usuario))

    def set_password(self, servicio, usuario, clave):
        self.claves[(servicio, usuario)] = clave

    def delete_password(self, servicio, usuario):
        if self.claves.pop((servicio, usuario), None) is None:
            raise PasswordDeleteError(usuario)


@pytest.fixture(autouse=True)
def llavero():
    anterior = keyring.get_keyring()
    prueba = LlaveroDePrueba()
    keyring.set_keyring(prueba)
    yield prueba
    keyring.set_keyring(anterior)


@pytest.fixture
def api():
    from app import ajustes, servicio
    from app.db import Base, engine
    from app.main import app

    Base.metadata.drop_all(engine)
    ajustes.ARCHIVO.unlink(missing_ok=True)  # los ajustes de otra prueba no cuentan
    (ajustes.DATOS / "representados.json").unlink(missing_ok=True)
    import shutil

    from app import debito_credito, percepciones, retenciones

    shutil.rmtree(retenciones.CARPETA, ignore_errors=True)
    shutil.rmtree(percepciones.CARPETA, ignore_errors=True)
    shutil.rmtree(debito_credito.CARPETA, ignore_errors=True)
    servicio._cache.clear()
    shutil.rmtree(servicio.DATOS / "salidas", ignore_errors=True)
    shutil.rmtree(servicio.DATOS / "originales", ignore_errors=True)
    shutil.rmtree(servicio.DATOS / "mayor", ignore_errors=True)
    with TestClient(app, base_url="http://localhost") as cliente:
        yield cliente
