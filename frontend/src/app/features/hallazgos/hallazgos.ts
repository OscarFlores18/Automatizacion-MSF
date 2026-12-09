import { CurrencyPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { explicar } from '../../core/services/api';
import { HallazgosService } from '../../core/services/arciba.service';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Esqueleto } from '../../shared/components/esqueleto';
import { Icono } from '../../shared/components/icono';
import { Paginador } from '../../shared/components/paginador';
import { Vacio } from '../../shared/components/vacio';
import { PaginaHallazgos, Problema } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';

const ARCHIVOS: Record<string, string> = { P: 'Percepciones', R: 'Retenciones', NC: 'Notas de crédito' };
const VACIA: PaginaHallazgos = { total: 0, por_pagina: 50, filas: [], por_tipo: {}, por_nivel: {}, errores_por_tipo: {}, tipos: {} };

/** Hallazgos: todos los errores y avisos del período, con qué hacer con cada uno. */
@Component({
  imports: [Alerta, CuitPipe, CurrencyPipe, Encabezado, Esqueleto, FormsModule, Icono, Paginador, RouterLink, Vacio],
  styles: `
    .hz-gravedad { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; white-space: nowrap; }
    .hz-recomendacion { min-width: 14rem; color: var(--color-texto); font-size: 0.82rem; }
  `,
  template: `
    <app-encabezado titulo="Hallazgos" bajada="Todo lo que el sistema encontró en los archivos del período, con lo que conviene hacer.">
      @if (periodo.id(); as id) {
        <a class="mf-btn" [href]="servicio.excel(id)" (click)="avisarExcel()" data-tour="excel"><app-icono nombre="descargar" [tamano]="16" /> Descargar hallazgos en Excel</a>
      }
    </app-encabezado>

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (!periodo.id()) {
      <section class="mf-panel">
        @if (periodo.lista()) {
          <app-vacio titulo="Todavía no hay períodos" texto="Cuando ejecutes un mes, acá vas a ver sus errores y avisos." icono="hallazgos" accion="Nueva ejecución" ruta="/nueva-ejecucion" />
        } @else { <app-esqueleto [cantidad]="6" /> }
      </section>
    } @else {
      <section class="mf-cards" aria-label="Hallazgos por gravedad">
        <div class="mf-card" [class.mf-card-alerta]="datos().por_nivel.error">
          <span class="mf-card-etiq">Errores</span><span class="mf-card-num">{{ datos().por_nivel.error ?? 0 }}</span>
          <span class="mf-tenue text-xs">Impiden generar el TXT</span>
        </div>
        <div class="mf-card">
          <span class="mf-card-etiq">Avisos</span><span class="mf-card-num">{{ datos().por_nivel.aviso ?? 0 }}</span>
          <span class="mf-tenue text-xs">Para revisar antes de presentar</span>
        </div>
        @for (t of tipos(); track t.id) {
          @if (t.cantidad) {
            <button type="button" class="mf-card text-left" [class.mf-card-acento]="tipo() === t.id" (click)="cambiar('tipo', tipo() === t.id ? 'todos' : t.id)" [attr.aria-pressed]="tipo() === t.id">
              <span class="mf-card-etiq">{{ t.nombre }}</span><span class="mf-card-num">{{ t.cantidad }}</span>
            </button>
          }
        }
      </section>

      <section class="mf-panel" aria-labelledby="t-hallazgos">
        <div class="mf-panel-titulo"><h2 id="t-hallazgos">Detalle</h2></div>
        <div class="pg-filtros" data-tour="filtros">
          <label class="mf-campo !flex-row items-center gap-2"><span>Gravedad</span>
            <select class="mf-select !w-auto" [ngModel]="nivel()" (ngModelChange)="cambiar('nivel', $event)">
              <option value="todos">Todas</option><option value="error">Errores</option><option value="aviso">Avisos</option>
            </select>
          </label>
          <label class="mf-campo !flex-row items-center gap-2"><span>Tipo</span>
            <select class="mf-select !w-auto" [ngModel]="tipo()" (ngModelChange)="cambiar('tipo', $event)">
              <option value="todos">Todos</option>
              @for (t of tipos(); track t.id) { <option [value]="t.id">{{ t.nombre }}</option> }
            </select>
          </label>
          <label class="mf-campo !flex-row items-center gap-2"><span>Archivo</span>
            <select class="mf-select !w-auto" [ngModel]="archivo()" (ngModelChange)="cambiar('archivo', $event)">
              <option value="todos">Todos</option><option value="P">Percepciones</option><option value="R">Retenciones</option><option value="NC">Notas de crédito</option>
            </select>
          </label>
          <label class="pg-buscar ml-auto">
            <app-icono nombre="buscar" />
            <input class="mf-input" type="search" placeholder="Buscar CUIT, comprobante o texto" aria-label="Buscar en los hallazgos" [ngModel]="buscar()" (ngModelChange)="escribir($event)" />
          </label>
        </div>

        @if (cargando() && !datos().filas.length) {
          <app-esqueleto [cantidad]="6" [alto]="28" />
        } @else if (!datos().total) {
          @if ((datos().por_nivel.error ?? 0) + (datos().por_nivel.aviso ?? 0)) {
            <app-vacio titulo="Ningún hallazgo con estos filtros" texto="Probá con otros filtros o borrá la búsqueda." icono="filtro" />
          } @else if (periodo.resumen()?.operaciones || periodo.resumen()?.notas) {
            <app-vacio titulo="Sin hallazgos" texto="Los archivos del período no tienen errores ni avisos." icono="ok" />
          } @else {
            <app-vacio titulo="El período no tiene archivos" texto="Cargalos en Nueva ejecución." icono="archivo" accion="Nueva ejecución" ruta="/nueva-ejecucion" />
          }
        } @else {
          <div class="mf-scroll">
            <table class="mf-tabla">
              <thead>
                <tr><th>Gravedad</th><th>Tipo</th><th>Archivo</th><th class="num">Línea</th><th>Comprobante</th><th>CUIT</th><th>Descripción</th><th class="num">Importe</th><th>Estado</th><th>Acción sugerida</th></tr>
              </thead>
              <tbody>
                @for (p of datos().filas; track $index) {
                  <tr>
                    <td><span class="mf-badge" [class]="p.nivel === 'error' ? 'mf-badge mf-badge-error' : 'mf-badge mf-badge-aviso'">{{ p.nivel === 'error' ? 'Error' : 'Aviso' }}</span></td>
                    <td class="whitespace-nowrap">{{ datos().tipos[p.tipo] ?? p.tipo }}</td>
                    <td class="whitespace-nowrap">{{ archivos[p.archivo] }}</td>
                    <td class="num">{{ p.linea }}</td>
                    <td class="mono whitespace-nowrap">{{ p.comprobante }}</td>
                    <td class="mono whitespace-nowrap">{{ p.documento | cuit }}</td>
                    <td class="ar-detalle min-w-56">{{ p.mensaje }}</td>
                    <td class="num whitespace-nowrap">{{ p.importe !== null ? (p.importe | currency: 'ARS' : '$ ') : '—' }}</td>
                    <td class="whitespace-nowrap">{{ p.nivel === 'error' ? 'Bloquea el TXT' : 'Para revisar' }}</td>
                    <td class="hz-recomendacion">
                      {{ p.recomendacion }}
                      @if (enlace(p); as e) { <a class="ml-1 font-semibold" [routerLink]="e.ruta" [queryParams]="e.params">{{ e.texto }} →</a> }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginador [total]="datos().total" [porPagina]="datos().por_pagina" [pagina]="pagina()" (cambiar)="pagina.set($event)" />
        }
      </section>
    }
  `,
})
export class Hallazgos {
  protected readonly servicio = inject(HallazgosService);
  private readonly toast = inject(ToastService);
  protected readonly periodo = inject(PeriodoActivoService);
  protected readonly archivos = ARCHIVOS;
  protected readonly error = signal<string[]>([]);
  protected readonly datos = signal<PaginaHallazgos>(VACIA);
  protected readonly cargando = signal(false);
  protected readonly nivel = signal('todos');
  protected readonly tipo = signal('todos');
  protected readonly archivo = signal('todos');
  protected readonly buscar = signal('');
  protected readonly pagina = signal(1);
  private reloj: ReturnType<typeof setTimeout> | undefined;

  protected readonly tipos = computed(() =>
    Object.entries(this.datos().tipos).map(([id, nombre]) => ({ id, nombre, cantidad: this.datos().por_tipo[id] ?? 0 })),
  );

  constructor() {
    const q = inject(ActivatedRoute).snapshot.queryParamMap;
    if (q.get('tipo')) this.tipo.set(q.get('tipo')!);
    if (q.get('nivel')) this.nivel.set(q.get('nivel')!);
    effect(() => {
      const id = this.periodo.id();
      const filtros = { nivel: this.nivel(), tipo: this.tipo(), archivo: this.archivo(), buscar: this.buscar(), pagina: this.pagina() };
      if (id) untracked(() => void this.cargar(id, filtros));
    });
  }

  protected cambiar(cual: 'nivel' | 'tipo' | 'archivo', valor: string) {
    ({ nivel: this.nivel, tipo: this.tipo, archivo: this.archivo })[cual].set(valor);
    this.pagina.set(1);
  }

  protected escribir(texto: string) {
    clearTimeout(this.reloj);
    this.reloj = setTimeout(() => {
      this.buscar.set(texto.trim());
      this.pagina.set(1);
    }, 300);
  }

  /** Dónde se resuelve, si se resuelve en la página. */
  protected enlace(p: Problema): { ruta: string; params: Record<string, string>; texto: string } | null {
    if (p.tipo === 'contribuyente') return { ruta: '/contribuyentes', params: { filtro: 'incompletos' }, texto: 'Ir' };
    if (p.campo === 'monto_nc') return { ruta: '/conciliacion', params: {}, texto: 'Ir' };
    return null;
  }

  protected avisarExcel() {
    this.toast.info('Bajando el Excel', 'Incluye las operaciones, las notas de crédito y todos los hallazgos.');
  }

  private async cargar(id: string, filtros: Record<string, string | number>) {
    this.cargando.set(true);
    try {
      this.datos.set(await this.servicio.lista(id, filtros));
      this.error.set([]);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.cargando.set(false);
    }
  }
}
