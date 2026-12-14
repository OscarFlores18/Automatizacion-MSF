import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter, map } from 'rxjs';
import { ProcesoService } from '../core/services/proceso.service';
import { ArcibaService } from '../features/arciba/arciba.service';
import { PASOS_ARCIBA } from '../features/arciba/pasos';
import { Icono } from '../shared/components/icono';
import { SeccionProceso } from '../shared/models/modelos';

interface Seccion {
  ruta: string;
  nombre: string;
  icono: string;
  ayuda: string;
  /** Pantallas que se abren desde esta sección: se ven debajo mientras se está en ella. */
  partes?: readonly { ruta: string; nombre: string; icono: string }[];
  /** Otras pantallas a las que lleva el proceso (sin entrada propia en el menú). */
  tambien?: string[];
  /** Todavía no está hecho: se ve en el menú pero no se puede abrir. */
  proximamente?: boolean;
  /** Los procesos que se ven en esta sección: mientras corre uno, gira el círculo. */
  proceso?: SeccionProceso;
}

const SECCIONES: Seccion[] = [
  {
    ruta: '/nueva-ejecucion',
    nombre: 'ARCIBA',
    icono: 'subir',
    ayuda: 'AGIP · percepciones, retenciones y notas de crédito del mes',
    // Los 8 pasos, numerados: de la carga de archivos al bot de AGIP.
    partes: PASOS_ARCIBA.map((p, i) => ({ ruta: p.ruta, nombre: `${i + 1}. ${p.nombre}`, icono: p.icono })),
    // Pantallas a las que también lleva ARCIBA (sin entrada propia en el menú).
    tambien: ['/automatizacion', '/arciba', '/contribuyentes', '/validaciones', '/hallazgos', '/depuracion'],
    proceso: 'arciba',
  },
  { ruta: '/retenciones', nombre: 'ARBA Retenciones', icono: 'planilla', ayuda: 'ARBA · retenciones quincenales: Excel, TXT y ZIP', proceso: 'retenciones' },
  { ruta: '/percepciones', nombre: 'ARBA Percepciones', icono: 'planilla', ayuda: 'ARBA · percepciones (actividad 7): alícuotas, TXT y ZIP con hash', proceso: 'percepciones' },
  { ruta: '/debito-credito', nombre: 'Débito y Crédito', icono: 'conciliacion', ayuda: 'Xubio y ARCA, ESBA Florida · importes por banco, asiento y compensaciones', proceso: 'debito-credito' },
  { ruta: '/configuracion/credenciales', nombre: 'Credenciales', icono: 'llave', ayuda: 'Las cuentas con las que entran los bots' },
];

/** Menú de arriba: un proceso por impuesto y las credenciales; las pantallas de la sección abierta van en un segundo renglón. */
@Component({
  selector: 'app-sidebar',
  imports: [Icono, RouterLink, RouterLinkActive],
  styles: `
    :host { display: block; color: #fff; }
    nav { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 2px clamp(12px, 2.4vw, 28px) 10px; }
    .sb-item { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 8px; min-width: 130px; height: 34px; padding: 0 14px; border: 1px solid rgba(255, 255, 255, 0.25); border-radius: 8px; background: rgba(255, 255, 255, 0.14); color: #fff; font-size: 0.93rem; font-weight: 700; text-decoration: none; white-space: nowrap; transition: background 0.15s ease, transform 0.15s ease; }
    .sb-item:hover { background: rgba(255, 255, 255, 0.26); transform: translateY(-1px); }
    .sb-item.activo { background: var(--color-panel); border-color: #fff; color: #14264a; box-shadow: inset 0 -3px 0 #06b6d4, 0 6px 16px rgba(6, 20, 50, 0.3); }
    .sb-item.activo:hover { transform: none; }
    .sb-item:focus-visible { outline: 2px solid #8fb3ff; outline-offset: 2px; }
    .sb-num { min-width: 20px; padding: 1px 7px; border-radius: 999px; background: #c53030; color: #fff; font-size: 0.75rem; font-weight: 800; text-align: center; }
    .sb-num.aviso { background: var(--color-aviso); }
    .sb-item.proximo { cursor: default; opacity: 0.55; }
    .sb-item.proximo:hover { background: rgba(255, 255, 255, 0.14); transform: none; }
    .sb-pronto { display: inline-flex; }
    /* Las funciones de la sección abierta aparecen abajo, en un segundo renglón. */
    .sb-sub { order: 1; display: flex; flex-basis: 100%; flex-wrap: wrap; gap: 6px; padding-top: 8px; border-top: 1px solid rgba(255, 255, 255, 0.18); }
    .sb-sub a { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 999px; color: #dbe7fb; font-size: 0.85rem; font-weight: 600; text-decoration: none; white-space: nowrap; }
    .sb-sub a:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
    .sb-sub a.activo { background: rgba(255, 255, 255, 0.22); color: #fff; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.45); }
    .sb-sub .sb-bloq { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 999px; color: rgba(219, 231, 251, 0.5); font-size: 0.85rem; font-weight: 600; white-space: nowrap; cursor: not-allowed; }
    .sb-hecho { color: #7ee2a8; }
    .sb-sub a:focus-visible { outline: 2px solid #8fb3ff; outline-offset: 2px; }
    .sb-giro { width: 12px; height: 12px; border: 2px solid rgba(20, 38, 74, 0.25); border-top-color: currentColor; border-radius: 50%; animation: sb-giro 0.9s linear infinite; }
    @keyframes sb-giro { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .sb-item { transition: none; } .sb-item:hover { transform: none; } .sb-giro { animation-duration: 3s; } }
    @media (max-width: 640px) {
      .sb-item { min-width: 0; }
    }
  `,
  template: `
    <nav aria-label="Secciones">
      @for (s of secciones; track s.ruta) {
        @if (s.proximamente) {
          <span class="sb-item proximo" aria-disabled="true" [title]="s.nombre + ' · próximamente'">
            <span class="sb-texto">{{ s.nombre }}</span>
            <span class="sb-pronto" aria-label="Próximamente"><app-icono nombre="reloj" [tamano]="14" /></span>
          </span>
        } @else {
        <a class="sb-item" [routerLink]="s.ruta" [class.activo]="dentroDe(s)" [attr.aria-current]="url() === s.ruta ? 'page' : null" [title]="s.ayuda">
          <span class="sb-texto">{{ s.nombre }}</span>
          @if (s.proceso && proceso.corriendo() && proceso.de(s.proceso)) { <span class="sb-giro" role="img" aria-label="Trabajando" title="Hay un bot trabajando en esta sección"></span> }
        </a>
        @if (s.partes && dentroDe(s)) {
          <div class="sb-sub">
            @for (p of s.partes; track p.ruta) {
              @if (arciba.bloqueo(p.ruta); as motivo) {
                <span class="sb-bloq" aria-disabled="true" [title]="p.nombre + ' · ' + motivo" [attr.aria-label]="p.nombre + ' (bloqueado: ' + motivo + ')'">
                  <app-icono nombre="candado" [tamano]="14" />
                  <span class="sb-nombre">{{ p.nombre }}</span>
                </span>
              } @else {
                <a [routerLink]="p.ruta" routerLinkActive="activo" ariaCurrentWhenActive="page" [title]="p.nombre" [attr.aria-label]="p.nombre">
                  <app-icono [nombre]="revisado(p.ruta) ? 'ok' : p.icono" [tamano]="15" [class.sb-hecho]="revisado(p.ruta)" />
                  <span class="sb-nombre">{{ p.nombre }}</span>
                </a>
              }
            }
          </div>
        }
        }
      }
    </nav>
  `,
})
export class Sidebar {
  protected readonly proceso = inject(ProcesoService);
  protected readonly arciba = inject(ArcibaService);
  private readonly router = inject(Router);
  protected readonly secciones = SECCIONES;
  protected readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url.split(/[?#]/)[0]),
    ),
    { initialValue: this.router.url.split(/[?#]/)[0] },
  );

  /** El paso tiene el OK de una persona y sigue valiendo. */
  protected revisado(ruta: string): boolean {
    const r = PASOS_ARCIBA.find((p) => p.ruta === ruta)?.revision;
    return !!r && !!this.arciba.datos()?.revision[r].vigente;
  }

  /** La sección o alguna de sus pantallas está abierta. */
  protected dentroDe(s: Seccion): boolean {
    const url = this.url();
    const raiz = '/' + s.ruta.split('/')[1];
    return url.startsWith(raiz) || !!s.partes?.some((p) => url.startsWith(p.ruta)) || !!s.tambien?.some((r) => url.startsWith(r));
  }
}
