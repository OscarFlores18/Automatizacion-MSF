import { VistaExcel } from '../../shared/models/modelos';

/** La columna «Línea» de las hojas del TXT, en las vistas previas del Excel: se muestra con otro nombre
 *  y separada, para que no se confunda con el número de fila de la grilla. El archivo no cambia. */
export const TITULO_LINEA = 'N° línea TXT';
export const AYUDA_LINEA = 'Número de línea en el TXT de SAP. No es el número de fila del Excel.';

/** Si la primera columna de la hoja es la línea del TXT (la hoja «Libro Mayor» no la tiene). */
export function tieneLinea(h: VistaExcel | null): boolean {
  return h?.filas[0]?.celdas[0]?.v === 'Línea';
}

/** Ancho fijo y centrada. La franja de la numeración de filas va con sombra: un borde no acompaña a la celda fija al desplazarse. */
export const ESTILOS_LINEA = `
  th.n, td.n, tr.marcada td.n { box-shadow: inset -4px 0 0 #aab4c3; padding-right: 10px; }
  th.n, td.n { font-size: 0.7rem; color: #7a8494; user-select: none; }
  th.linea, td.linea { box-sizing: border-box; width: 112px; min-width: 112px; max-width: 112px; text-align: center; }
  td.linea { font-weight: 700; font-variant-numeric: tabular-nums; }
`;
