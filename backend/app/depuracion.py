"""Depuración del TXT de ARCIBA con el Libro Mayor (procedimiento del estudio).

1. En el mayor, las notas de crédito del mes que no quedaron en amarillo (no se neutralizan con
   su factura) ni están en el TXT de NC van en NARANJA, y se suma su total.
2. Ese total se descuenta de las percepciones del cliente elegido (por defecto, Constructora
   Sudamericana): las líneas del TXT que suman exactamente ese total van en NARANJA, y también
   sus movimientos en el mayor.
3. Lo AMARILLO (el cargo y el abono que se anulan dentro del mayor: la NC y su factura) y lo
   NARANJA se saca del TXT y del mayor. Lo que solo está en el mayor y en el TXT queda.
4. En lo que queda del TXT: 1 = local, 2 = convenio. Todo 2 lleva el CUIT como número; un 1 con
   su CUIT o con un número 900 pasa a 2. Los 1 que nadie verificó se listan para buscarlos en AGIP.

Nada de esto toca e-ARCIBA ni el TXT original: arma archivos nuevos.
"""

from __future__ import annotations

import unicodedata
from bisect import bisect_right
from decimal import Decimal
from itertools import combinations

from . import arciba
from .db import Contribuyente
from .servicio import Evaluacion

CENTAVO = Decimal("0.01")
FUENTE_BOT = "AGIP e-ARCIBA (bot)"  # así empieza la fuente de lo que leyó el bot
IVA_A_OTROS = "El IVA pasó a «Otros conceptos» (lo decidió una persona en Aprobación)"
MAXIMO_EXHAUSTIVO = 18  # hasta acá se prueban de a una, buscando la de menos líneas
MAXIMO_LINEAS = 32  # con más líneas del cliente no se prueban todas las combinaciones


def _normalizar(texto: str) -> str:
    sin_tildes = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode()
    return " ".join(sin_tildes.upper().split())


def es_del_cliente(r: arciba.Registro, cliente: str) -> bool:
    """``cliente``: parte de la razón social, o el CUIT."""
    patron = _normalizar(cliente)
    if not patron:
        return False
    digitos = arciba.solo_digitos(cliente)
    if digitos.isdigit() and len(digitos) == 11:
        return r["documento"] == digitos
    return patron in _normalizar(r["razon_social"])


def combinacion_exacta(importes: list[tuple[int, Decimal]], objetivo: Decimal) -> list[int] | None:
    """Las líneas cuyos importes suman exactamente ``objetivo``, con la menor cantidad de líneas.

    ``importes``: (clave, importe). Prueba de a 1, 2 y 3 líneas; si son pocas, todas las combinaciones.
    None si no hay ninguna (o si son demasiadas para probarlas todas)."""
    meta = int(objetivo / CENTAVO)
    centavos = [(clave, int(importe / CENTAVO)) for clave, importe in importes if importe > 0]
    por_importe: dict[int, list[int]] = {}
    for clave, c in centavos:
        por_importe.setdefault(c, []).append(clave)
    if meta in por_importe:
        return [por_importe[meta][0]]
    for i, (a, ca) in enumerate(centavos):  # de a dos
        for b in por_importe.get(meta - ca, []):
            if b != a:
                return sorted([a, b])
    for i, (a, ca) in enumerate(centavos):  # de a tres
        for j in range(i + 1, len(centavos)):
            b, cb = centavos[j]
            resto = meta - ca - cb
            if resto <= 0:
                continue
            for c in por_importe.get(resto, []):
                if c not in (a, b):
                    return sorted([a, b, c])
    if len(centavos) <= MAXIMO_EXHAUSTIVO:
        for n in range(4, len(centavos) + 1):
            for grupo in combinations(centavos, n):
                if sum(c for _, c in grupo) == meta:
                    return sorted(clave for clave, _ in grupo)
    elif (cerca := mas_cercana(importes, objetivo)) and cerca[1] == objetivo:
        return cerca[0]
    return None


def mas_cercana(importes: list[tuple[int, Decimal]], objetivo: Decimal) -> tuple[list[int], Decimal] | None:
    """Las líneas que más se acercan a ``objetivo`` SIN pasarse, y cuánto suman. Prueba todas las
    combinaciones (arma las de cada mitad y las cruza). None si ninguna entra o son demasiadas."""
    meta = int(objetivo / CENTAVO)
    centavos = [(clave, int(importe / CENTAVO)) for clave, importe in importes if importe > 0]
    if meta <= 0 or not centavos or len(centavos) > MAXIMO_LINEAS:
        return None

    def sumas(parte: list[tuple[int, int]]) -> list[tuple[int, int]]:
        todas = [(0, 0)]  # (suma, líneas elegidas como bits)
        for n, (_, c) in enumerate(parte):
            todas += [(s + c, m | 1 << n) for s, m in todas if s + c <= meta]
        return todas

    medio = len(centavos) // 2
    una, otra = centavos[:medio], centavos[medio:]
    de_otra = sorted(sumas(otra), key=lambda x: (x[0], -x[1].bit_count()))
    solo_sumas = [s for s, _ in de_otra]
    mejor = (0, 0, 0, 0)  # suma, -cantidad de líneas, bits de una mitad, bits de la otra
    for s, m in sumas(una):
        s2, m2 = de_otra[bisect_right(solo_sumas, meta - s) - 1]
        mejor = max(mejor, (s + s2, -(m.bit_count() + m2.bit_count()), m, m2))
    if not mejor[0]:
        return None
    claves = [c for parte, bits in ((una, mejor[2]), (otra, mejor[3])) for n, (c, _) in enumerate(parte) if bits >> n & 1]
    return sorted(claves), mejor[0] * CENTAVO


def clave_linea(linea: int, r: arciba.Registro, campo: str) -> str:
    """Identifica un dato de una línea: si se carga otro TXT, lo que se decidió sobre ese dato no vale."""
    return "|".join((str(linea), r["documento"], r["nro_comprobante"], campo, r.get(campo, "").strip()))


def _d(texto: str | None) -> Decimal:
    return Decimal(texto) if texto else Decimal("0.00")


def _s(valor: Decimal) -> str:
    return str(valor.quantize(CENTAVO))


def _importe(r: arciba.Registro, campo: str) -> Decimal:
    return arciba.a_importe(r[campo]) or Decimal("0.00")


def lo_busco_el_bot(c: Contribuyente | None) -> bool:
    """Lo último que se sabe de ese CUIT lo leyó el bot en AGIP (no lo cargó una persona ni vino de un archivo)."""
    return bool(c and c.verificado and (c.fuente or "").startswith(FUENTE_BOT))


def estado_agip(situacion: str, c: Contribuyente | None) -> str:
    """Qué se sabe de AGIP para ese CUIT. Solo los 1 se buscan; sin una consulta guardada queda pendiente."""
    if not (c and c.verificado):
        return "pendiente" if situacion == arciba.LOCAL else "no_hace_falta"
    fuente = (c.fuente or "").upper()
    for marca in ("CM", "RS"):
        if f"· {marca}" in fuente:
            return marca
    return {arciba.LOCAL: "IB", arciba.NO_INSCRIPTO: "NI", arciba.CONVENIO: "CM_RS"}.get(c.situacion or "", "verificado")


def depurar(analisis: dict, ev: Evaluacion, contribuyentes: dict[str, Contribuyente],
            cliente: str, elegidas_a_mano: list[int] | None, lineas_resueltas: dict[str, str] | None = None) -> dict:
    """``analisis``: servicio.analizar_mayor; ``elegidas_a_mano``: índices de ev.operaciones del cliente,
    si una persona eligió cuáles descontar (None = automático); ``lineas_resueltas``: lo que una persona
    decidió sobre líneas con error de formato (clave_linea → «mover» el IVA a Otros conceptos | «dejar»)."""
    lineas_resueltas = lineas_resueltas or {}
    movimientos = analisis["movimientos"]
    pago = analisis["pago"]["elegido"]
    sin_pago = {pago} if pago else ({analisis["pago"]["sugerido"]} if pago is None else set())
    color: dict[int, str] = {}  # fila del mayor -> "amarillo" | "naranja"
    motivo: dict[int, str] = {}

    # 1. Notas de crédito del mes que no quedaron en amarillo.
    naranja_nc = [m for m in movimientos
                  if m["del_mes"] and _d(m["cargo"]) - _d(m["abono"]) > 0 and not m["amarillo"] and not m["txt"] and m["fila"] not in sin_pago]
    total_nc = sum((_d(m["cargo"]) - _d(m["abono"]) for m in naranja_nc), Decimal("0.00"))
    for m in naranja_nc:
        color[m["fila"]], motivo[m["fila"]] = "naranja", "Nota de crédito no encontrada (no se neutraliza con su factura)"

    # 2. Se descuenta del cliente: las líneas del TXT que suman ese total.
    del_cliente = [(i, linea, r) for i, (linea, r) in enumerate(ev.operaciones) if es_del_cliente(r, cliente)]
    total_cliente = sum((_importe(r, "total") for _, _, r in del_cliente), Decimal("0.00"))
    indices_cliente = {i for i, _, _ in del_cliente}
    if elegidas_a_mano is not None:
        elegidas = [i for i in elegidas_a_mano if i in indices_cliente]
        estado = "manual"
    elif not total_nc:
        elegidas, estado = [], "nada_que_descontar"
    elif not del_cliente:
        elegidas, estado = [], "sin_lineas"
    else:
        exacta = combinacion_exacta([(i, _importe(r, "total")) for i, _, r in del_cliente], total_nc)
        elegidas, estado = (exacta, "exacta") if exacta is not None else ([], "sin_combinacion")
    suma_elegidas = sum((_importe(ev.operaciones[i][1], "total") for i in elegidas), Decimal("0.00"))

    # Esas líneas también se buscan en el mayor: por el cruce o, si no cruzaron, por importe.
    en_mayor: dict[int, int] = {}  # índice de la operación -> fila del mayor
    for m in movimientos:
        txt = m["txt"]
        if txt and txt["archivo"] == "RP" and txt.get("indice") in elegidas:
            en_mayor[txt["indice"]] = m["fila"]
    patron = _normalizar(cliente)
    for i in elegidas:
        if i in en_mayor:
            continue
        importe = _importe(ev.operaciones[i][1], "total")
        libres = [m for m in movimientos if m["del_mes"] and not m["txt"] and m["fila"] not in color
                  and m["fila"] not in sin_pago and _d(m["abono"]) - _d(m["cargo"]) == importe]
        libres.sort(key=lambda m: patron not in _normalizar(f"{m['descripcion']} {m['comprobante']}"))
        if libres:
            en_mayor[i] = libres[0]["fila"]
    for i, fila in en_mayor.items():
        color[fila], motivo[fila] = "naranja", f"Percepción de {cliente} que descuenta las notas de crédito no encontradas"

    # 3. Lo amarillo que no pasó a naranja.
    for m in movimientos:
        if m["amarillo"] and m["fila"] not in color:
            color[m["fila"]] = "amarillo"
            motivo[m["fila"]] = (f"Se neutraliza con la fila {m['neutraliza_con']}" if m["neutraliza_con"] is not None
                                 else "Está en el TXT")

    # Qué se saca del TXT.
    sacar_rp: dict[int, tuple[str, str]] = {i: ("naranja", f"Descuenta las notas de crédito no encontradas ({_s(total_nc)})")
                                            for i in elegidas}
    sacar_nc: dict[int, tuple[str, str]] = {}
    for m in movimientos:
        txt = m["txt"]
        if not txt or color.get(m["fila"]) != "amarillo" or txt.get("indice") is None:
            continue
        destino = sacar_nc if txt["archivo"] == "NC" else sacar_rp
        destino.setdefault(txt["indice"], ("amarillo", f"En amarillo en el Libro Mayor (fila {m['fila']})"))

    eliminadas = []
    for i, (linea, r) in enumerate(ev.operaciones):
        if i in sacar_rp:
            c, por = sacar_rp[i]
            eliminadas.append({"archivo": "RP", "indice": i, "linea": linea, "color": c, "motivo": por,
                               "documento": r["documento"], "razon_social": r["razon_social"].strip(),
                               "comprobante": f"{r['letra']} {r['nro_comprobante'].lstrip('0') or '0'}".strip(),
                               "fecha": r["fecha"], "importe": _s(_importe(r, "total"))})
    for i, n in enumerate(ev.notas):
        if i in sacar_nc:
            c, por = sacar_nc[i]
            r = n.registro
            eliminadas.append({"archivo": "NC", "indice": i, "linea": n.linea, "color": c, "motivo": por,
                               "documento": r["documento"], "razon_social": "",
                               "comprobante": r["nro_nc"].lstrip("0") or "0", "fecha": r["fecha_nc"],
                               "importe": _s(_importe(r, "a_deducir"))})

    # Lo que corrigió el padrón (Contribuyentes) ya viene aplicado: el «antes» es lo que traía el TXT.
    del_padron_por_linea: dict[int, list[dict]] = {}
    for c in ev.cambios:  # son de las operaciones (P o R): las notas no pasan por el padrón
        del_padron_por_linea.setdefault(c["linea"], []).append(c)

    # El TXT tal como vino de SAP, con su color (para el Excel de Conciliación y de Cálculo).
    txt_original = []
    for i, (linea, r) in enumerate(ev.operaciones):
        tal_cual = dict(r)
        for c in del_padron_por_linea.get(linea, []):
            tal_cual[c["campo"]] = c["original"]
        c, por = sacar_rp.get(i, (None, None))
        txt_original.append({"linea": linea, "registro": tal_cual, "color": c, "motivo": por})

    # 4. TXT final con la situación corregida.
    final_rp, correcciones, a_verificar, detalle, iva_movido = [], [], {}, [], []
    ya_buscados: dict[str, dict] = {}  # los que el bot ya buscó en AGIP: se pueden volver a buscar
    for i, (linea, r) in enumerate(ev.operaciones):
        if i in sacar_rp:
            continue
        antes = r
        r = dict(r)
        documento = r["documento"]
        situacion = arciba.situacion_real(r["situacion_ib"], r["inscripcion_ib"], documento)
        numero = arciba.inscripcion_para(situacion, documento, r["inscripcion_ib"])
        cambios = []
        if situacion != r["situacion_ib"]:
            cambios.append(("situacion_ib", r["situacion_ib"], situacion))
        if numero is not None and numero != r["inscripcion_ib"]:
            cambios.append(("inscripcion_ib", r["inscripcion_ib"], numero))
        if situacion == arciba.CONVENIO:
            por = "Es 2 (Convenio o RS): va el CUIT"
            if situacion != r["situacion_ib"]:
                por += " (figuraba 1 con un número 900 o con su propio CUIT)"
        elif situacion == arciba.NO_INSCRIPTO:
            por = "Es 4 (no inscripto): van once ceros"
        else:
            por = "Nro. de inscripción con ceros a la izquierda hasta 11"
        for campo, antes, despues in cambios:
            r[campo] = despues
            correcciones.append({"linea": linea, "documento": documento, "razon_social": r["razon_social"].strip(),
                                 "campo": campo, "antes": antes, "despues": despues, "motivo": por})
        clave_iva = clave_linea(linea, r, "iva")
        movido = lineas_resueltas.get(clave_iva) == "mover"
        if movido:  # el total no cambia: lo que se resta del comprobante es lo mismo
            despues = {"iva": arciba.formato_importe(Decimal("0.00")),
                       "otros_conceptos": arciba.formato_importe(_importe(r, "otros_conceptos") + _importe(r, "iva"))}
            iva_movido.append({"clave": clave_iva, "linea": linea, "registro": dict(r)})
            for campo, valor in despues.items():
                correcciones.append({"linea": linea, "documento": documento, "razon_social": r["razon_social"].strip(),
                                     "campo": campo, "antes": r[campo], "despues": valor, "motivo": IVA_A_OTROS})
            r.update(despues)
        c = contribuyentes.get(documento)
        if r["situacion_ib"] == arciba.LOCAL and not (c and c.verificado):
            v = a_verificar.setdefault(documento, {"documento": documento, "razon_social": r["razon_social"].strip(),
                                                   "inscripcion": r["inscripcion_ib"], "lineas": 0, "importe": Decimal(0)})
            v["lineas"] += 1
            v["importe"] += _importe(r, "total")
        if lo_busco_el_bot(c):
            ya_buscados.setdefault(documento, {"documento": documento, "razon_social": r["razon_social"].strip()})
        final_rp.append((linea, r))
        padron = del_padron_por_linea.get(linea, [])
        originales = {c["campo"]: c["original"] for c in padron}
        motivos = list(dict.fromkeys([c["motivo"] for c in padron if c.get("motivo")] + ([por] if cambios else []) + ([IVA_A_OTROS] if movido else [])))
        detalle.append({
            "linea": linea, "indice": i, "documento": documento, "razon_social": r["razon_social"].strip(),
            "comprobante": f"{r['letra']} {r['nro_comprobante'].lstrip('0') or '0'}".strip(), "fecha": r["fecha"],
            "total": _s(_importe(r, "total")),
            "situacion_antes": originales.get("situacion_ib", antes["situacion_ib"]), "situacion": r["situacion_ib"],
            "inscripcion_antes": originales.get("inscripcion_ib", antes["inscripcion_ib"]), "inscripcion": r["inscripcion_ib"],
            "motivo": " · ".join(motivos) or None, "iva_movido": movido,
            "agip": estado_agip(r["situacion_ib"], c),
            "estado": "corregido" if motivos else ("revisar" if r["situacion_ib"] == arciba.LOCAL and not (c and c.verificado) else "ok"),
        })
    # Las correcciones que ya venían del padrón (Contribuyentes) en las líneas que quedan.
    quedan = {linea for linea, _ in final_rp}
    del_padron = [{"linea": c["linea"], "documento": c["documento"], "razon_social": "", "campo": c["campo"],
                   "antes": c["original"], "despues": c["corregido"], "motivo": c["motivo"]}
                  for c in ev.cambios if c["linea"] in quedan]
    final_nc = [(n.linea, n.registro) for i, n in enumerate(ev.notas) if i not in sacar_nc and n.incluida]
    pendientes_nc = sum(1 for i, n in enumerate(ev.notas) if i not in sacar_nc and n.incluida is None)

    total_rp = sum((_importe(r, "total") for _, r in ev.operaciones), Decimal("0.00"))
    total_notas = sum((_importe(n.registro, "a_deducir") for n in ev.notas if n.incluida), Decimal("0.00"))
    final_total_rp = sum((_importe(r, "total") for _, r in final_rp), Decimal("0.00"))
    final_total_nc = sum((_importe(r, "a_deducir") for _, r in final_nc), Decimal("0.00"))
    sacado = lambda c, a: sum((Decimal(e["importe"]) for e in eliminadas if e["color"] == c and e["archivo"] == a), Decimal("0.00"))

    mayor_coloreado = [{**m, "color": color.get(m["fila"]), "motivo": motivo.get(m["fila"]),
                        "se_saca": m["fila"] in color} for m in movimientos]
    return {
        "cliente": cliente,
        "notas_no_encontradas": {"filas": [m["fila"] for m in naranja_nc], "cantidad": len(naranja_nc), "total": _s(total_nc)},
        "descuento": {
            "estado": estado,  # exacta | manual | sin_combinacion | sin_lineas | nada_que_descontar
            "objetivo": _s(total_nc),
            "elegidas": sorted(elegidas),
            "suma_elegidas": _s(suma_elegidas),
            "diferencia": _s(total_nc - suma_elegidas),
            "total_cliente": _s(total_cliente),
            "lineas": [{"indice": i, "linea": linea, "fecha": r["fecha"], "documento": r["documento"],
                        "razon_social": r["razon_social"].strip(),
                        "comprobante": f"{r['letra']} {r['nro_comprobante'].lstrip('0') or '0'}".strip(),
                        "total": _s(_importe(r, "total")), "elegida": i in elegidas, "fila_mayor": en_mayor.get(i)}
                       for i, linea, r in del_cliente],
        },
        "mayor": mayor_coloreado,
        "conteo_mayor": {"amarillo": sum(1 for c in color.values() if c == "amarillo"),
                         "naranja": sum(1 for c in color.values() if c == "naranja"),
                         "quedan": sum(1 for m in movimientos if m["fila"] not in color)},
        "eliminadas": eliminadas,
        "final_rp": final_rp,
        "final_nc": final_nc,
        "final_detalle": detalle,
        "iva_movido": iva_movido,
        "txt_original": txt_original,
        "fila_titulos_mayor": analisis.get("fila_titulos"),
        "correcciones": correcciones + del_padron,
        "a_verificar": [{**v, "importe": _s(v["importe"])} for v in sorted(a_verificar.values(), key=lambda v: v["razon_social"])],
        "ya_buscados": sorted(ya_buscados.values(), key=lambda v: v["razon_social"]),
        "totales": {
            "txt_rp": _s(total_rp), "txt_nc": _s(total_notas), "txt_a_pagar": _s(total_rp - total_notas),
            "sacado_amarillo_rp": _s(sacado("amarillo", "RP")), "sacado_amarillo_nc": _s(sacado("amarillo", "NC")),
            "sacado_naranja": _s(sacado("naranja", "RP")),
            "final_rp": _s(final_total_rp), "final_nc": _s(final_total_nc), "final_a_pagar": _s(final_total_rp - final_total_nc),
            "lineas_rp": len(final_rp), "lineas_nc": len(final_nc), "notas_pendientes": pendientes_nc,
        },
    }
