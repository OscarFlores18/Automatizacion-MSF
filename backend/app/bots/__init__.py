"""Bots que entran a los sitios (AGIP / miBA, más adelante e-ARCIBA).

Reglas que valen para todos:
- Nunca presentan, confirman, envían, firman ni pagan nada: `seguro.clic` se niega.
- Si el sitio pide un captcha o un código, frenan y le piden a la persona que lo resuelva.
- Si algo sale mal, no reintentan solos: anotan el error y frenan.
- La clave sale del Administrador de credenciales y no se anota en ningún lado.
"""
