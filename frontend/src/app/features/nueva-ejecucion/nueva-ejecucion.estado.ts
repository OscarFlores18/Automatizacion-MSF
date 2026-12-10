import { Injectable, signal } from '@angular/core';
import { Deteccion } from '../../shared/models/modelos';

export type Tipo = 'RP' | 'LM';

/**
 * Lo elegido en Nueva ejecución vive acá (y no en la pantalla) para que no se pierda al
 * ir a otra sección y volver. Se borra al iniciar la ejecución.
 */
@Injectable({ providedIn: 'root' })
export class NuevaEjecucionEstado {
  readonly archivos = signal<Partial<Record<Tipo, File>>>({});
  readonly detecciones = signal<Partial<Record<Tipo, Deteccion>>>({});
  readonly fallas = signal<Partial<Record<Tipo, string>>>({});

  limpiar() {
    this.archivos.set({});
    this.detecciones.set({});
    this.fallas.set({});
  }
}
