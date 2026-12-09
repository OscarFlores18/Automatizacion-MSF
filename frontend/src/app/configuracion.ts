import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api, Credencial, Proceso } from './api';
import { Encabezado } from './encabezado';
import { ProcesoService } from './proceso.service';

/**
 * Lo que comparten las secciones de Configuración: las credenciales y la última
 * corrida de un bot. Lo cargan una vez y lo ven el menú y cada sección.
 */
export class EstadoConfiguracion {
  readonly credenciales = signal<Credencial[] | null>(null);
  readonly ultimoBot = signal<Proceso | null>(null);
}

/** Configuración: un menú a la izquierda y cada sección en su propia página. */
@Component({
  imports: [Encabezado, RouterLink, RouterLinkActive, RouterOutlet],
  providers: [EstadoConfiguracion],
  styles: `
    .cg-marco { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 20px; align-items: start; }
    .cg-menu { position: sticky; top: 16px; display: flex; flex-direction: column; gap: 6px; padding: 8px; }
    .cg-item { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid transparent; border-radius: 10px; color: var(--color-texto); text-decoration: none; transition: background 0.15s ease, border-color 0.15s ease; }
    .cg-item:hover { background: var(--color-panel-alt); }
    .cg-item.activo { border-color: rgba(37, 99, 235, 0.35); background: var(--color-info-suave); box-shadow: inset 3px 0 0 var(--color-acento); }
    .cg-icono { display: grid; flex: none; place-items: center; width: 34px; height: 34px; border-radius: 9px; background: linear-gradient(135deg, var(--color-marino), var(--color-acento)); color: #fff; }
    .cg-item.activo .cg-icono { background: linear-gradient(135deg, var(--color-acento), var(--color-vivo)); }
    .cg-texto { display: flex; min-width: 0; flex-direction: column; }
    .cg-texto strong { font-size: 0.92rem; }
    .cg-texto span { color: var(--color-tenue); font-size: 0.75rem; }
    @media (max-width: 760px) {
      .cg-marco { grid-template-columns: minmax(0, 1fr); }
      .cg-menu { position: static; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .cg-item { min-width: 0; padding: 8px; }
      .cg-texto span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    }
  `,
  template: `
    <app-encabezado titulo="Configuración" bajada="Las cuentas con las que entran los bots y cómo se comportan. No son para entrar a esta página." />

    <div class="cg-marco mt-4">
      <nav class="mf-panel cg-menu" aria-label="Secciones de configuración" data-tour="secciones-config">
        <a class="cg-item" routerLink="credenciales" routerLinkActive="activo" ariaCurrentWhenActive="page">
          <span class="cg-icono" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
          </span>
          <span class="cg-texto">
            <strong>Credenciales</strong>
            <span>{{ resumenCredenciales() }}</span>
          </span>
        </a>
        <a class="cg-item" routerLink="agip" routerLinkActive="activo" ariaCurrentWhenActive="page">
          <span class="cg-icono" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="8" width="14" height="11" rx="2" /><path d="M12 4v4M9 13h.01M15 13h.01M9 16h6" /></svg>
          </span>
          <span class="cg-texto">
            <strong>AGIP y bots</strong>
            <span>{{ resumenBots() }}</span>
          </span>
        </a>
      </nav>

      <div class="min-w-0"><router-outlet /></div>
    </div>
  `,
})
export class Configuracion {
  private readonly api = inject(Api);
  private readonly estado = inject(EstadoConfiguracion);
  private readonly proceso = inject(ProcesoService);

  protected readonly resumenCredenciales = computed(() => {
    const lista = this.estado.credenciales();
    if (!lista) return 'Cargando…';
    return `${lista.filter((c) => c.tiene_clave).length} de ${lista.length} cargadas`;
  });

  protected readonly resumenBots = computed(() => {
    const actual = this.proceso.actual();
    if (actual?.periodo === 'general' && actual.estado === 'corriendo') return `Corriendo: ${actual.titulo}`;
    const p = actual?.periodo === 'general' ? actual : this.estado.ultimoBot();
    if (!p) return 'Empresa, pausa y bots';
    const estados: Record<string, string> = { terminado: 'terminó bien', error: 'con error', cancelado: 'cancelado', cortado: 'cortado' };
    return `Último: ${estados[p.estado] ?? p.estado}`;
  });

  constructor() {
    this.api.get<Credencial[]>('credenciales').then((c) => this.estado.credenciales.set(c), () => this.estado.credenciales.set([]));
    this.api.get<Proceso[]>('bots/procesos').then((l) => this.estado.ultimoBot.set(l[0] ?? null), () => {});
  }
}
