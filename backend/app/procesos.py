"""Procesos largos en segundo plano: uno a la vez, con avance, registro y cancelar.

Los bots no corren en paralelo: mientras hay un proceso corriendo, no se puede
empezar otro. Cada proceso queda guardado en datos/procesos/<período>/<inicio>.json
(el historial). Si la app se cierra a mitad de uno, al volver a abrir queda
marcado como «cortado»: lo ya hecho quedó guardado y se puede volver a procesar.
"""

from __future__ import annotations

import json
import re
import logging
import threading
import traceback
from collections.abc import Callable
from dataclasses import dataclass, field, fields
from datetime import datetime
from pathlib import Path

from .db import DATOS

CARPETA = DATOS / "procesos"
# Los procesos que no son de un período (p. ej. probar el ingreso a AGIP).
GENERAL = "general"
log = logging.getLogger("arciba.procesos")


class Ocupado(Exception):
    pass


class Cancelado(Exception):
    pass


def _ahora() -> str:
    return datetime.now().isoformat(timespec="seconds")


@dataclass
class Proceso:
    id: str
    periodo: str
    titulo: str
    # corriendo | terminado | con_pendientes | error | cancelado | cortado
    estado: str = "corriendo"
    # En qué pantalla se ve: arciba | retenciones | percepciones | debito-credito
    seccion: str = "arciba"
    paso: str = ""
    actual: int = 0
    total: int = 0
    registro: list[dict] = field(default_factory=list)
    inicio: str = field(default_factory=_ahora)
    fin: str | None = None
    resultado: dict = field(default_factory=dict)
    cancelar_pedido: bool = False
    # Las etapas de una ejecución completa: [{nombre, estado, detalle}]. Vacío en los demás procesos.
    # estado: pendiente | corriendo | ok | aviso | error | omitida | bloqueada
    etapas: list[dict] = field(default_factory=list)
    _evento: threading.Event = field(default_factory=threading.Event, repr=False)

    def anotar(self, texto: str, nivel: str = "info") -> None:
        """Una línea del registro: info, ok, aviso o error. «paso»: empieza un paso (agrupa a las que siguen)."""
        self.registro.append({"hora": _ahora(), "texto": texto, "nivel": nivel})
        _guardar(self)

    def avance(self, paso: str, actual: int, total: int) -> None:
        # Dentro de una ejecución por etapas, el avance lo marcan las etapas (un bot que corre
        # adentro de una etapa solo cambia el texto del paso).
        if not self.etapas:
            self.actual, self.total = actual, total
        self.paso = paso
        self.anotar(paso, "paso")

    def etapa(self, indice: int, estado: str, detalle: str = "") -> None:
        """Marca una etapa. Al empezarla, pasa a ser el paso actual; el detalle va al registro."""
        e = self.etapas[indice]
        e["estado"] = estado
        if detalle:
            e["detalle"] = detalle
        if estado == "corriendo":
            self.paso, self.actual, self.total = e["nombre"], indice + 1, len(self.etapas)
            self.anotar(e["nombre"], "paso")
        elif detalle:
            nivel = {"ok": "ok", "aviso": "aviso", "error": "error", "bloqueada": "aviso"}.get(estado, "info")
            self.anotar(detalle, nivel)
        else:
            _guardar(self)

    def seguir(self) -> None:
        """Entre paso y paso: si pidieron cancelar, se corta acá (lo hecho queda)."""
        if self._evento.is_set():
            raise Cancelado

    def esperar(self, segundos: float) -> None:
        """Una pausa que se corta enseguida si piden cancelar."""
        if self._evento.wait(segundos):
            raise Cancelado

    def a_dict(self) -> dict:
        datos = {f.name: getattr(self, f.name) for f in fields(self) if not f.name.startswith("_")}
        return json.loads(json.dumps(datos))  # una copia, para no leerlo a medio escribir


_candado = threading.Lock()
_actual: Proceso | None = None


def _archivo(p: Proceso):
    return CARPETA / p.periodo / f"{p.id}.json"


def _guardar(p: Proceso) -> None:
    archivo = _archivo(p)
    archivo.parent.mkdir(parents=True, exist_ok=True)
    archivo.write_text(json.dumps(p.a_dict(), ensure_ascii=False, indent=1), encoding="utf-8")


def iniciar(periodo: str, titulo: str, trabajo: Callable[[Proceso], dict | None], seccion: str = "arciba") -> Proceso:
    global _actual
    with _candado:
        if _actual and _actual.estado == "corriendo":
            raise Ocupado(f"Ya hay un proceso corriendo ({_actual.titulo}). Esperá a que termine o cancelalo.")
        _actual = Proceso(id=f"{datetime.now():%Y-%m-%d_%H%M%S_%f}", periodo=periodo, titulo=titulo, seccion=seccion)
        _actual.anotar(f"Empieza: {titulo}.")
        proceso = _actual
    threading.Thread(target=_correr, args=(proceso, trabajo), name=f"proceso-{periodo}", daemon=True).start()
    return proceso


def _correr(p: Proceso, trabajo: Callable[[Proceso], dict | None]) -> None:
    from .servicio import ErrorDeUso

    try:
        resultado = trabajo(p) or {}
        estado = resultado.pop("estado", "terminado")
        final = ("Terminado.", "ok") if estado == "terminado" else ("Terminado con pendientes.", "aviso")
        p.resultado = resultado
    except Cancelado:
        estado, final = "cancelado", ("Cancelado. Lo que ya estaba hecho quedó guardado.", "aviso")
    except ErrorDeUso as e:
        estado, final = "error", (str(e), "error")
    except Exception as e:
        log.exception("Falló el proceso %s", p.id)
        # Se anota el tipo de falla y en qué línea, nunca su texto: podría traer datos de la pantalla.
        propias = [t for t in traceback.extract_tb(e.__traceback__) if "app" in Path(t.filename).parts]
        donde = f"{Path(propias[-1].filename).name}:{propias[-1].lineno}" if propias else "?"
        estado, final = "error", (f"Algo falló y el programa no lo esperaba ({type(e).__name__} en {donde}). Probá de nuevo y, si sigue, pasá este mensaje.", "error")
    # Primero se cierran las etapas y después cambia el estado: quien mire el proceso
    # nunca lo ve terminado con una etapa todavía «corriendo».
    _cortar_etapas(p.etapas, "error" if estado == "error" else "omitida")
    p.fin = _ahora()
    p.estado = estado
    p.anotar(*final)


def _cortar_etapas(etapas: list[dict], como: str) -> None:
    """La etapa que corría queda como «como»; las que no llegaron a empezar, omitidas."""
    for e in etapas:
        if e["estado"] == "corriendo":
            e["estado"] = como
        elif e["estado"] == "pendiente":
            e["estado"] = "omitida"


def actual() -> Proceso | None:
    return _actual


def cancelar() -> Proceso | None:
    p = _actual
    if p and p.estado == "corriendo" and not p.cancelar_pedido:
        p.cancelar_pedido = True
        p._evento.set()
        p.anotar("Cancelando: termina lo que está haciendo y frena.", "aviso")
    return p


def historial(periodo: str) -> list[dict]:
    carpeta = CARPETA / periodo
    if not carpeta.is_dir():
        return []
    procesos = []
    for archivo in sorted(carpeta.glob("*.json"), reverse=True):
        try:
            procesos.append(json.loads(archivo.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
    return procesos


def ejecuciones(limite: int = 20) -> list[dict]:
    """Los últimos procesos de todos los períodos (sin los bots sueltos), del más nuevo al más viejo."""
    if not CARPETA.is_dir():
        return []
    archivos = sorted(
        (a for carpeta in CARPETA.iterdir() if carpeta.is_dir() and carpeta.name != GENERAL for a in carpeta.glob("*.json")),
        key=lambda a: a.stem,
        reverse=True,
    )
    lista = []
    for archivo in archivos[:limite]:
        try:
            lista.append(json.loads(archivo.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
    return lista


def buscar(proceso_id: str) -> dict | None:
    """Un proceso guardado, de cualquier período."""
    if not CARPETA.is_dir() or not re.fullmatch(r"\d{4}-\d{2}-\d{2}_\d{6}_\d{6}", proceso_id):
        return None
    for archivo in CARPETA.glob(f"*/{proceso_id}.json"):
        try:
            return json.loads(archivo.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
    return None


def marcar_cortados() -> None:
    """Al abrir la app: lo que figura corriendo se cortó al cerrarse la anterior."""
    if not CARPETA.is_dir():
        return
    for archivo in CARPETA.glob("*/*.json"):
        try:
            datos = json.loads(archivo.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if datos.get("estado") == "corriendo":
            datos["estado"] = "cortado"
            _cortar_etapas(datos.get("etapas", []), "error")
            datos["registro"].append({"hora": _ahora(), "texto": "Se cortó: la app se cerró a mitad del proceso. Lo ya hecho quedó guardado.", "nivel": "aviso"})
            archivo.write_text(json.dumps(datos, ensure_ascii=False, indent=1), encoding="utf-8")
