import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { explicar } from '../../core/services/api';
import { EjecucionesService } from '../../core/services/arciba.service';
import { ProcesoService } from '../../core/services/proceso.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Esqueleto } from '../../shared/components/esqueleto';
import { Icono } from '../../shared/components/icono';
import { Paginador } from '../../shared/components/paginador';
import { Vacio } from '../../shared/components/vacio';
import { mensajeFinal } from '../../shared/mensaje-proceso';
import { Proceso, nombrePeriodo } from '../../shared/models/modelos';
import { ESTADOS_EJECUCION, duracion, icono, nombreDia } from './formato';

const POR_PAGINA = 20;

/** Los filtros de arriba: cada uno junta los estados que para quien lo usa son lo mismo. */
const GRUPOS: { id: string; nombre: string; tono: string; estados: Proceso['estado'][] }[] = [
  { id: '', nombre: 'Todas', tono: '', estados: [] },
  { id: 'curso', nombre: 'En curso', tono: 'acento', estados: ['corriendo'] },
  { id: 'bien', nombre: 'Terminadas', tono: 'ok', estados: ['terminado'] },
  { id: 'pendientes', nombre: 'Con pendientes', tono: 'aviso', estados: ['con_pendientes'] },
  { id: 'error', nombre: 'Con error', tono: 'error', estados: ['error', 'cortado'] },
  { id: 'canceladas', nombre: 'Canceladas', tono: '', estados: ['cancelado'] },
];

/** Historial: todas las ejecuciones, por día, con lo que pasó en cada una. */
@Component({
  imports: [Alerta, DatePipe, DecimalPipe, Encabezado, Esqueleto, FormsModule, Icono, Paginador, RouterLink, Vacio],
  styles: `
    .hi-filtros { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .hi-filtros button { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 6px 14px; border: 1px solid var(--color-borde); border-radius: 999px; background: #fff; color: var(--color-texto); font: inherit; font-size: 0.9rem; font-weight: 600; cursor: pointer; }
    .hi-filtros button:hover { border-color: var(--color-acento); }
    .hi-filtros button:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
    .hi-filtros button[aria-pressed='true'] { border-color: var(--color-marino); background: var(--color-marino); color: #fff; }
    .hi-filtros i { width: 9px; height: 9px; border-radius: 50%; background: var(--tono, var(--color-tenue)); }
    .hi-filtros b { font-weight: 800; font-variant-numeric: tabular-nums; }
    [data-tono='ok'] { --tono: var(--color-ok); --suave: var(--color-ok-suave); }
    [data-tono='aviso'] { --tono: var(--color-aviso); --suave: var(--color-aviso-suave); }
    [data-tono='error'] { --tono: var(--color-error); --suave: var(--color-error-suave); }
    [data-tono='acento'] { --tono: var(--color-acento); --suave: var(--color-info-suave); }
    .hi-dia { margin: 8px 0; font-size: 0.95rem; font-weight: 800; }
    .hi-dia::first-letter { text-transform: uppercase; }
    .hi-lista { margin: 0; padding: 0; border: 1px solid var(--color-borde); border-radius: 14px; background: #fff; box-shadow: 0 2px 8px rgba(30, 58, 138, 0.05); overflow: hidden; list-style: none; }
    .hi-lista li + li { border-top: 1px solid var(--color-borde); }
    .hi-fila { display: grid; grid-template-columns: 42px minmax(0, 1fr) 96px 132px 18px; align-items: center; gap: 4px 16px; padding: 13px 18px; color: inherit; text-decoration: none; }
    .hi-fila:hover { background: var(--color-info-suave); }
    .hi-fila:focus-visible { outline: 2px solid var(--color-acento); outline-offset: -2px; }
    .hi-icono { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 11px; background: var(--suave, var(--color-panel-alt)); color: var(--tono, var(--color-tenue)); }
    .hi-titulo { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px; }
    .hi-titulo strong { font-size: 0.97rem; font-weight: 700; }
    .hi-titulo span { color: var(--color-tenue); font-size: 0.84rem; }
    .hi-que { display: -webkit-box; margin: 2px 0 0; overflow: hidden; color: var(--color-tenue); font-size: 0.87rem; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
    .hi-hora { text-align: right; font-variant-numeric: tabular-nums; }
    .hi-hora b { display: block; font-size: 0.95rem; }
    .hi-hora span { color: var(--color-tenue); font-size: 0.8rem; white-space: nowrap; }
    .hi-ir { color: #a9b6c7; }
    .hi-fila:hover .hi-ir { color: var(--color-acento); }
    @media (max-width: 760px) {
      .hi-fila { grid-template-columns: 42px minmax(0, 1fr) auto; padding: 12px; }
      .hi-fila > .hi-estado { grid-row: 2; grid-column: 2 / 4; }
      .hi-ir { display: none; }
    }
  `,
  template: `
    <app-encabezado titulo="Historial" bajada="Todo lo que se procesó y lo que hicieron los bots. Abrí una fila para ver el detalle.">
      @if (periodos().length > 1) {
        <select class="mf-select !w-auto" [ngModel]="periodo()" (ngModelChange)="periodo.set($event); pagina.set(1)" aria-label="Período">
          <option value="">Todos los meses</option>
          @for (p of periodos(); track p) { <option [value]="p">{{ nombre(p) }}</option> }
        </select>
      }
    </app-encabezado>

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (!lista()) {
      <section class="mf-panel"><app-esqueleto [cantidad]="8" [alto]="40" /></section>
    } @else if (!lista()!.length) {
      @if (!error().length) { <section class="mf-panel"><app-vacio titulo="Todavía no hay nada" texto="Cuando proceses un mes en Carga de archivos, va a quedar registrado acá." icono="historial" accion="Ir a Carga de archivos" ruta="/nueva-ejecucion" /></section> }
    } @else {
      <div class="hi-filtros" role="group" aria-label="Filtrar por resultado">
        @for (g of grupos(); track g.id) {
          <button type="button" [attr.data-tono]="g.tono || null" [attr.aria-pressed]="grupo() === g.id" (click)="grupo.set(g.id); pagina.set(1)">@if (g.tono) { <i aria-hidden="true"></i> } {{ g.nombre }} <b>{{ g.cantidad }}</b></button>
        }
      </div>

      @for (d of dias(); track d.dia) {
        <section [attr.aria-label]="d.nombre">
          <h2 class="hi-dia">{{ d.nombre }}</h2>
          <ul class="hi-lista">
            @for (p of d.filas; track p.id) {
              <li><a class="hi-fila" [routerLink]="['/historial', p.id]" [attr.data-tono]="estados[p.estado].tono">
                <span class="hi-icono"><app-icono [nombre]="icono(p)" [tamano]="21" /></span>
                <span class="min-w-0">
                  <span class="hi-titulo"><strong>{{ p.titulo }}</strong><span>{{ nombre(p.periodo) }}@if (p.resultado.registros !== undefined) { · {{ p.resultado.registros | number }} registros }</span></span>
                  @if (p.estado === 'corriendo' ? p.paso : mensaje(p); as m) { <span class="hi-que" [title]="m">{{ m }}</span> }
                </span>
                <span class="hi-hora"><b>{{ p.inicio | date: 'HH:mm' }}</b><span>{{ duracion(p) }}</span></span>
                <span class="hi-estado"><span [class]="'mf-badge ' + estados[p.estado].clase">{{ estados[p.estado].texto }}</span></span>
                <app-icono class="hi-ir" nombre="derecha" />
              </a></li>
            }
          </ul>
        </section>
      } @empty {
        <section class="mf-panel"><app-vacio titulo="No hay ninguna así" texto="Probá con otro filtro u otro mes." icono="filtro" /></section>
      }
      @if (filtradas().length > porPagina) { <app-paginador [total]="filtradas().length" [porPagina]="porPagina" [pagina]="pagina()" (cambiar)="pagina.set($event)" /> }
    }
  `,
})
export class Historial {
  private readonly servicio = inject(EjecucionesService);
  protected readonly estados = ESTADOS_EJECUCION;
  protected readonly nombre = nombrePeriodo;
  protected readonly duracion = duracion;
  protected readonly icono = icono;
  protected readonly mensaje = mensajeFinal;
  protected readonly porPagina = POR_PAGINA;
  protected readonly error = signal<string[]>([]);
  protected readonly lista = signal<Proceso[] | null>(null);
  protected readonly periodo = signal('');
  protected readonly grupo = signal('');
  protected readonly pagina = signal(1);

  protected readonly periodos = computed(() => [...new Set((this.lista() ?? []).map((p) => p.periodo))].sort().reverse());
  private readonly delPeriodo = computed(() => (this.lista() ?? []).filter((p) => !this.periodo() || p.periodo === this.periodo()));
  /** Solo los que tienen algo (y el elegido, aunque se haya vaciado). */
  protected readonly grupos = computed(() =>
    GRUPOS.map((g) => ({ ...g, cantidad: this.delPeriodo().filter((p) => !g.id || g.estados.includes(p.estado)).length }))
      .filter((g) => !g.id || g.cantidad || g.id === this.grupo()));
  protected readonly filtradas = computed(() => {
    const g = GRUPOS.find((x) => x.id === this.grupo());
    return this.delPeriodo().filter((p) => !g?.id || g.estados.includes(p.estado));
  });
  protected readonly dias = computed(() => {
    const dias: { dia: string; nombre: string; filas: Proceso[] }[] = [];
    for (const p of this.filtradas().slice((this.pagina() - 1) * POR_PAGINA, this.pagina() * POR_PAGINA)) {
      const dia = p.inicio.slice(0, 10);
      if (dias.at(-1)?.dia !== dia) dias.push({ dia, nombre: nombreDia(p.inicio), filas: [] });
      dias.at(-1)!.filas.push(p);
    }
    return dias;
  });

  constructor() {
    void this.cargar();
    inject(ProcesoService).escuchar(() => void this.cargar());
  }

  private async cargar() {
    try {
      this.lista.set(await this.servicio.lista(500));
    } catch (e) {
      this.lista.set([]);
      this.error.set(explicar(e));
    }
  }
}
