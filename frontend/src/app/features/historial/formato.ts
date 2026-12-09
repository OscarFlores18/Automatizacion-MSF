import { Proceso } from '../../shared/models/modelos';

export const ESTADOS_EJECUCION: Record<Proceso['estado'], { texto: string; clase: string }> = {
  corriendo: { texto: 'En curso', clase: 'mf-badge-acento' },
  terminado: { texto: 'Terminado', clase: 'mf-badge-ok' },
  con_pendientes: { texto: 'Con pendientes', clase: 'mf-badge-aviso' },
  error: { texto: 'Con error', clase: 'mf-badge-error' },
  cancelado: { texto: 'Cancelado', clase: 'mf-badge-tenue' },
  cortado: { texto: 'Cortado', clase: 'mf-badge-error' },
};

/** «2 min 05 s» entre el inicio y el fin (o ahora, si sigue corriendo). */
export function duracion(p: Proceso): string {
  const fin = p.fin ? new Date(p.fin).getTime() : Date.now();
  const s = Math.max(0, Math.round((fin - new Date(p.inicio).getTime()) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
