"""Procesos largos en segundo plano: uno a la vez, con avance, registro y cancelar.

Los bots no corren en paralelo: mientras hay un proceso corriendo, no se puede
empezar otro. Cada proceso queda guardado en datos/procesos/<período>/<inicio>.json
(el historial). Si la app se cierra a mitad de uno, al volver a abrir queda
marcado como «cortado»: lo ya hecho quedó guardado y se puede volver a procesar.
"""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass, field, fields
from datetime import datetime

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
    paso: str = ""
    actual: int = 0
    total: int = 0
    registro: list[dict] = field(default_factory=list)
    inicio: str = field(default_factory=_ahora)
    fin: str | None = None
    resultado: dict = field(default_factory=dict)
    cancelar_pedido: bool = False
    _evento: threading.Event = field(default_factory=threading.Event, repr=False)

    def anotar(self, texto: str, nivel: str = "info") -> None:
        """Una línea del registro: info, ok, aviso o error."""
        self.registro.append({"hora": _ahora(), "texto": texto, "nivel": nivel})
        _guardar(self)

    def avance(self, paso: str, actual: int, total: int) -> None:
        self.paso, self.actual, self.total = paso, actual, total
        self.anotar(paso)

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


def iniciar(periodo: str, titulo: str, trabajo: Callable[[Proceso], dict | None]) -> Proceso:
    global _actual
    with _candado:
        if _actual and _actual.estado == "corriendo":
            raise Ocupado(f"Ya hay un proceso corriendo ({_actual.titulo}). Esperá a que termine o cancelalo.")
        _actual = Proceso(id=f"{datetime.now():%Y-%m-%d_%H%M%S_%f}", periodo=periodo, titulo=titulo)
        _actual.anotar(f"Empieza: {titulo}.")
        proceso = _actual
    threading.Thread(target=_correr, args=(proceso, trabajo), name=f"proceso-{periodo}", daemon=True).start()
    return proceso


def _correr(p: Proceso, trabajo: Callable[[Proceso], dict | None]) -> None:
    from .servicio import ErrorDeUso

    try:
        p.resultado = trabajo(p) or {}
        p.estado = p.resultado.pop("estado", "terminado")
        p.anotar("Terminado." if p.estado == "terminado" else "Terminado con pendientes.", "ok" if p.estado == "terminado" else "aviso")
    except Cancelado:
        p.estado = "cancelado"
        p.anotar("Cancelado. Lo que ya estaba hecho quedó guardado.", "aviso")
    except ErrorDeUso as e:
        p.estado = "error"
        p.anotar(str(e), "error")
    except Exception:
        log.exception("Falló el proceso %s", p.id)
        p.estado = "error"
        p.anotar("Algo falló. Probá de nuevo y, si sigue, mirá la ventana del backend.", "error")
    finally:
        p.fin = _ahora()
        _guardar(p)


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
            datos["registro"].append({"hora": _ahora(), "texto": "Se cortó: la app se cerró a mitad del proceso. Lo ya hecho quedó guardado.", "nivel": "aviso"})
            archivo.write_text(json.dumps(datos, ensure_ascii=False, indent=1), encoding="utf-8")


# --- Procesar un período -------------------------------------------------------------------


def procesar(p: Proceso) -> dict:
    """Etapa 1 y 2: revisar los archivos, completar los CUIT y generar el Excel y el TXT."""
    from . import servicio
    from .db import Sesion

    with Sesion() as s:
        p.avance("Revisar los archivos del período", 1, 3)
        ev = servicio.evaluar(s, p.periodo)
        if not ev.operaciones and not ev.notas:
            raise servicio.ErrorDeUso("Todavía no hay archivos cargados en este período.")
        p.anotar(f"{len(ev.operaciones)} {'operación' if len(ev.operaciones) == 1 else 'operaciones'} y {len(ev.notas)} {'nota' if len(ev.notas) == 1 else 'notas'} de crédito.")
        if ev.errores:
            p.anotar(f"{ev.errores} {'error' if ev.errores == 1 else 'errores'} en los datos.", "error")
        if ev.pendientes:
            p.anotar(f"{ev.pendientes} {'nota' if ev.pendientes == 1 else 'notas'} de crédito por decidir.", "aviso")
        p.seguir()

        p.avance("Completar la situación de los CUIT", 2, 3)
        contribuyentes = servicio.contribuyentes_de(s, ev.documentos).values()
        faltan = sum(not (c.situacion and c.inscripcion) for c in contribuyentes)
        # La consulta automática a AGIP (etapa 2) todavía no está: falta saber qué pantalla usar.
        if faltan:
            p.anotar(
                f"{faltan} CUIT sin situación. La consulta automática a AGIP todavía no está: "
                "se completan a mano en Contribuyentes.",
                "aviso",
            )
        else:
            p.anotar("Todos los CUIT tienen su situación.", "ok")
        p.seguir()

        p.avance("Generar el Excel y el TXT", 3, 3)
        motivo = servicio.impedimento(servicio.evaluar(s, p.periodo))
        if motivo:
            p.anotar(f"No se generan los archivos. {motivo}", "aviso")
            return {"estado": "con_pendientes"}
        carpeta = servicio.generar(s, p.periodo)
        p.anotar(f"Archivos generados (carpeta {carpeta}).", "ok")
        return {"carpeta": carpeta}
