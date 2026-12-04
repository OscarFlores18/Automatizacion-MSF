"""Base de datos. Hoy SQLite; con ARCIBA_DB se puede apuntar a PostgreSQL."""

from __future__ import annotations

import os
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path

from sqlalchemy import ForeignKey, String, create_engine, event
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
    verificado: Mapped[datetime | None]


def crear_tablas() -> None:
    Base.metadata.create_all(engine)


def sesion() -> Iterator[Session]:
    with Sesion() as s:
        yield s
