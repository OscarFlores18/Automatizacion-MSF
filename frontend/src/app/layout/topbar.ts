import { Component, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icono } from '../shared/components/icono';

/** Fila de arriba del encabezado: el nombre a la izquierda y la ayuda a la derecha. */
@Component({
  selector: 'app-topbar',
  imports: [Icono, RouterLink],
  styles: `
    :host { display: flex; align-items: center; gap: 10px; height: 50px; padding: 0 clamp(12px, 2.4vw, 28px); color: #fff; }
    .tb-icono:focus-visible, .tb-marca:focus-visible { outline: 2px solid var(--color-vivo); outline-offset: 2px; }
    .tb-marca { display: flex; align-items: center; gap: 10px; color: #fff; text-decoration: none; }
    .tb-logo { display: grid; flex: none; place-items: center; width: 32px; height: 32px; border-radius: 8px; background: var(--color-acento); font-size: 0.8rem; font-weight: 800; letter-spacing: 0.5px; }
    .tb-marca strong { font-size: 1.2rem; font-weight: 800; letter-spacing: 0.01em; white-space: nowrap; }
    .tb-marca strong span { color: #bcd3f5; font-weight: 600; }
    .tb-icono { display: grid; place-items: center; width: 36px; height: 36px; margin-left: auto; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 50%; background: rgba(255, 255, 255, 0.12); color: #fff; cursor: pointer; }
    .tb-icono:hover { border-color: #fff; color: #fff; }
  `,
  template: `
    <a class="tb-marca" routerLink="/nueva-ejecucion" title="Control Tributario">
      <span class="tb-logo" aria-hidden="true">CT</span>
      <strong>Control <span>Tributario</span></strong>
    </a>
    <button type="button" class="tb-icono" data-tour="ayuda-recorrido" (click)="ayuda.emit()" aria-label="Ayuda: cómo se usa esta pantalla" title="Ayuda: cómo se usa esta pantalla">
      <app-icono nombre="ayuda" />
    </button>
  `,
})
export class Topbar {
  readonly ayuda = output<void>();
}
