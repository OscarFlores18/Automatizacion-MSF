"""Base de datos. Hoy SQLite; con ARCIBA_DB se puede apuntar a PostgreSQL."""

from __future__ import annotations

import getpass
import os
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path

from sqlalchemy import ForeignKey, String, create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

DATOS = Path(os.environ.get("ARCIBA_DATOS", Path(__file__).resolve().parents[1] / "datos"))
DATOS.mkdir(parents=True, exist_ok=True)

engine = create_engine(os.environ.get("ARCIBA_DB", f"sqlite:///{(DATOS / 'arciba.db').as_posix()}"))
if engine.dialect.name == "sqlite":

    @event.listens_for(engine, "connect")
    def _claves_foraneas(conexion, _):
        conexion.execute("PRAGMA foreign_keys=ON")


Sesion = sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class Periodo(Base):
    __tablename__ = "periodos"
    id: Mapped[str] = mapped_column(String(7), primary_key=True)  # «2026-10»
    creado: Mapped[datetime] = mapped_column(default=datetime.now)


class Archivo(Base):
    """El último archivo cargado de cada tipo (RP o NC) en un período."""

    __tablename__ = "archivos"
    id: Mapped[int] = mapped_column(primary_key=True)
    periodo_id: Mapped[str] = mapped_column(ForeignKey("periodos.id"), index=True)
    tipo: Mapped[str] = mapped_column(String(2))
    nombre: Mapped[str] = mapped_column(String(255))
    cargado: Mapped[datetime] = mapped_column(default=datetime.now)
    # Para saber después qué archivo exacto se usó (el original queda en datos/originales).
    sha256: Mapped[str | None] = mapped_column(String(64))
    tamanio: Mapped[int | None]
    usuario: Mapped[str | None] = mapped_column(String(60))
    guardado: Mapped[str | None] = mapped_column(String(255))  # nombre del original en disco


class Operacion(Base):
    """Una línea del archivo, tal como vino. Las correcciones se aplican al generar."""

    __tablename__ = "operaciones"
    id: Mapped[int] = mapped_column(primary_key=True)
    archivo_id: Mapped[int] = mapped_column(ForeignKey("archivos.id", ondelete="CASCADE"), index=True)
    tipo: Mapped[str] = mapped_column(String(2))
    linea: Mapped[int]
    texto: Mapped[str] = mapped_column(String(226))
    clave: Mapped[str] = mapped_column(String(60), index=True)  # arciba.clave_comprobante
    # Solo notas de crédito: «incluir», «excluir» o nada si nadie decidió.
    decision: Mapped[str | None] = mapped_column(String(8))
    nota: Mapped[str | None] = mapped_column(String(300))


class Contribuyente(Base):
    __tablename__ = "contribuyentes"
    documento: Mapped[str] = mapped_column(String(11), primary_key=True)
    razon_social: Mapped[str] = mapped_column(String(30), default="")
    situacion: Mapped[str | None] = mapped_column(String(1))
    inscripcion: Mapped[str | None] = mapped_column(String(11))
    verificado: Mapped[datetime | None]  # cuándo lo aprobó una persona; None = sin aprobar
    fuente: Mapped[str | None] = mapped_column(String(120))  # de dónde salió el dato
    responsable: Mapped[str | None] = mapped_column(String(60))  # quién lo aprobó
    consultado: Mapped[datetime | None]  # cuándo se consultó en la fuente
    modificado: Mapped[datetime | None]


class CambioContribuyente(Base):
    """Historial del padrón: cada valor que cambió, quién, cuándo, por qué y con qué fuente."""

    __tablename__ = "contribuyentes_cambios"
    id: Mapped[int] = mapped_column(primary_key=True)
    documento: Mapped[str] = mapped_column(String(11), index=True)
    fecha: Mapped[datetime] = mapped_column(default=datetime.now)
    usuario: Mapped[str | None] = mapped_column(String(60))
    campo: Mapped[str] = mapped_column(String(20))
    anterior: Mapped[str | None] = mapped_column(String(120))
    nuevo: Mapped[str | None] = mapped_column(String(120))
    motivo: Mapped[str | None] = mapped_column(String(300))
    fuente: Mapped[str | None] = mapped_column(String(120))


def usuario_actual() -> str:
    """El usuario de Windows: la app no tiene inicio de sesión propio."""
    try:
        return getpass.getuser()[:60]
    except Exception:  # sin variables de entorno de usuario
        return "desconocido"


def crear_tablas() -> None:
    Base.metadata.create_all(engine)
    _agregar_columnas()


def _agregar_columnas() -> None:
    """Las bases creadas antes no tienen las columnas nuevas: se agregan vacías."""
    existentes = inspect(engine)
    with engine.begin() as conexion:
        for tabla in Base.metadata.sorted_tables:
            tiene = {c["name"] for c in existentes.get_columns(tabla.name)}
            for columna in tabla.columns:
                if columna.name not in tiene:
                    tipo = columna.type.compile(engine.dialect)
                    conexion.execute(text(f'ALTER TABLE {tabla.name} ADD COLUMN "{columna.name}" {tipo}'))


def sesion() -> Iterator[Session]:
    with Sesion() as s:
        yield s
