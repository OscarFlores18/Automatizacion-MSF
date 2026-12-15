import { Proceso } from './models/modelos';

/** Qué pasó en un proceso, en una frase (null si no hay nada para decir). */
export function mensajeFinal(p: Proceso): string | null {
  const mal = ['error', 'con_pendientes'].includes(p.estado);
  // En una ejecución completa, la primera etapa que frenó dice qué falta.
  const freno = mal ? p.etapas?.find((e) => e.estado === 'error' || e.estado === 'bloqueada') : undefined;
  if (freno?.detalle) return freno.detalle;
  const lineas = [...p.registro].reverse().filter((l) => !/^Terminado/.test(l.texto));
  const grave = mal ? lineas.find((l) => l.nivel === 'error') : undefined;
  return (grave ?? lineas.find((l) => l.nivel === 'ok' || l.nivel === 'aviso'))?.texto ?? null;
}
