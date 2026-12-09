import { Injectable, computed, inject, signal } from '@angular/core';
import { Resumen, nombrePeriodo } from '../../shared/models/modelos';
import { Api } from './api';

const CLAVE = 'arciba-periodo-activo';

/**
 * El período con el que se está trabajando. Lo eligen la barra superior y Nueva ejecución;
 * lo usan Conciliación, Validaciones, Hallazgos y Automatización. Queda guardado en el navegador.
 */
@Injectable({ providedIn: 'root' })
export class PeriodoActivoService {
  private readonly api = inject(Api);
  /** Todos los períodos, del más nuevo al más viejo. null mientras carga. */
  readonly lista = signal<Resumen[] | null>(null);
  private readonly elegido = signal<string | null>(localStorage.getItem(CLAVE));

  /** El elegido si existe; si no, el más nuevo. */
  readonly id = computed(() => {
    const lista = this.lista() ?? [];
    const e = this.elegido();
    return lista.some((p) => p.id === e) ? e : (lista[0]?.id ?? null);
  });
  readonly resumen = computed(() => this.lista()?.find((p) => p.id === this.id()) ?? null);
  readonly nombre = computed(() => (this.id() ? nombrePeriodo(this.id()!) : null));

  constructor() {
    void this.refrescar();
  }

  elegir(id: string): void {
    this.elegido.set(id);
    localStorage.setItem(CLAVE, id);
  }

  async refrescar(): Promise<void> {
    try {
      this.lista.set(await this.api.get<Resumen[]>('periodos'));
    } catch {
      this.lista.update((l) => l ?? []);
    }
  }
}
