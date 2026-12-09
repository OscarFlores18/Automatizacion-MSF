import { Injectable, signal, untracked } from '@angular/core';

export type TipoToast = 'ok' | 'info' | 'aviso' | 'error';

export interface Toast {
  id: number;
  tipo: TipoToast;
  titulo: string;
  detalle?: string;
}

/** Cuánto queda en pantalla cada tipo (ms). Los errores, más: hay que leerlos. */
const DURACION: Record<TipoToast, number> = { ok: 4000, info: 4000, aviso: 6000, error: 8000 };
const MAXIMO = 4;

/**
 * Notificaciones no bloqueantes. Cualquier pantalla las dispara con
 * `inject(ToastService).error('No se pudo…', detalle)`; el contenedor vive en el
 * shell (app.html). Un mismo mensaje repetido no se apila: se renueva.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly lista = signal<Toast[]>([]);
  private siguiente = 0;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  ok(titulo: string, detalle?: string): void {
    this.mostrar('ok', titulo, detalle);
  }
  info(titulo: string, detalle?: string): void {
    this.mostrar('info', titulo, detalle);
  }
  aviso(titulo: string, detalle?: string): void {
    this.mostrar('aviso', titulo, detalle);
  }
  error(titulo: string, detalle?: string): void {
    this.mostrar('error', titulo, detalle);
  }

  /**
   * Se puede llamar desde un effect(): la lista se lee y se escribe sin
   * registrarla como dependencia. Si no, el effect que muestra un toast
   * dependería de la lista que él mismo cambia y se volvería a correr sin fin
   * (la página quedaba trabada cuando el backend no respondía).
   */
  mostrar(tipo: TipoToast, titulo: string, detalle?: string): void {
    untracked(() => {
      const repetido = this.lista().find((t) => t.tipo === tipo && t.titulo === titulo && t.detalle === detalle);
      if (repetido) this.cerrar(repetido.id);
      const toast: Toast = { id: ++this.siguiente, tipo, titulo, detalle };
      this.lista.update((l) => [...l, toast].slice(-MAXIMO));
      this.timers.set(toast.id, setTimeout(() => this.cerrar(toast.id), DURACION[tipo]));
    });
  }

  cerrar(id: number): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    untracked(() => this.lista.update((l) => l.filter((t) => t.id !== id)));
  }
}
