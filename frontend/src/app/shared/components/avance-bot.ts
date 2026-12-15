import { Component, OnDestroy, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProcesoService } from '../../core/services/proceso.service';
import { Proceso } from '../models/modelos';
import { Icono } from './icono';
import { PasosProceso } from './pasos-proceso';

const TITULOS: Record<Proceso['estado'], string> = {
  corriendo: 'Trabajando…',
  terminado: 'Listo',
  con_pendientes: 'Terminó, pero hay algo para revisar',
  error: 'No pudo terminar',
  cancelado: 'Lo cancelaste',
  cortado: 'Se cortó porque se cerró el programa',
};

/**
 * Qué está haciendo un bot, dicho para quien lo usa: cómo va, en qué paso está y qué pasó al
 * final. El paso a paso queda plegado. Es el mismo en todas las secciones.
 */
@Component({
  selector: 'app-avance-bot',
  imports: [Icono, PasosProceso, RouterLink],
  host: { class: 'block min-w-0' },
  styles: `
    .ab { display: flex; flex-direction: column; gap: 12px; padding: 14px; border: 1px solid var(--color-borde); border-left-width: 4px; border-radius: 10px; background: var(--color-panel); }
    .ab[data-tono='acento'] { border-left-color: var(--color-acento); }
    .ab[data-tono='ok'] { border-left-color: var(--color-ok); }
    .ab[data-tono='aviso'] { border-left-color: var(--color-aviso); }
    .ab[data-tono='error'] { border-left-color: var(--color-error); }
    .ab-cabeza { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
    .ab-punto { display: grid; flex: none; place-items: center; width: 40px; height: 40px; border-radius: 50%; }
    [data-tono='acento'] .ab-punto { background: var(--color-info-suave); color: var(--color-acento); }
    [data-tono='ok'] .ab-punto { background: var(--color-ok-suave); color: var(--color-ok); }
    [data-tono='aviso'] .ab-punto { background: var(--color-aviso-suave); color: var(--color-aviso); }
    [data-tono='error'] .ab-punto { background: var(--color-error-suave); color: var(--color-error); }
    .ab-giro { width: 20px; height: 20px; border: 3px solid currentColor; border-top-color: transparent; border-radius: 50%; animation: ab-giro 0.9s linear infinite; }
    .ab-titulo { margin: 0; color: var(--color-texto); font-size: 1rem; font-weight: 800; letter-spacing: normal; text-transform: none; }
    .ab-sub { margin: 0; color: var(--color-tenue); font-size: 0.82rem; }
    .ab-paso { display: flex; justify-content: space-between; gap: 10px; margin: 0 0 6px; font-size: 0.86rem; }
    .ab-paso b { overflow-wrap: anywhere; }
    .ab-paso span { flex: none; color: var(--color-tenue); }
    .ab-mensaje { margin: 0; font-size: 0.9rem; overflow-wrap: anywhere; }
    .ab-atencion { margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--color-aviso-suave); color: var(--color-aviso-texto); font-size: 0.88rem; font-weight: 600; }
    details summary { width: fit-content; color: var(--color-acento-texto); cursor: pointer; font-size: 0.84rem; font-weight: 600; }
    .ab-pasos { max-height: 340px; margin-top: 12px; overflow: auto; }
    @keyframes ab-giro { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .ab-giro { animation-duration: 3s; } }
  `,
  template: `
    @let p = proceso();
    <div class="ab" [attr.data-tono]="tono()">
      <div class="ab-cabeza">
        <span class="ab-punto" aria-hidden="true">
          @if (corriendo()) { <span class="ab-giro"></span> } @else { <app-icono [nombre]="icono()" [tamano]="22" [trazo]="2.5" /> }
        </span>
        <div class="min-w-0 flex-1" aria-live="polite">
          <h3 class="ab-titulo">{{ titulo() }}</h3>
          <p class="ab-sub">{{ nombre() }} · {{ tiempo() }}</p>
        </div>
        @if (corriendo()) {
          <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="p.cancelar_pedido" (click)="servicio.cancelar()">{{ p.cancelar_pedido ? 'Cancelando…' : 'Cancelar' }}</button>
        }
      </div>

      @if (corriendo()) {
        @if (p.total && conBarra()) {
          <div>
            <p class="ab-paso"><b>{{ p.paso }}</b><span>Paso {{ p.actual }} de {{ p.total }}</span></p>
            <div class="pr-barra" role="progressbar" [attr.aria-label]="'Avance: ' + p.paso" [attr.aria-valuenow]="p.actual" aria-valuemin="0" [attr.aria-valuemax]="p.total"><span [style.width.%]="porcentaje()"></span></div>
          </div>
        }
        @if (atencion(); as a) { <p class="ab-atencion" role="alert">{{ a }}</p> }
        @else { <p class="ab-sub">Se abre una ventana de Chrome en esta PC. No la cierres: el bot la usa y la cierra solo.</p> }
      } @else if (mensaje(); as m) {
        <p class="ab-mensaje">{{ m }}</p>
      }

      <ng-content />

      <div class="flex flex-wrap items-start justify-between gap-2">
        <details class="min-w-0 flex-1">
          <summary>Ver paso a paso</summary>
          <div class="ab-pasos"><app-pasos-proceso [proceso]="p" /></div>
        </details>
        @if (!corriendo()) { <a class="text-sm" routerLink="/automatizacion">Ver capturas</a> }
      </div>
    </div>
  `,
})
export class AvanceBot implements OnDestroy {
  protected readonly servicio = inject(ProcesoService);
  readonly proceso = input.required<Proceso>();
  /** «Bot de Xubio», «Bot de AGIP»… */
  readonly nombre = input('Bot');
  /** Cómo se dice que terminó bien, si «Listo» confunde (los de ARBA frenan antes de subir). */
  readonly alTerminar = input('');

  /** En falso si la pantalla muestra su propia barra (la búsqueda de CUIT). */
  readonly conBarra = input(true);

  private readonly ahora = signal(Date.now());
  private readonly reloj = setInterval(() => this.corriendo() && this.ahora.set(Date.now()), 1000);

  protected readonly corriendo = computed(() => this.proceso().estado === 'corriendo');
  protected readonly titulo = computed(() => {
    const p = this.proceso();
    return (p.estado === 'terminado' && this.alTerminar()) || TITULOS[p.estado];
  });
  protected readonly tono = computed(
    () => ({ corriendo: 'acento', terminado: 'ok', con_pendientes: 'aviso', error: 'error', cancelado: 'aviso', cortado: 'error' })[this.proceso().estado],
  );
  protected readonly icono = computed(() => ({ ok: 'ok', error: 'cerrar' })[this.tono() as string] ?? 'hallazgos');

  protected readonly tiempo = computed(() => {
    const p = this.proceso();
    const fin = p.fin ? new Date(p.fin).getTime() : this.ahora();
    const s = Math.max(0, Math.round((fin - new Date(p.inicio).getTime()) / 1000));
    const texto = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
    if (!p.fin) return `hace ${texto}`;
    const dia = new Date(p.inicio).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    return `${dia} · tardó ${texto}`;
  });

  /** Si el paso va contando («3 de 20»), la barra avanza también adentro del paso. */
  protected readonly porcentaje = computed(() => {
    const p = this.proceso();
    const m = p.paso.match(/: (\d+) de (\d+)/);
    const dentro = m ? +m[1] / +m[2] : 0.5;
    return (100 * (p.actual - 1 + dentro)) / p.total;
  });

  /** Mientras corre: lo último que necesita que la persona haga o sepa (un captcha, AGIP que no contesta). */
  protected readonly atencion = computed(() => {
    const ultima = this.proceso().registro.at(-1);
    return ultima?.nivel === 'aviso' ? ultima.texto : null;
  });

  /** Al terminar: qué pasó, en una frase. */
  protected readonly mensaje = computed(() => {
    const p = this.proceso();
    const lineas = [...p.registro].reverse().filter((l) => !/^Terminado/.test(l.texto));
    const grave = ['error', 'con_pendientes'].includes(p.estado) ? lineas.find((l) => l.nivel === 'error') : undefined;
    return (grave ?? lineas.find((l) => l.nivel === 'ok' || l.nivel === 'aviso'))?.texto ?? null;
  });

  ngOnDestroy(): void {
    clearInterval(this.reloj);
  }
}
