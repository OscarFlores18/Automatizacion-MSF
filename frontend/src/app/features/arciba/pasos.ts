import { PasoRevision } from '../../shared/models/modelos';

export interface PasoArciba {
  ruta: string;
  nombre: string;
  icono: string;
  ayuda: string;
  /** Los pasos que una persona revisa y les da el OK (con su Excel parcial). */
  revision?: PasoRevision;
}

/** Los pasos de ARCIBA, en orden. El menú y los botones «anterior / siguiente» salen de acá. */
export const PASOS_ARCIBA: readonly PasoArciba[] = [
  { ruta: '/nueva-ejecucion', nombre: 'Carga de archivos', icono: 'subir', ayuda: 'TXT de SAP + Libro Mayor' },
  { ruta: '/arciba/conciliacion', nombre: 'Conciliación', icono: 'conciliacion', ayuda: 'Coincidencias, notas de crédito y neutralizaciones', revision: 'conciliacion' },
  { ruta: '/arciba/calculo', nombre: 'Cálculo del período', icono: 'planilla', ayuda: 'Pago anterior y total a pagar', revision: 'calculo' },
  { ruta: '/arciba/clasificacion', nombre: 'Clasificación', icono: 'contribuyentes', ayuda: 'CUIT, IB, CM, RS y no inscriptos', revision: 'clasificacion' },
  { ruta: '/arciba/archivos', nombre: 'Archivos finales', icono: 'archivo', ayuda: 'TXT corregido y Excel de auditoría', revision: 'archivos' },
  { ruta: '/arciba/aprobacion', nombre: 'Aprobación', icono: 'ok', ayuda: 'Revisión humana antes de presentar' },
  { ruta: '/arciba/bot', nombre: 'Bot AGIP', icono: 'navegador', ayuda: 'Importación, validación y resultado' },
  { ruta: '/historial', nombre: 'Historial', icono: 'historial', ayuda: 'Ejecuciones, cambios y constancias' },
];
