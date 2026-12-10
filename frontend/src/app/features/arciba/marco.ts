import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { ArcibaService } from './arciba.service';
import { PASOS_ARCIBA } from './pasos';
import { VistaExcelArciba } from './vista-excel';

/** Marco de cada paso de ARCIBA: título, errores, el bloqueo hasta que haya archivos y el OK del paso
 *  anterior, la vista previa del Excel, el OK de este paso y «anterior / siguiente». */
@Component({
  selector: 'app-arciba-marco',
  imports: [Alerta, DatePipe, Encabezado, Icono, RouterLink, VistaExcelArciba],
  styles: `
    :host { display: contents; }
    .am-pie { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; margin-top: 4px; }
    .am-bloqueado { display: grid; justify-items: center; gap: 8px; padding: 36px 16px; text-align: center; color: var(--color-tenue); }
    .am-bloqueado strong { color: var(--color-texto, #1f2937); font-size: 1.05rem; }
    .am-ok { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; border-left: 4px solid var(--color-acento, #2b7bd3); }
    .am-ok.hecho { border-left-color: #2f9e5b; background: #f1faf4; }
    .am-ok.vencido { border-left-color: var(--color-aviso, #d97706); background: #fff8eb; }
    .am-ok p { margin: 0; }
  `,
  template: `
    <app-encabezado [titulo]="'ARCIBA · ' + paso().nombre" [bajada]="bajada() || (s.periodo.nombre() ? s.periodo.nombre() + ' · ' : '') + paso().ayuda" />
    @if (s.error().length) { <app-alerta nivel="error" [mensajes]="s.error()" [descartable]="true" (cerrado)="s.error.set([])" /> }
    @if (!s.periodo.id()) {
      <section class="mf-panel"><div class="am-bloqueado"><app-icono nombre="candado" [tamano]="28" /><strong>Este paso está bloqueado</strong>
        <p class="m-0">Se habilita cuando cargues el TXT de SAP y el Libro Mayor del mes.</p><a class="mf-btn" routerLink="/nueva-ejecucion">Ir a Carga de archivos</a></div></section>
    } @else if (!s.datos() && !s.sinMayor()) {
      <section class="mf-panel"><p class="mf-sub m-0">Cargando…</p></section>
    } @else if (bloqueo(); as motivo) {
      <section class="mf-panel"><div class="am-bloqueado"><app-icono nombre="candado" [tamano]="28" /><strong>Este paso está bloqueado</strong>
        <p class="m-0">{{ motivo }}</p>
        @if (falta(); as f) { <a class="mf-btn" [routerLink]="f.ruta">Ir a {{ f.nombre }}</a> }</div></section>
    } @else {
      @if (paso().revision; as r) { @if (r !== 'archivos') { <app-arciba-vista-excel [paso]="r" /> } }
      <ng-content select="[arriba]" />
      @if (paso().revision) {
        @if (estado(); as e) {
          <section class="mf-panel am-ok" [class.hecho]="e.vigente" [class.vencido]="e.ok && !e.vigente" aria-live="polite">
            @if (e.vigente) {
              <p><b>✓ Revisado.</b> OK de {{ e.usuario }} el {{ e.fecha | date: 'dd/MM/yyyy HH:mm' }}. Si cambia algo de este paso, el OK deja de valer.</p>
              <div class="flex flex-wrap gap-2">
                <button type="button" class="mf-btn mf-btn-suave" [disabled]="trabajando()" (click)="retirar()">Retirar el OK</button>
                @if (siguiente(); as p) { <a class="mf-btn" [routerLink]="p.ruta">Seguir a {{ p.nombre }} →</a> }
              </div>
            } @else {
              <p>
                @if (e.ok) { <b>Cambió algo después del OK.</b> Revisalo de nuevo y volvé a dar el OK. }
                @else { <b>¿Revisaste este paso?</b> Mirá lo de abajo y las vistas previas (el ojo). Con el OK se habilita {{ siguiente()?.nombre }}. }
              </p>
              <button type="button" class="mf-btn" [disabled]="trabajando()" (click)="ok()">
                <app-icono nombre="ok" [tamano]="16" /> OK, está revisado{{ siguiente() ? ': seguir a ' + siguiente()!.nombre : '' }}
              </button>
            }
          </section>
        }
      }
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
