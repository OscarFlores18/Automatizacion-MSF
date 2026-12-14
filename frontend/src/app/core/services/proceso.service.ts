import { Injectable, computed, inject, signal } from '@angular/core';
import { Api } from './api';
import { Proceso, SeccionProceso } from '../../shared/models/modelos';

/**
 * El proceso en segundo plano (uno a la vez en toda la app). Mientras corre se
 * pregunta su avance cada segundo; lo ven la pantalla del período y el encabezado.
 */
@Injectable({ providedIn: 'root' })
export class ProcesoService {
  private readonly api = inject(Api);
  readonly actual = signal<Proceso | null>(null);
  readonly corriendo = computed(() => this.actual()?.estado === 'corriendo');
  /** Ya se preguntó al backend al menos una vez (para no mostrar «nada en curso» antes de saber). */
  readonly consultado = signal(false);
  private reloj: ReturnType<typeof setTimeout> | undefined;
  /** Se avisa cuando termina (para refrescar la pantalla). */
  private readonly alTerminar = new Set<(p: Proceso) => void>();

  constructor() {
    void this.consultar();
  }

  /** La ejecución completa del período. `comparar`: leer e-ARCIBA para comparar (solo lee). */
  async iniciar(periodo: string, comparar = true): Promise<void> {
    this.actual.set(await this.api.post<Proceso>(`periodos/${periodo}/procesar`, { comparar }));
    this.programar();
  }

  /** Abre Chrome, entra a AGIP con la cuenta miBA y guarda una captura. */
  async probarAgip(): Promise<void> {
    this.actual.set(await this.api.post<Proceso>('bots/agip/probar'));
    this.programar();
  }

  /** Lee las DDJJ de e-ARCIBA (solo lee). */
  async consultarEarciba(): Promise<void> {
    this.actual.set(await this.api.post<Proceso>('bots/earciba/consultar'));
    this.programar();
  }

  /** Muestra en ARBA el recorrido hasta el formulario de la quincena. No crea ni sube nada. */
  async recorrerArba(periodo: string): Promise<void> {
    this.actual.set(await this.api.post<Proceso>(`bots/arba/recorrer?periodo=${periodo}`));
    this.programar();
  }

  /** Percepciones (actividad 7): llega a año, mes y quincena, espera 5 segundos y frena. */
  async recorrerArbaPercepciones(periodo: string): Promise<void> {
    this.actual.set(await this.api.post<Proceso>(`bots/arba/percepciones?periodo=${periodo}`));
    this.programar();
  }

  /** El proceso actual, solo si es de esa sección: lo de una no se muestra en otra. */
  de(seccion: SeccionProceso): Proceso | null {
    const p = this.actual();
    return p?.seccion === seccion ? p : null;
  }

  async cancelar(): Promise<void> {
    this.actual.set(await this.api.post<Proceso | null>('proceso/cancelar'));
  }

  /** Empieza a seguir el proceso que se acaba de lanzar desde otra parte (por ejemplo, el bot de e-ARCIBA). */
  seguir(): void {
    void this.consultar();
  }

  /** Devuelve cómo dejar de escuchar. */
  escuchar(fn: (p: Proceso) => void): () => void {
    this.alTerminar.add(fn);
    return () => this.alTerminar.delete(fn);
  }

  private async consultar(): Promise<void> {
    try {
      const antes = this.actual();
      const p = await this.api.get<Proceso | null>('proceso');
      this.actual.set(p);
      this.consultado.set(true);
      if (p?.estado === 'corriendo') this.programar();
      else if (p && antes?.id === p.id && antes.estado === 'corriendo') this.alTerminar.forEach((fn) => fn(p));
    } catch {
      // Sin backend no hay avance que mostrar; la pantalla ya muestra el error.
      if (this.corriendo()) this.programar();
    }
  }

  private programar(): void {
    clearTimeout(this.reloj);
    this.reloj = setTimeout(() => void this.consultar(), 1000);
  }
}
