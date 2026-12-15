import { Component, inject, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/services/api';
import { AvisoActualizacion } from '../shared/components/aviso-actualizacion';
import { Icono } from '../shared/components/icono';

/** Fila de arriba del encabezado: el nombre a la izquierda y la ayuda a la derecha. */
@Component({
  selector: 'app-topbar',
  imports: [AvisoActualizacion, Icono, RouterLink],
  styles: `
    :host { display: flex; align-items: center; gap: 10px; height: 50px; padding: 0 clamp(12px, 2.4vw, 28px); color: #fff; }
    .tb-icono:focus-visible, .tb-marca:focus-visible { outline: 2px solid var(--color-vivo); outline-offset: 2px; }
    .tb-marca { display: flex; align-items: center; gap: 10px; color: #fff; text-decoration: none; }
    .tb-logo { display: grid; flex: none; place-items: center; width: 32px; height: 32px; border-radius: 8px; background: var(--color-acento); font-size: 0.8rem; font-weight: 800; letter-spacing: 0.5px; }
    .tb-marca strong { font-size: 1.2rem; font-weight: 800; letter-spacing: 0.01em; white-space: nowrap; }
    .tb-marca strong span { color: #bcd3f5; font-weight: 600; }
    .tb-version { align-self: flex-end; margin-bottom: 3px; color: #9db4d8; font-size: 0.74rem; font-weight: 600; }
    app-aviso-actualizacion { margin-left: auto; }
    .tb-icono { display: grid; place-items: center; width: 36px; height: 36px; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 50%; background: rgba(255, 255, 255, 0.12); color: #fff; cursor: pointer; }
    .tb-icono:hover { border-color: #fff; color: #fff; }
  `,
  template: `
    <a class="tb-marca" routerLink="/nueva-ejecucion" title="Control Tributario">
      <span class="tb-logo" aria-hidden="true">CT</span>
      <strong>Control <span>Tributario</span></strong>
      @if (version(); as v) { <span class="tb-version" [title]="v.compilado ? 'Versión ' + v.version + ', armada el ' + v.compilado : 'Versión ' + v.version">v{{ v.version }}</span> }
    </a>
    <app-aviso-actualizacion />
    <button type="button" class="tb-icono" data-tour="ayuda-recorrido" (click)="ayuda.emit()" aria-label="Ayuda: cómo se usa esta pantalla" title="Ayuda: cómo se usa esta pantalla">
      <app-icono nombre="ayuda" />
    </button>
  `,
})
export class Topbar {
  readonly ayuda = output<void>();
  protected readonly version = signal<{ version: string; compilado: string | null } | null>(null);

  constructor() {
    inject(Api).get<{ version: string; compilado: string | null }>('version').then((v) => this.version.set(v), () => undefined);
  }
}
