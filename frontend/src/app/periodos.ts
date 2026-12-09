import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Alerta } from './alerta';
import { Api, Resumen, TipoArchivo, explicar, nombrePeriodo, nombresMeses } from './api';
import { Encabezado } from './encabezado';

@Component({
  imports: [Alerta, CurrencyPipe, DatePipe, Encabezado, FormsModule, RouterLink],
  styles: `
    .pe-grupo + .pe-grupo { margin-top: 14px; }
    .pe-anio { position: sticky; top: 0; z-index: 1; margin: 0 0 6px; padding: 2px 4px; background: var(--color-panel); color: var(--color-tenue); font-size: 0.8rem; font-weight: 800; letter-spacing: 0.06em; }
    .pe-lista { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; container-type: inline-size; }
    .pe-fila { position: relative; display: grid; grid-template-columns: 6.5rem minmax(0, 1fr) minmax(6.5rem, auto) minmax(9.5rem, auto) 16px; align-items: center; gap: 4px 14px; padding: 10px 12px 10px 16px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; color: inherit; text-decoration: none; transition: border-color 0.15s, box-shadow 0.15s, transform 0.15s; }
    .pe-fila::before { content: ''; position: absolute; left: -1px; top: 10px; bottom: 10px; width: 3px; border-radius: 0 3px 3px 0; background: var(--color-borde); }
    .pe-fila[data-estado='pendiente']::before { background: var(--color-aviso); }
    .pe-fila[data-estado='listo']::before { background: var(--color-acento); }
    .pe-fila[data-estado='generado']::before { background: var(--color-ok); }
    .pe-fila:hover { border-color: var(--color-acento); box-shadow: 0 4px 14px rgba(15, 23, 42, 0.08); }
    .pe-fila:hover .pe-flecha { color: var(--color-acento); transform: translateX(2px); }
    .pe-fila:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
    .pe-mes { font-weight: 800; font-size: 1rem; }
    .pe-centro { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .pe-archivos { display: flex; flex-wrap: wrap; gap: 4px; }
    .pe-chip { display: inline-flex; align-items: center; gap: 3px; padding: 1px 7px; border: 1px dashed var(--color-borde); border-radius: 999px; color: var(--color-tenue); font-size: 0.72rem; font-weight: 700; }
    .pe-chip.si { border: 1px solid var(--color-ok-borde); background: var(--color-ok-suave); color: var(--color-ok-texto); }
    .pe-chip svg { width: 11px; height: 11px; }
    .pe-detalle { overflow: hidden; color: var(--color-tenue); font-size: 0.8rem; text-overflow: ellipsis; white-space: nowrap; }
    .pe-fila[data-estado='pendiente'] .pe-detalle { color: var(--color-aviso-texto); }
    .pe-monto { display: flex; flex-direction: column; align-items: flex-end; font-variant-numeric: tabular-nums; }
    .pe-monto small { color: var(--color-tenue); font-size: 0.7rem; }
    .pe-estado { justify-self: end; }
    .pe-flecha { width: 16px; height: 16px; color: var(--color-tenue); transition: color 0.15s, transform 0.15s; }
    @container (max-width: 680px) {
      .pe-fila { grid-template-columns: minmax(0, 1fr) auto 16px; }
      .pe-mes { grid-column: 1; }
      .pe-estado { grid-column: 2; grid-row: 1; }
      .pe-flecha { grid-column: 3; grid-row: 1 / span 3; }
      .pe-centro { grid-column: 1 / 3; }
      .pe-monto { grid-column: 1 / 3; flex-direction: row; align-items: baseline; justify-content: flex-start; gap: 6px; }
      .pe-monto:empty { display: none; }
    }
    @media (prefers-reduced-motion: reduce) { .pe-fila, .pe-flecha { transition: none; } }
  `,
  template: `
    <app-encabezado titulo="Períodos" bajada="Cada mes que se presenta en e-ARCIBA: cómo viene y qué le falta." />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <div class="cl-grilla">
      <section class="mf-panel min-w-0" aria-labelledby="t-lista" data-tour="lista-periodos">
        <div class="mf-panel-titulo">
          <h2 id="t-lista">Listado</h2>
          @if (lista(); as periodos) { <span class="mf-sub">{{ periodos.length }} {{ periodos.length === 1 ? 'período' : 'períodos' }}</span> }
        </div>
        @if (lista(); as periodos) {
          @if (periodos.length) {
            @for (g of porAnio(); track g.anio) {
              <section class="pe-grupo" [attr.aria-label]="g.anio">
                <h3 class="pe-anio">{{ g.anio }}</h3>
                <ul class="pe-lista">
                  @for (p of g.periodos; track p.id) {
                    <li>
                      <a class="pe-fila" [routerLink]="['/periodo', p.id]" [attr.data-estado]="estado(p)" [attr.aria-label]="nombre(p.id) + ': ' + textoEstado(p)">
                        <span class="pe-mes">{{ nombreMes(p.id) }}</span>
                        <span class="pe-centro">
                          <span class="pe-archivos" aria-hidden="true">
                            @for (a of tipos; track a.tipo) {
                              <span class="pe-chip" [class.si]="p.archivos[a.tipo]" [title]="p.archivos[a.tipo] ? a.nombre + ': ' + p.archivos[a.tipo]!.nombre : a.nombre + ': sin cargar'">
                                @if (p.archivos[a.tipo]) {
                                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                                }
                                {{ a.corto }}
                              </span>
                            }
                          </span>
                          <span class="pe-detalle">
                            @if (estado(p) === 'vacio') { Cargá los TXT del mes. }
                            @else if (p.impedimento) { {{ p.impedimento }} }
                            @else {
                              {{ p.operaciones }} {{ p.operaciones === 1 ? 'operación' : 'operaciones' }} · {{ p.notas }} {{ p.notas === 1 ? 'nota' : 'notas' }} de crédito
                            }
                          </span>
                        </span>
                        <span class="pe-monto">
                          @if (estado(p) !== 'vacio') {
                            <strong>{{ p.totales.estimado | currency: 'ARS' : '$ ' }}</strong>
                            <small>estimado</small>
                          }
                        </span>
                        <span class="pe-estado">
                          @switch (estado(p)) {
                            @case ('vacio') { <span class="mf-badge">Sin archivos</span> }
                            @case ('pendiente') { <span class="mf-badge mf-badge-aviso">Con pendientes</span> }
                            @case ('listo') { <span class="mf-badge mf-badge-acento">Listo para generar</span> }
                            @case ('generado') { <span class="mf-badge mf-badge-ok" [title]="'Generado el ' + (p.generado | date: 'dd/MM/yyyy HH:mm')">Generado {{ p.generado | date: 'dd/MM' }}</span> }
                          }
                        </span>
                        <svg class="pe-flecha" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
                      </a>
                    </li>
                  }
                </ul>
              </section>
            }
          } @else {
            <div class="cf-vacio">
              <strong>Todavía no hay períodos</strong>
              <ol>
                <li>Creá el mes que vas a presentar.</li>
                <li>Cargá los TXT de percepciones, retenciones y notas de crédito.</li>
                <li>Revisá lo que falta y generá los archivos para AGIP.</li>
              </ol>
            </div>
          }
        } @else if (!error().length) {
          <p class="mf-vacio">Cargando…</p>
        }
      </section>

      <aside class="flex flex-col gap-4">
        <form class="mf-panel flex flex-col gap-3" aria-labelledby="t-nuevo" data-tour="nuevo-periodo" (ngSubmit)="crear()">
          <div>
            <h2 id="t-nuevo" class="m-0 text-lg font-bold">Nuevo período</h2>
            <p class="mf-sub m-0 mt-1">Viene puesto el último mes cerrado.</p>
          </div>
          <div class="grid grid-cols-[1fr_6.5rem] gap-3">
            <label class="mf-campo"><span>Mes</span>
              <select class="mf-select" name="mes" [(ngModel)]="mes">
                @for (m of meses; track m) {
                  <option [ngValue]="$index + 1" [disabled]="anio === anioMax && $index + 1 > mesMax">{{ m }}</option>
                }
              </select>
            </label>
            <label class="mf-campo"><span>Año</span>
              <input class="mf-input" type="number" name="anio" min="2022" [max]="anioMax" [(ngModel)]="anio" />
            </label>
          </div>
          <button class="mf-btn w-full">+ Crear período</button>
        </form>
      </aside>
    </div>
  `,
})
export class Periodos {
  private api = inject(Api);
  private router = inject(Router);
  meses = nombresMeses;
  nombre = nombrePeriodo;
  lista = signal<Resumen[] | null>(null);
  readonly tipos: { tipo: TipoArchivo; corto: string; nombre: string }[] = [
    { tipo: 'P', corto: 'Percepciones', nombre: 'Percepciones' },
    { tipo: 'R', corto: 'Retenciones', nombre: 'Retenciones' },
    { tipo: 'NC', corto: 'NC', nombre: 'Notas de crédito' },
  ];
  /** El listado agrupado por año, del más nuevo al más viejo (ya viene ordenado). */
  readonly porAnio = computed(() => {
    const grupos: { anio: string; periodos: Resumen[] }[] = [];
    for (const p of this.lista() ?? []) {
      const anio = p.id.slice(0, 4);
      if (grupos.at(-1)?.anio !== anio) grupos.push({ anio, periodos: [] });
      grupos.at(-1)!.periodos.push(p);
    }
    return grupos;
  });
  error = signal<string[]>([]);
  private hoy = new Date();
  readonly anioMax = this.hoy.getFullYear();
  readonly mesMax = this.hoy.getMonth() + 1;
  // Se liquida el mes que ya cerró.
  private cerrado = new Date(this.anioMax, this.mesMax - 2, 1);
  mes = this.cerrado.getMonth() + 1;
  anio = this.cerrado.getFullYear();

  constructor() {
    this.api.get<Resumen[]>('periodos').then((p) => this.lista.set(p), (e) => this.error.set(explicar(e)));
  }

  nombreMes(id: string) {
    return nombresMeses[+id.slice(5) - 1];
  }

  estado(p: Resumen): 'vacio' | 'pendiente' | 'listo' | 'generado' {
    if (!p.operaciones && !p.notas) return 'vacio';
    if (p.impedimento) return 'pendiente';
    return p.generado ? 'generado' : 'listo';
  }

  textoEstado(p: Resumen) {
    return { vacio: 'sin archivos', pendiente: p.impedimento ?? 'con pendientes', listo: 'listo para generar', generado: 'generado' }[this.estado(p)];
  }

  async crear() {
    this.error.set([]);
    if (this.anio > this.anioMax || (this.anio === this.anioMax && this.mes > this.mesMax)) {
      const masNuevo = nombrePeriodo(`${this.anioMax}-${String(this.mesMax).padStart(2, '0')}`);
      this.error.set([`No se puede crear un período futuro. El mes más nuevo es ${masNuevo}.`]);
      return;
    }
    try {
      const { id } = await this.api.post<{ id: string }>('periodos', { mes: this.mes, anio: this.anio });
      await this.router.navigate(['/periodo', id]);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
