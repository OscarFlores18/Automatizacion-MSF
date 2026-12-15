import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { ArcibaService } from './arciba.service';
import { PASOS_ARCIBA } from './pasos';
import { VistaExcelArciba } from './vista-excel';

/** Marco de cada paso de ARCIBA: título (con el ojo del Excel al lado y el OK en verde a la
 *  derecha), errores, el bloqueo hasta que haya archivos y el OK del paso anterior, y «anterior / siguiente». */
@Component({
  selector: 'app-arciba-marco',
  imports: [Alerta, DatePipe, Encabezado, Icono, RouterLink, VistaExcelArciba],
  styles: `
    :host { display: contents; }
    .am-pie { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; margin-top: 4px; }
    .am-bloqueado { display: grid; justify-items: center; gap: 8px; padding: 36px 16px; text-align: center; color: var(--color-tenue); }
    .am-camino { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin: 10px 0 14px; padding: 0; list-style: none; }
    .am-camino li { display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px 6px 6px; border: 1px solid var(--color-borde); border-radius: 999px; background: #fff; font-size: 0.87rem; font-weight: 600; }
    .am-camino i { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--color-panel-alt); font-size: 0.76rem; font-style: normal; font-weight: 800; }
    .am-camino .hecho { border-color: var(--color-ok-borde); color: var(--color-ok-texto); }
    .am-camino .hecho i { background: var(--color-ok); color: #fff; }
    .am-camino .sigue { border-color: var(--color-acento); color: var(--color-acento-texto); }
    .am-camino .sigue i { background: var(--color-acento); color: #fff; }
    .am-bloqueado strong { color: var(--color-texto, #1f2937); font-size: 1.05rem; }
    .am-hecho { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border: 1px solid #9fd8b4; border-radius: 999px; background: #e9f8ef; color: #1e7a45; font-size: 0.86rem; font-weight: 700; }
    .am-vencido { padding: 6px 12px; border-radius: 999px; background: #fff3dc; color: #9a5b00; font-size: 0.82rem; font-weight: 700; }
    .am-dar { min-height: 46px; padding-inline: 20px; font-size: 1rem; font-weight: 800; animation: am-llamar 2.4s ease-in-out 3; }
    @keyframes am-llamar { 0%, 100% { box-shadow: 0 4px 12px rgba(21, 128, 61, 0.28); } 50% { box-shadow: 0 0 0 6px rgba(22, 163, 74, 0.25), 0 4px 12px rgba(21, 128, 61, 0.28); } }
    @media (prefers-reduced-motion: reduce) { .am-dar { animation: none; } }
  `,
  template: `
    <app-encabezado [titulo]="'ARCIBA · ' + paso().nombre" [bajada]="bajada() || (s.periodo.nombre() ? s.periodo.nombre() + ' · ' : '') + paso().ayuda">
      @if (pasoExcel(); as r) { <app-arciba-vista-excel junto [paso]="r" /> }
      @if (abierto()) {
        @if (estado(); as e) {
          @if (e.vigente) {
            <span class="am-hecho" [title]="'Si cambia algo de este paso, el OK deja de valer.'">
              <app-icono nombre="ok" [tamano]="16" /> Revisado · {{ e.usuario }} · {{ e.fecha | date: 'dd/MM HH:mm' }}
            </span>
            <button type="button" class="mf-btn-link text-sm" [disabled]="trabajando()" (click)="retirar()">Retirar el OK</button>
            @if (siguiente(); as p) { <a class="mf-btn mf-btn-ok" [routerLink]="p.ruta">Seguir a {{ p.nombre }} →</a> }
          } @else {
            @if (e.ok) { <span class="am-vencido" title="Cambió algo después del OK: revisalo de nuevo y volvé a darlo.">Cambió algo después del OK</span> }
            <button type="button" class="mf-btn mf-btn-ok am-dar" [disabled]="trabajando()" (click)="ok()"
              [title]="'Revisá lo de abajo y la vista previa (el ojo).' + (siguiente() ? ' Con el OK se habilita ' + siguiente()!.nombre + '.' : '')">
              <app-icono nombre="ok" [tamano]="18" /> OK, está revisado{{ siguiente() ? ': seguir a ' + siguiente()!.nombre : '' }}
            </button>
          }
        }
      }
    </app-encabezado>
    @if (s.error().length) { <app-alerta nivel="error" [mensajes]="s.error()" [descartable]="true" (cerrado)="s.error.set([])" /> }
    @if (!s.periodo.id()) {
      <section class="mf-panel"><div class="am-bloqueado"><app-icono nombre="candado" [tamano]="28" /><strong>Este paso está bloqueado</strong>
        <p class="m-0">Se habilita cuando cargues el TXT de SAP y el Libro Mayor del mes.</p><a class="mf-btn" routerLink="/nueva-ejecucion">Ir a Carga de archivos</a></div></section>
    } @else if (!s.datos() && !s.sinMayor()) {
      <section class="mf-panel"><p class="mf-sub m-0">Cargando…</p></section>
    } @else if (bloqueo(); as motivo) {
      <section class="mf-panel"><div class="am-bloqueado"><app-icono nombre="candado" [tamano]="28" /><strong>Este paso está bloqueado</strong>
        <p class="m-0">{{ motivo }}</p>
        <ol class="am-camino" aria-label="Lo que hace falta antes">
          @for (c of camino(); track c.ruta; let i = $index) {
            <li [class.hecho]="c.hecho" [class.sigue]="c.ruta === falta()?.ruta"><i aria-hidden="true">{{ c.hecho ? '✓' : i + 1 }}</i>{{ c.nombre }}<span class="sr-only">{{ c.hecho ? ': hecho' : ': falta' }}</span></li>
          }
        </ol>
        @if (falta(); as f) { <a class="mf-btn" [routerLink]="f.ruta">Ir a {{ f.nombre }}</a> }</div></section>
    } @else {
      <ng-content select="[arriba]" />
      <ng-content />
    }
    <nav class="am-pie" aria-label="Pasos de ARCIBA">
      @if (anterior(); as a) { <a class="mf-btn mf-btn-suave" [routerLink]="a.ruta">← {{ a.nombre }}</a> } @else { <span></span> }
      @if (siguiente(); as p) {
        @if (s.bloqueo(p.ruta)) { <span class="mf-btn mf-btn-suave" aria-disabled="true" [title]="s.bloqueo(p.ruta)" style="opacity:.55;cursor:not-allowed"><app-icono nombre="candado" [tamano]="14" /> {{ p.nombre }}</span> }
        @else { <a class="mf-btn" [routerLink]="p.ruta">{{ p.nombre }} →</a> }
      }
    </nav>
  `,
})
export class ArcibaMarco {
  protected readonly s = inject(ArcibaService);
  private readonly router = inject(Router);
  /** Ruta del paso, como en PASOS_ARCIBA. */
  readonly ruta = input.required<string>();
  readonly bajada = input('');
  protected readonly trabajando = signal(false);
  private readonly indice = computed(() => PASOS_ARCIBA.findIndex((p) => p.ruta === this.ruta()));
  protected readonly paso = computed(() => PASOS_ARCIBA[this.indice()]);
  protected readonly anterior = computed(() => PASOS_ARCIBA[this.indice() - 1] ?? null);
  protected readonly siguiente = computed(() => {
    const p = PASOS_ARCIBA[this.indice() + 1];
    return p && p.ruta !== '/historial' ? p : null;
  });
  /** El paso se puede usar: hay período, ya cargó y no está bloqueado. */
  protected readonly abierto = computed(() => !!this.s.periodo.id() && !!(this.s.datos() || this.s.sinMayor()) && !this.bloqueo());
  /** El paso cuyo Excel se ve con el ojo (Archivos finales tiene sus propias vistas). */
  protected readonly pasoExcel = computed(() => {
    const r = this.paso().revision;
    return this.abierto() && r && r !== 'archivos' ? r : null;
  });
  protected readonly bloqueo = computed(() => (this.s.datos() || this.s.sinMayor() ? this.s.bloqueo(this.ruta()) : null));
  /** El primer paso que falta completar para abrir este. */
  protected readonly falta = computed(() => {
    for (const p of PASOS_ARCIBA.slice(0, this.indice())) {
      const d = this.s.datos();
      if (!d) return PASOS_ARCIBA[0];
      if (p.revision && !d.revision[p.revision].vigente) return p;
    }
    return PASOS_ARCIBA[this.indice() - 1] ?? null;
  });
  /** Los pasos anteriores a este, con lo que ya está hecho. */
  protected readonly camino = computed(() => {
    const d = this.s.datos();
    return PASOS_ARCIBA.slice(0, this.indice()).map((p) => ({
      ...p,
      hecho: !!d && (p.revision ? d.revision[p.revision].vigente : p.ruta !== '/arciba/aprobacion' || d.aprobacion.vigente),
    }));
  });
  protected readonly estado = computed(() => {
    const r = this.paso().revision;
    return r ? (this.s.datos()?.revision[r] ?? null) : null;
  });

  protected async ok() {
    const r = this.paso().revision;
    if (!r) return;
    this.trabajando.set(true);
    const hecho = await this.s.darOk(r);
    this.trabajando.set(false);
    const p = this.siguiente();
    if (hecho && p) await this.router.navigate([p.ruta]);
  }

  protected async retirar() {
    const r = this.paso().revision;
    if (!r) return;
    this.trabajando.set(true);
    await this.s.retirarOk(r);
    this.trabajando.set(false);
  }
}
