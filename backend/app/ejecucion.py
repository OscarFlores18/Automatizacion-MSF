"""La ejecución completa de un período, de punta a punta y por etapas.

1. Lectura de archivos.
2. Conciliación de notas de crédito (contra los comprobantes de todos los períodos).
3. Clasificación de contribuyentes (situación e inscripción).
4. Generación del Excel y los TXT, y control de que el TXT generado sea correcto.
5. Comparación con e-ARCIBA: el bot lee lo presentado (solo lee).
6. Importación y presentación: bloqueada. Importar crea un borrador en e-ARCIBA y
   necesita autorización; presentar lo hace siempre una persona.

No inventa criterios contables: lo que no tiene regla (una NC sin decidir, un CUIT
sin situación) queda marcado y la ejecución termina «con pendientes».
"""

from __future__ import annotations

import logging
from decimal import Decimal

from . import cuenta, servicio
from .db import Sesion
from .procesos import Cancelado, Proceso

log = logging.getLogger("arciba.ejecucion")

LECTURA, CONCILIACION, CLASIFICACION, GENERACION, COMPARACION, IMPORTACION = range(6)
ETAPAS = [
    "Lectura de archivos",
    "Conciliación de notas de crédito",
    "Clasificación de contribuyentes",
    "Generación y control del TXT",
    "Comparación con e-ARCIBA",
    "Importación y presentación",
]


def _plural(n: int, uno: str, varios: str) -> str:
    return f"{n} {uno if n == 1 else varios}"


def _pesos(valor: Decimal) -> str:
    texto = f"{valor:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"$ {texto}"


def ejecutar(p: Proceso, comparar: bool = True) -> dict:
    p.etapas = [{"nombre": n, "estado": "pendiente", "detalle": ""} for n in ETAPAS]
    pendientes = False
    resultado: dict = {}

    with Sesion() as s:
        # 1. Lectura
        p.etapa(LECTURA, "corriendo")
        ev = servicio.evaluar(s, p.periodo)
        if not ev.operaciones and not ev.notas:
            raise servicio.ErrorDeUso("Todavía no hay archivos cargados en este período.")
        leidas = (
            f"{_plural(len(ev.operaciones), 'operación', 'operaciones')} y "
            f"{_plural(len(ev.notas), 'nota', 'notas')} de crédito."
        )
        if ev.errores:
            p.etapa(LECTURA, "aviso", f"{leidas} {_plural(ev.errores, 'error', 'errores')} en los datos.")
        else:
            p.etapa(LECTURA, "ok", leidas)
        p.seguir()

        # 2. Conciliación de NC
        p.etapa(CONCILIACION, "corriendo")
        if not ev.notas:
            p.etapa(CONCILIACION, "omitida", "No hay notas de crédito.")
        else:
            encontradas = sum(n.estado == servicio.ENCONTRADA for n in ev.notas)
            texto = f"{encontradas} de {len(ev.notas)} con su comprobante original."
            if ev.pendientes:
                pendientes = True
                p.etapa(
                    CONCILIACION,
                    "aviso",
                    f"{texto} {_plural(ev.pendientes, 'nota queda', 'notas quedan')} por decidir: "
                    "no hay una regla aprobada para ellas.",
                )
            else:
                p.etapa(CONCILIACION, "ok", texto)
        p.seguir()

        # 3. Clasificación de contribuyentes
        p.etapa(CLASIFICACION, "corriendo")
        contribuyentes = servicio.contribuyentes_de(s, ev.documentos).values()
        faltan = sum(not (c.situacion and c.inscripcion) for c in contribuyentes)
        corregidos = f" {_plural(ev.reemplazos, 'línea corregida', 'líneas corregidas')}." if ev.reemplazos else ""
        if faltan:
            pendientes = True
            # La consulta automática a AGIP todavía no está: falta saber qué servicio usar.
            p.etapa(
                CLASIFICACION,
                "aviso",
                f"{faltan} CUIT sin situación. La consulta automática a AGIP todavía no está: "
                f"se completan a mano en Contribuyentes.{corregidos}",
            )
        else:
            p.etapa(CLASIFICACION, "ok", f"Todos los CUIT tienen su situación.{corregidos}")
        p.seguir()

        # 4. Generación y control
        p.etapa(GENERACION, "corriendo")
        ev = servicio.evaluar(s, p.periodo)
        motivo = servicio.impedimento(ev)
        if motivo:
            pendientes = True
            p.etapa(GENERACION, "bloqueada", f"No se generan los archivos. {motivo}")
        else:
            carpeta = servicio.generar(s, p.periodo)
            resultado["carpeta"] = carpeta
            fallas = servicio.controlar_salida(p.periodo, carpeta, ev)
            if fallas:
                pendientes = True
                p.etapa(GENERACION, "error", f"El TXT generado no pasó el control: {' '.join(fallas)}")
            else:
                p.etapa(GENERACION, "ok", f"Archivos generados y controlados (carpeta {carpeta}).")
        p.seguir()
        nuestro = servicio.totales(ev)
        operaciones = len(ev.operaciones)
        resultado.update({"registros": operaciones + len(ev.notas), "errores": ev.errores, "avisos": len(ev.problemas) - ev.errores})

    # 5. Comparación con e-ARCIBA (fuera de la sesión de la base: puede tardar)
    if not comparar:
        p.etapa(COMPARACION, "omitida", "No se pidió comparar con e-ARCIBA.")
    elif not cuenta.leer("agip"):
        p.etapa(COMPARACION, "omitida", "Falta la cuenta de AGIP: cargala en Configuración para comparar.")
    else:
        p.etapa(COMPARACION, "corriendo")
        if not _comparar(p, operaciones, nuestro["percepciones"] + nuestro["retenciones"]):
            pendientes = True
    p.seguir()

    # 6. Importación y presentación: nunca automática por ahora.
    p.etapas[IMPORTACION]["estado"] = "bloqueada"
    p.etapas[IMPORTACION]["detalle"] = (
        "Falta habilitarla: importar crea un borrador en e-ARCIBA y necesita tu autorización. "
        "La presentación la hace siempre una persona."
    )
    p.anotar("Importación en e-ARCIBA: no se hace sola. " + p.etapas[IMPORTACION]["detalle"].split(": ", 1)[1])

    if pendientes:
        resultado["estado"] = "con_pendientes"
    return resultado


def _comparar(p: Proceso, operaciones: int, importe: Decimal) -> bool:
    """Lee e-ARCIBA y compara la DDJJ del período con lo nuestro. True si no hay diferencias."""
    from .bots import earciba

    try:
        earciba.consultar(p)
    except Cancelado:
        raise
    except servicio.ErrorDeUso as e:
        # No se reintenta: se muestra el error y la etapa queda así.
        p.etapa(COMPARACION, "error", f"No se pudo leer e-ARCIBA: {e}")
        return False
    except Exception:
        log.exception("Falló la consulta a e-ARCIBA")
        p.etapa(COMPARACION, "error", "No se pudo leer e-ARCIBA. Mirá la ventana del backend.")
        return False

    ddjj, _ = earciba.del_periodo(p.periodo)
    if not ddjj:
        p.etapa(COMPARACION, "ok", "Todavía no hay DDJJ de este período en e-ARCIBA.")
        return True
    suya = Decimal(str(ddjj.get("importe_operaciones") or 0)).quantize(Decimal("0.01"))
    estado = "presentada" if ddjj.get("presentada") else "sin presentar"
    if ddjj.get("operaciones") == operaciones and suya == importe:
        p.etapa(COMPARACION, "ok", f"La DDJJ ({estado}) coincide: {operaciones} operaciones, {_pesos(importe)}.")
        return True
    p.etapa(
        COMPARACION,
        "aviso",
        f"Diferencia con la DDJJ ({estado}): en e-ARCIBA {ddjj.get('operaciones')} operaciones por {_pesos(suya)}; "
        f"acá {operaciones} por {_pesos(importe)}.",
    )
    return False

