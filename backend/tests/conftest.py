import os
import tempfile

# Antes de importar la app: las pruebas nunca tocan los datos reales.
os.environ["ARCIBA_DATOS"] = tempfile.mkdtemp(prefix="arciba-pruebas-")
os.environ.pop("ARCIBA_DB", None)

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def api():
    from app import servicio
    from app.db import Base, engine
    from app.main import app

    Base.metadata.drop_all(engine)
    servicio._cache.clear()
    with TestClient(app, base_url="http://localhost") as cliente:
        yield cliente
