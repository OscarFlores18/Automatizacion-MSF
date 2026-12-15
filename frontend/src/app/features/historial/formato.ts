import { Proceso } from '../../shared/models/modelos';

export const ESTADOS_EJECUCION: Record<Proceso['estado'], { texto: string; clase: string; tono: string }> = {
  corriendo: { texto: 'En curso', clase: 'mf-badge-acento', tono: 'acento' },
  terminado: { texto: 'Terminado', clase: 'mf-badge-ok', tono: 'ok' },
  con_pendientes: { texto: 'Con pendientes', clase: 'mf-badge-aviso', tono: 'aviso' },
  error: { texto: 'Con error', clase: 'mf-badge-error', tono: 'error' },
  cancelado: { texto: 'Cancelado', clase: 'mf-badge-tenue', tono: '' },
  cortado: { texto: 'Cortado', clase: 'mf-badge-error', tono: 'error' },
};

/** El de los archivos procesados o el del bot. */
export function icono(p: Proceso): string {
  return /e-ARCIBA|AGIP|bot/i.test(p.titulo) ? 'automatizacion' : 'planilla';
}

/** «Hoy», «Ayer» o «lunes 14 de diciembre» (con el año, si no es este). */
export function nombreDia(iso: string): string {
  const d = new Date(iso);
  const hoy = new Date();
  const medianoche = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dias = Math.round((medianoche(hoy) - medianoche(d)) / 86_400_000);
  if (dias === 0) return 'Hoy';
  if (dias === 1) return 'Ayer';
  const anio = d.getFullYear() === hoy.getFullYear() ? undefined : 'numeric';
  return d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: anio }).replace(',', '');
}

/** «2 min 05 s» entre el inicio y el fin (o ahora, si sigue corriendo). */
export function duracion(p: Proceso): string {
  const fin = p.fin ? new Date(p.fin).getTime() : Date.now();
  const s = Math.max(0, Math.round((fin - new Date(p.inicio).getTime()) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
