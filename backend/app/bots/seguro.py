"""El freno: ningún bot puede tocar un botón que presente, confirme, envíe, firme o pague.

Todos los clics de los bots pasan por acá. Si el texto del botón (o su título) se parece a
algo prohibido, no se hace el clic y el proceso frena con un error.
"""

from __future__ import annotations

import re

from ..servicio import ErrorDeUso

PROHIBIDO = re.compile(
    r"present|confirm|envi[aá]|enviar|firm|pag[aoá]|vep|cerrar\s+(la\s+)?(dj|ddjj|declaraci)|rectific|aceptar\s+y"
    # ARBA: «Iniciar DJ» crea la declaración y la carga por lote la hace la persona.
    r"|iniciar\s+(la\s+)?dj\b|carg(a|ar)\s+(por\s+)?lote",
    re.IGNORECASE,
)
# Menús que se llaman «Presentación…» pero solo llevan a otra pantalla (ARBA). Se permiten
# solo con clic(..., menu=True) y solo si el texto es exactamente ese.
MENU_PERMITIDO = re.compile(r"^\s*(presentaci[oó]n(\s+de\s+(dd)?jj|\s+web)?|presentaciones)\s*$", re.IGNORECASE)


class Frenado(ErrorDeUso):
    """El bot llegó a algo que no puede hacer solo."""


def prohibido(texto: str) -> bool:
    return bool(PROHIBIDO.search(" ".join(texto.split())))


def _textos(elemento) -> str:
    partes = [elemento.inner_text(timeout=2000) or ""]
    for atributo in ("value", "title", "aria-label"):
        partes.append(elemento.get_attribute(atributo, timeout=2000) or "")
    return " ".join(partes)


def clic(elemento, permitido: str | None = None, menu: bool = False, tambien: re.Pattern | None = None) -> None:
    """Hace clic solo si el elemento no es un botón prohibido.

    `permitido` es el texto que se espera (p. ej. «Iniciar sesión»): si el elemento dice otra
    cosa, tampoco se toca, por si la página cambió.
    """
    texto = _textos(elemento)
    if menu and MENU_PERMITIDO.match(" ".join((elemento.inner_text(timeout=2000) or "").split())):
        elemento.click()
        return
    if prohibido(texto) or (tambien is not None and tambien.search(" ".join(texto.split()))):
        raise Frenado(f"El bot frenó: no toca el botón «{' '.join(texto.split())[:60]}». Eso lo hace una persona.")
    if permitido and permitido.lower() not in texto.lower():
        raise Frenado(f"El bot frenó: esperaba el botón «{permitido}» y encontró «{' '.join(texto.split())[:60]}».")
    elemento.click()
