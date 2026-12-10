import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { PeriodoActivoService } from '../core/services/periodo-activo.service';
import { ProcesoService } from '../core/services/proceso.service';
import { Icono } from '../shared/components/icono';

interface Seccion {
  ruta: string;
  nombre: string;
  icono: string;
  ayuda: string;
  /** Todavía no está hecho: se ve en el menú pero no se puede abrir. */
  proximamente?: boolean;
}

interface Grupo {
  /** Sin nombre: las secciones van sueltas, sin título arriba. */
  nombre?: string;
  secciones: Seccion[];
}

/** Control Tributario: una plataforma con un proceso por impuesto y las secciones que comparten. */
const GRUPOS: Grupo[] = [
  {
    nombre: 'Procesos impositivos',
    secciones: [
      { ruta: '/nueva-ejecucion', nombre: 'ARCIBA', icono: 'subir', ayuda: 'AGIP · percepciones, retenciones y notas de crédito del mes' },
      { ruta: '/retenciones', nombre: 'ARBA Retenciones', icono: 'planilla', ayuda: 'ARBA · retenciones quincenales: Excel, TXT y ZIP' },
      { ruta: '/percepciones', nombre: 'ARBA Percepciones', icono: 'planilla', ayuda: 'ARBA · percepciones (actividad 7): alícuotas, TXT y ZIP con hash' },
      { ruta: '/debito-credito', nombre: 'Débito y Crédito', icono: 'conciliacion', ayuda: 'Próximamente · ARCA, ESBA Florida', proximamente: true },
    ],
  },
  {
    secciones: [
      { ruta: '/conciliacion', nombre: 'Archivos y conciliaciones', icono: 'conciliacion', ayuda: 'Notas de crédito contra sus comprobantes' },
      { ruta: '/validaciones', nombre: 'Validaciones', icono: 'validaciones', ayuda: 'Los controles que hizo el sistema' },
      { ruta: '/automatizacion', nombre: 'Automatizaciones', icono: 'automatizacion', ayuda: 'Lo que hacen los bots en AGIP y ARBA' },
      { ruta: '/hallazgos', nombre: 'Hallazgos', icono: 'hallazgos', ayuda: 'Errores y avisos para resolver' },
      { ruta: '/historial', nombre: 'Historial', icono: 'historial', ayuda: 'Todas las ejecuciones anteriores' },
      { ruta: '/configuracion', nombre: 'Configuración', icono: 'configuracion', ayuda: 'Credenciales, navegador y seguridad' },
    ],
  },
];

const CLAVE = 'arciba-menu-colapsado';

/** Navegación lateral: siempre visible, con la sección activa marcada. Se puede achicar a íconos. */
@Component({
  selector: 'app-sidebar',
  imports: [Icono, RouterLink, RouterLinkActive],
  host: { '[class.colapsado]': 'colapsado()' },
  styles: `
    :host { display: flex; flex-direction: column; width: 264px; background: var(--color-marino); color: #c9d4e3; transition: width 0.15s ease; }
    :host(.colapsado) { width: 64px; }
    .sb-marca { display: flex; align-items: center; gap: 10px; height: 60px; padding: 0 16px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); color: #fff; text-decoration: none; }
    .sb-logo { display: grid; flex: none; place-items: center; width: 32px; height: 32px; border-radius: 8px; background: var(--color-acento); font-size: 0.8rem; font-weight: 800; letter-spacing: 0.5px; }
    .sb-marca strong { font-size: 1rem; font-weight: 800; letter-spacing: 0.01em; white-space: nowrap; }
    .sb-marca span { color: #8fa3bd; font-weight: 600; }
    nav { display: flex; flex: 1; flex-direction: column; gap: 2px; padding: 12px 10px; overflow-y: auto; }
    .sb-item { position: relative; display: flex; align-items: center; gap: 12px; height: 40px; padding: 0 12px; border-radius: 8px; color: #c9d4e3; font-size: 0.92rem; font-weight: 600; text-decoration: none; white-space: nowrap; }
    .sb-item:hover { background: rgba(255, 255, 255, 0.06); color: #fff; }
    .sb-item.activo { background: rgba(36, 121, 197, 0.22); color: #fff; }
    .sb-item.activo::before { content: ''; position: absolute; left: -10px; top: 8px; bottom: 8px; width: 3px; border-radius: 0 3px 3px 0; background: var(--color-acento); }
    .sb-item:focus-visible { outline: 2px solid var(--color-vivo); outline-offset: -2px; }
    .sb-texto { flex: 1; overflow: hidden; text-overflow: ellipsis; }
    .sb-num { min-width: 20px; padding: 1px 6px; border-radius: 999px; background: #c53030; color: #fff; font-size: 0.72rem; font-weight: 800; text-align: center; }
    .sb-num.aviso { background: var(--color-aviso); }
    .sb-grupo { margin: 10px 12px 4px; color: #7f93ad; font-size: 0.68rem; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; white-space: nowrap; }
    .sb-grupo:first-child { margin-top: 2px; }
    .sb-corte { height: 1px; margin: 10px 6px; background: rgba(255, 255, 255, 0.08); }
    .sb-item.proximo { cursor: default; opacity: 0.55; }
    .sb-item.proximo:hover { background: transparent; color: #c9d4e3; }
    .sb-pronto { display: inline-flex; color: #8fa3bd; }
    .sb-giro { width: 12px; height: 12px; border: 2px solid rgba(255, 255, 255, 0.3); border-top-color: #fff; border-radius: 50%; animation: sb-giro 0.9s linear infinite; }
    :host(.colapsado) .sb-texto, :host(.colapsado) .sb-num, :host(.colapsado) .sb-marca strong, :host(.colapsado) .sb-pronto, :host(.colapsado) .sb-grupo { display: none; }
    :host(.colapsado) .sb-item { justify-content: center; padding: 0; }
    :host(.colapsado) .sb-marca { justify-content: center; padding: 0; }
    :host(.colapsado) .sb-giro { position: absolute; top: 4px; right: 6px; width: 9px; height: 9px; }
    .sb-pie { padding: 10px; border-top: 1px solid rgba(255, 255, 255, 0.08); }
    .sb-colapsar { display: flex; align-items: center; gap: 12px; width: 100%; height: 36px; padding: 0 12px; border: 0; border-radius: 8px; background: transparent; color: #8fa3bd; font: inherit; font-size: 0.85rem; cursor: pointer; }
    .sb-colapsar:hover { background: rgba(255, 255, 255, 0.06); color: #fff; }
    :host(.colapsado) .sb-colapsar { justify-content: center; padding: 0; }
    @keyframes sb-giro { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { :host { transition: none; } .sb-giro { animation-duration: 3s; } }
    @media (max-width: 860px) {
      :host, :host(.colapsado) { width: auto; flex-direction: row; }
      .sb-marca, .sb-pie { display: none; }
      nav { flex-direction: row; padding: 6px; overflow-x: auto; }
      .sb-item { flex: none; }
      .sb-item.activo::before { display: none; }
      .sb-num { display: none; }
      .sb-grupo, .sb-corte, .sb-item.proximo { display: none; }
    }
  `,
  template: `
    <a class="sb-marca" routerLink="/nueva-ejecucion" title="Control Tributario">
      <span class="sb-logo" aria-hidden="true">CT</span>
      <strong>Control <span>Tributario</span></strong>
    </a>
    <nav aria-label="Secciones">
      @for (g of grupos; track $index) {
        @if (g.nombre) { <div class="sb-grupo" role="presentation">{{ g.nombre }}</div> } @else if (!$first) { <div class="sb-corte" role="presentation"></div> }
        @for (s of g.secciones; track s.ruta) {
          @if (s.proximamente) {
            <span class="sb-item proximo" aria-disabled="true" [title]="s.nombre + ' · próximamente'">
              <app-icono [nombre]="s.icono" [tamano]="19" />
              <span class="sb-texto">{{ s.nombre }}</span>
              <span class="sb-pronto" aria-label="Próximamente"><app-icono nombre="reloj" [tamano]="14" /></span>
            </span>
          } @else {
            <a class="sb-item" [routerLink]="s.ruta" routerLinkActive="activo" ariaCurrentWhenActive="page" [title]="colapsado() ? s.nombre : s.ayuda">
              <app-icono [nombre]="s.icono" [tamano]="19" />
              <span class="sb-texto">{{ s.nombre }}</span>
              @switch (s.ruta) {
                @case ('/conciliacion') { @if (pendientes()) { <span class="sb-num aviso" [title]="pendientes() + ' por decidir'">{{ pendientes() }}</span> } }
                @case ('/hallazgos') { @if (errores()) { <span class="sb-num" [title]="errores() + ' errores'">{{ errores() }}</span> } }
                @case ('/automatizacion') { @if (proceso.corriendo()) { <span class="sb-giro" aria-label="Hay un proceso en curso"></span> } }
              }
            </a>
          }
        }
      }
    </nav>
    <div class="sb-pie">
      <button type="button" class="sb-colapsar" (click)="alternar()" [attr.aria-expanded]="!colapsado()" [title]="colapsado() ? 'Mostrar los nombres' : 'Achicar el menú'">
        <app-icono [nombre]="colapsado() ? 'expandir' : 'colapsar'" />
        <span class="sb-texto">Achicar el menú</span>
      </button>
    </div>
  `,
})
export class Sidebar {
  protected readonly proceso = inject(ProcesoService);
  private readonly periodo = inject(PeriodoActivoService);
  protected readonly grupos = GRUPOS;
  protected readonly colapsado = signal(localStorage.getItem(CLAVE) === '1');
  protected readonly pendientes = computed(() => this.periodo.resumen()?.notas_pendientes ?? 0);
  protected readonly errores = computed(() => this.periodo.resumen()?.errores ?? 0);

  protected alternar(): void {
    this.colapsado.update((c) => !c);
    localStorage.setItem(CLAVE, this.colapsado() ? '1' : '0');
  }
}
