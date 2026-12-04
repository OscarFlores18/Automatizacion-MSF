"""Escribe en ejemplos/ dos TXT con datos inventados:  python tests/crear_ejemplos.py (desde backend)"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fabrica import CUIT_CM, CUIT_LOCAL, CUIT_OTRO, nc, rp, txt

destino = Path(__file__).resolve().parents[2] / "ejemplos"
destino.mkdir(exist_ok=True)
(destino / "ejemplo_percepciones_2026-10.txt").write_bytes(txt(
    "RP",
    # Convenio Multilateral con el número de jurisdicción: la app pone el CUIT
    rp(razon_social="EJEMPLO CONVENIO SA".ljust(30), inscripcion_ib="90112345678"),
    # Local sin número de inscripción: hay que completarlo
    rp(razon_social="EJEMPLO LOCAL SRL".ljust(30), documento=CUIT_LOCAL, situacion_ib="1",
       inscripcion_ib="0" * 11, nro_comprobante="100001235".zfill(16), fecha="08/10/2026"),
    # No inscripto con un número: la app pone ceros
    rp(razon_social="EJEMPLO NO INSCRIPTO SA".ljust(30), documento=CUIT_OTRO, situacion_ib="4",
       inscripcion_ib="12345678901", nro_comprobante="100001236".zfill(16), fecha="12/10/2026"),
))
(destino / "ejemplo_notas_credito_2026-10.txt").write_bytes(txt(
    "NC",
    nc(),  # se encuentra
    nc(nro_nc="78".zfill(12), fecha="06/10/2026"),  # mismo comprobante, otra fecha
    nc(nro_nc="79".zfill(12), nro_comprobante="99999".zfill(16), documento=CUIT_CM),  # no se encuentra
))
