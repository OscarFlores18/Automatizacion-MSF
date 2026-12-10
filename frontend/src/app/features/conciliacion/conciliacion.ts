import { CurrencyPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { explicar } from '../../core/services/api';
import { ConciliacionService } from '../../core/services/arciba.service';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { Ayuda } from '../../shared/components/ayuda';
import { Encabezado } from '../../shared/components/encabezado';
import { Esqueleto } from '../../shared/components/esqueleto';
import { Icono } from '../../shared/components/icono';
import { Paginador } from '../../shared/components/paginador';
import { Vacio } from '../../shared/components/vacio';
import { Nota, Pagina, paginaVacia } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';

type Filtro = 'todas' | 'conciliadas' | 'parciales' | 'sin_conciliar' | 'pendientes' | 'antiguas';

/** De qué período es la operación que anula la NC, contra el que se presenta. */
const ANTIGUEDADES: Record<string, { texto: string; clase: string; ayuda: string }> = {
  mismo: { texto: 'Mismo período', clase: 'mf-badge-tenue', ayuda: 'La factura es del mismo mes que se presenta.' },
  anterior: { texto: 'Mes anterior', clase: 'mf-badge-tenue', ayuda: 'La factura es del período inmediato anterior.' },
  antigua: { texto: 'Período anterior', clase: 'mf-badge-error', ayuda: 'La factura es anterior al período inmediato anterior: e-ARCIBA puede no admitirla. La decide una persona.' },
  posterior: { texto: 'Mes posterior', clase: 'mf-badge-aviso', ayuda: 'La fecha de la factura es posterior al período.' },
};

/** Cómo se ve el resultado del cruce de cada NC con su comprobante original. */
const ESTADOS: Record<Nota['estado'], { texto: string; clase: string; ayuda: string }> = {
  encontrada: { texto: 'Conciliado', clase: 'mf-badge-ok', ayuda: 'Se encontró el mismo comprobante, CUIT, norma y fecha.' },
  con_diferencias: { texto: 'Coincidencia parcial', clase: 'mf-badge-aviso', ayuda: 'El comprobante existe, pero con otra norma o fecha.' },
  no_encontrada: { texto: 'No conciliado', clase: 'mf-badge-error', ayuda: 'El comprobante original no está en ningún período cargado.' },
};

/**
 * Conciliación: cada nota de crédito contra su comprobante original (de cualquier período
 * cargado). Lo que no tiene regla aprobada queda «Requiere revisión» hasta que alguien decide.
 */
@Component({
  imports: [Alerta, Ayuda, CuitPipe, CurrencyPipe, Encabezado, Esqueleto, FormsModule, Icono, Paginador, Vacio],
  template: `
    <app-encabezado titulo="Archivos y conciliaciones" bajada="Las notas de crédito del período contra sus comprobantes originales. Nunca se cruza por importe: tiene que ser el mismo comprobante." />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (!periodo.id()) {
      <section class="mf-panel">
        @if (periodo.lista()) {
          <app-vacio titulo="Todavía no hay períodos" texto="Cargá los archivos del mes en Nueva ejecución y vas a ver acá el cruce de las notas de crédito." icono="conciliacion" accion="Nueva ejecución" ruta="/nueva-ejecucion" />
        } @else { <app-esqueleto [cantidad]="6" /> }
      </section>
    } @else {
      @if (resumen(); as r) {
        <section class="mf-cards" aria-label="Resultado de la conciliación">
          <div class="mf-card"><span class="mf-card-etiq">Notas de crédito</span><span class="mf-card-num">{{ r.notas }}</span></div>
          <div class="mf-card mf-card-ok"><span class="mf-card-etiq">Conciliadas</span><span class="mf-card-num">{{ r.notas_por_estado['encontrada'] ?? 0 }}</span></div>
          <div class="mf-card"><span class="mf-card-etiq">Coincidencia parcial</span><span class="mf-card-num">{{ r.notas_por_estado['con_diferencias'] ?? 0 }}</span></div>
          <div class="mf-card"><span class="mf-card-etiq">No conciliadas</span><span class="mf-card-num">{{ r.notas_por_estado['no_encontrada'] ?? 0 }}</span></div>
          <div class="mf-card" [class.mf-card-alerta]="r.notas_pendientes">
            <span class="mf-card-etiq">Requieren revisión<app-ayuda texto="Notas sin una regla aprobada: alguien tiene que decidir si van o no en el TXT." /></span>
            <span class="mf-card-num">{{ r.notas_pendientes }}</span>
          </div>
        </section>
      }

      <section class="mf-panel" aria-labelledby="t-notas" data-tour="notas">
        <div class="mf-panel-titulo">
          <h2 id="t-notas">Comprobantes</h2>
          @if (resumen(); as r) { <span class="mf-sub">No conciliado o parcial: {{ r.totales.notas_no_encontradas | currency: 'ARS' : '$ ' }}</span> }
        </div>

        <div class="pg-filtros">
          <div class="cl-filtros !m-0" role="group" aria-label="Filtrar por estado">
            @for (f of filtros(); track f.id) {
              <button type="button" class="cl-filtro" [class.activo]="filtro() === f.id" [class.cl-filtro-alerta]="f.alerta && f.cantidad > 0" [attr.aria-pressed]="filtro() === f.id" (click)="cambiarFiltro(f.id)">
                {{ f.texto }} <span class="cl-filtro-num">{{ f.cantidad }}</span>
              </button>
            }
          </div>
          <label class="pg-buscar ml-auto">
            <app-icono nombre="buscar" />
            <input class="mf-input" type="search" placeholder="Buscar CUIT o número" aria-label="Buscar por CUIT o número de comprobante" [ngModel]="buscar()" (ngModelChange)="escribir($event)" />
          </label>
        </div>

        @if (elegidas().size) {
          <div class="mf-aviso mb-3 flex flex-wrap items-center gap-2">
            <strong>{{ elegidas().size }} {{ elegidas().size === 1 ? 'elegida' : 'elegidas' }}</strong>
            <input class="mf-input !w-auto min-w-48 flex-1" aria-label="Motivo" placeholder="Motivo (opcional)" maxlength="300" [(ngModel)]="motivo" />
            <button type="button" class="mf-btn mf-btn-chico" [disabled]="ocupado()" (click)="decidir('incluir')">Incluir en el TXT</button>
            <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="ocupado()" (click)="decidir('excluir')">Excluir</button>
            <button type="button" class="mf-btn-link" [disabled]="ocupado()" (click)="decidir(null)">Quitar decisión</button>
          </div>
        }

        @if (cargando() && !notas().filas.length) {
          <app-esqueleto [cantidad]="6" [alto]="28" />
        } @else if (!notas().total) {
          @if (resumen()?.notas) {
            <app-vacio titulo="Ninguna nota con este filtro" texto="Probá con otro estado o borrá la búsqueda." icono="filtro" />
          } @else {
            <app-vacio titulo="Este período no tiene notas de crédito" texto="Si llegó el TXT de notas de crédito, cargalo en Nueva ejecución." icono="conciliacion" accion="Nueva ejecución" ruta="/nueva-ejecucion" />
          }
        } @else {
          <div class="mf-scroll">
            <table class="mf-tabla">
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Elegir toda la página" [checked]="todasElegidas()" (change)="elegirPagina()" /></th>
                  <th>Fecha</th><th>NC</th><th>Comprobante original</th><th>CUIT</th><th>Cliente</th><th class="num">Importe</th><th>Estado</th><th>Diferencias</th><th>En el TXT</th>
                </tr>
              </thead>
              <tbody>
                @for (n of notas().filas; track n.id) {
                  <tr class="mf-fila" [class.mf-fila-activa]="elegidas().has(n.id)" (click)="elegir(n.id)">
                    <td><input type="checkbox" [attr.aria-label]="'Elegir NC ' + corto(n.nro_nc)" [checked]="elegidas().has(n.id)" (click)="$event.stopPropagation()" (change)="elegir(n.id)" /></td>
                    <td class="whitespace-nowrap">{{ n.fecha_nc }}</td>
                    <td class="mono font-semibold">{{ corto(n.nro_nc) }}</td>
                    <td class="whitespace-nowrap">
                      <span class="mono">{{ n.letra }} {{ corto(n.nro_comprobante) }}</span>
                      <span class="mf-tenue block text-xs">del {{ n.fecha }}
                        @if (n.antiguedad && antiguedades[n.antiguedad]; as a) { <span [class]="'mf-badge ml-1 ' + a.clase" [title]="a.ayuda">{{ a.texto }}{{ n.antiguedad === 'antigua' ? ' (' + n.periodo_factura + ')' : '' }}</span> }
                      </span>
                    </td>
                    <td class="mono whitespace-nowrap">{{ n.documento | cuit }}</td>
                    <td class="max-w-56 truncate" [title]="n.razon_social || ''">{{ n.razon_social || '—' }}</td>
                    <td class="num whitespace-nowrap">{{ n.a_deducir | currency: 'ARS' : '$ ' }}</td>
                    <td><span class="mf-badge" [class]="'mf-badge ' + estados[n.estado].clase" [title]="estados[n.estado].ayuda">{{ estados[n.estado].texto }}</span></td>
                    <td class="ar-detalle min-w-48">{{ n.detalle || '—' }}</td>
                    <td>
                      @if (n.incluida === null) { <span class="mf-badge mf-badge-error">Requiere revisión</span> }
                      @else { <span class="mf-badge" [class]="n.incluida ? 'mf-badge mf-badge-acento' : 'mf-badge'">{{ n.incluida ? 'Incluida' : 'Excluida' }}</span> }
                      @if (n.nota) { <p class="mf-ayuda m-0 mt-1 max-w-48 truncate" [title]="n.nota">{{ n.nota }}</p> }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginador [total]="notas().total" [porPagina]="notas().por_pagina" [pagina]="pagina()" (cambiar)="pagina.set($event)" />
        }
      </section>
    }
  `,
})
export class Conciliacion {
  private readonly servicio = inject(ConciliacionService);
  private readonly toast = inject(ToastService);
  protected readonly periodo = inject(PeriodoActivoService);
  protected readonly estados = ESTADOS;
  protected readonly antiguedades = ANTIGUEDADES;
  protected readonly resumen = this.periodo.resumen;
  protected readonly error = signal<string[]>([]);
  protected readonly notas = signal<Pagina<Nota>>(paginaVacia);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly filtro = signal<Filtro>('todas');
  protected readonly buscar = signal('');
  protected readonly pagina = signal(1);
  protected readonly elegidas = signal(new Set<number>());
  protected motivo = '';
  private reloj: ReturnType<typeof setTimeout> | undefined;

  protected readonly filtros = computed(() => {
    const r = this.resumen();
    const e = r?.notas_por_estado ?? {};
    return [
      { id: 'todas' as Filtro, texto: 'Todas', cantidad: r?.notas ?? 0, alerta: false },
      { id: 'conciliadas' as Filtro, texto: 'Conciliado', cantidad: e['encontrada'] ?? 0, alerta: false },
      { id: 'parciales' as Filtro, texto: 'Coincidencia parcial', cantidad: e['con_diferencias'] ?? 0, alerta: false },
      { id: 'sin_conciliar' as Filtro, texto: 'No conciliado', cantidad: e['no_encontrada'] ?? 0, alerta: false },
      { id: 'pendientes' as Filtro, texto: 'Requiere revisión', cantidad: r?.notas_pendientes ?? 0, alerta: true },
      { id: 'antiguas' as Filtro, texto: 'De períodos anteriores', cantidad: r?.notas_por_antiguedad?.['antigua'] ?? 0, alerta: true },
    ];
  });
  protected readonly todasElegidas = computed(() => this.notas().filas.length > 0 && this.notas().filas.every((n) => this.elegidas().has(n.id)));

  constructor() {
    const pedido = inject(ActivatedRoute).snapshot.queryParamMap.get('filtro');
    if (pedido && ['todas', 'conciliadas', 'parciales', 'sin_conciliar', 'pendientes', 'antiguas'].includes(pedido)) this.filtro.set(pedido as Filtro);
    effect(() => {
      const id = this.periodo.id();
      const filtro = this.filtro();
      const buscar = this.buscar();
      const pagina = this.pagina();
      if (id) untracked(() => void this.cargar(id, filtro, pagina, buscar));
    });
  }

  protected cambiarFiltro(f: Filtro) {
    this.filtro.set(f);
    this.pagina.set(1);
    this.elegidas.set(new Set());
  }

  protected escribir(texto: string) {
    clearTimeout(this.reloj);
    this.reloj = setTimeout(() => {
      this.buscar.set(texto.trim());
      this.pagina.set(1);
    }, 300);
  }

  protected elegir(id: number) {
    this.elegidas.update((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }

  protected elegirPagina() {
    const filas = this.notas().filas.map((n) => n.id);
    this.elegidas.set(this.todasElegidas() ? new Set() : new Set(filas));
  }

  protected corto(numero: string) {
    return numero.replace(/^0+(?=\d)/, '');
  }

  protected async decidir(decision: 'incluir' | 'excluir' | null) {
    const id = this.periodo.id();
    if (!id) return;
    const cantidad = this.elegidas().size;
    this.ocupado.set(true);
    try {
      await this.servicio.decidir(id, [...this.elegidas()], decision, this.motivo);
      this.motivo = '';
      this.elegidas.set(new Set());
      await Promise.all([this.periodo.refrescar(), this.cargar(id, this.filtro(), this.pagina(), this.buscar())]);
      this.toast.ok('Decisión guardada', `${cantidad} ${cantidad === 1 ? 'nota de crédito' : 'notas de crédito'}. Volvé a ejecutar el período para regenerar el TXT.`);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  private async cargar(id: string, filtro: Filtro, pagina: number, buscar: string) {
    this.cargando.set(true);
    try {
      this.notas.set(await this.servicio.notas(id, filtro, pagina, buscar));
      this.error.set([]);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.cargando.set(false);
    }
  }
}
