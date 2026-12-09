import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { explicar } from '../../core/services/api';
import { EjecucionesService } from '../../core/services/arciba.service';
import { ProcesoService } from '../../core/services/proceso.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Esqueleto } from '../../shared/components/esqueleto';
import { Paginador } from '../../shared/components/paginador';
import { Vacio } from '../../shared/components/vacio';
import { Proceso, nombrePeriodo } from '../../shared/models/modelos';
import { ESTADOS_EJECUCION, duracion } from './formato';

const POR_PAGINA = 20;

/** Historial: todas las ejecuciones completas, de la más nueva a la más vieja. */
@Component({
  imports: [Alerta, DatePipe, DecimalPipe, Encabezado, Esqueleto, FormsModule, Paginador, RouterLink, Vacio],
  template: `
    <app-encabezado titulo="Historial" bajada="Cada ejecución completa que se hizo, con su resultado. Abrí una para ver sus archivos, hallazgos y evidencias." />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <section class="mf-panel" aria-labelledby="t-historial">
      <h2 id="t-historial" class="sr-only">Ejecuciones</h2>
      <div class="pg-filtros">
        <label class="mf-campo !flex-row items-center gap-2"><span>Período</span>
          <select class="mf-select !w-auto" [ngModel]="periodo()" (ngModelChange)="periodo.set($event); pagina.set(1)">
            <option value="">Todos</option>
            @for (p of periodos(); track p) { <option [value]="p">{{ nombre(p) }}</option> }
          </select>
        </label>
        <label class="mf-campo !flex-row items-center gap-2"><span>Estado</span>
          <select class="mf-select !w-auto" [ngModel]="estado()" (ngModelChange)="estado.set($event); pagina.set(1)">
            <option value="">Todos</option>
            @for (e of estadosLista; track e[0]) { <option [value]="e[0]">{{ e[1].texto }}</option> }
          </select>
        </label>
      </div>

      @if (!lista()) {
        <app-esqueleto [cantidad]="8" [alto]="28" />
      } @else if (!filtradas().length) {
        @if (lista()!.length) {
          <app-vacio titulo="Ninguna ejecución con estos filtros" texto="Probá con otro período o estado." icono="filtro" />
        } @else {
          <app-vacio titulo="Todavía no hay ejecuciones" texto="Cuando ejecutes un período desde Nueva ejecución, va a quedar registrado acá." icono="historial" accion="Nueva ejecución" ruta="/nueva-ejecucion" />
        }
      } @else {
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead>
              <tr><th>Ejecución</th><th>Período</th><th>Inicio</th><th>Fin</th><th class="num">Duración</th><th class="num">Registros</th><th class="num">Errores</th><th>Estado</th></tr>
            </thead>
            <tbody>
              @for (p of pagina_(); track p.id) {
                <tr class="mf-fila cursor-pointer" (click)="abrir(p)">
                  <td><a class="font-semibold" [routerLink]="['/historial', p.id]" (click)="$event.stopPropagation()">{{ p.titulo }}</a><span class="mono mf-tenue block text-xs" title="Identificador de la ejecución">{{ p.id.slice(0, 17) }}</span></td>
                  <td class="whitespace-nowrap">{{ nombre(p.periodo) }}</td>
                  <td class="whitespace-nowrap">{{ p.inicio | date: 'dd/MM/yyyy HH:mm' }}</td>
                  <td class="whitespace-nowrap">{{ p.fin ? (p.fin | date: 'dd/MM/yyyy HH:mm') : '—' }}</td>
                  <td class="num whitespace-nowrap">{{ duracion(p) }}</td>
                  <td class="num">{{ p.resultado.registros !== undefined ? (p.resultado.registros | number) : '—' }}</td>
                  <td class="num" [class.text-[var(--color-error-texto)]]="p.resultado.errores">{{ p.resultado.errores ?? '—' }}</td>
                  <td><span [class]="'mf-badge ' + estados[p.estado].clase">{{ estados[p.estado].texto }}</span></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <app-paginador [total]="filtradas().length" [porPagina]="porPagina" [pagina]="pagina()" (cambiar)="pagina.set($event)" />
      }
    </section>
  `,
})
export class Historial {
  private readonly servicio = inject(EjecucionesService);
  private readonly router = inject(Router);
  protected readonly estados = ESTADOS_EJECUCION;
  protected readonly estadosLista = Object.entries(ESTADOS_EJECUCION);
  protected readonly nombre = nombrePeriodo;
  protected readonly duracion = duracion;
  protected readonly porPagina = POR_PAGINA;
  protected readonly error = signal<string[]>([]);
  protected readonly lista = signal<Proceso[] | null>(null);
  protected readonly periodo = signal('');
  protected readonly estado = signal('');
  protected readonly pagina = signal(1);

  protected readonly periodos = computed(() => [...new Set((this.lista() ?? []).map((p) => p.periodo))].sort().reverse());
  protected readonly filtradas = computed(() =>
    (this.lista() ?? []).filter((p) => (!this.periodo() || p.periodo === this.periodo()) && (!this.estado() || p.estado === this.estado())),
  );
  protected readonly pagina_ = computed(() => this.filtradas().slice((this.pagina() - 1) * POR_PAGINA, this.pagina() * POR_PAGINA));

  constructor() {
    void this.cargar();
    inject(ProcesoService).escuchar(() => void this.cargar());
  }

  protected abrir(p: Proceso) {
    void this.router.navigate(['/historial', p.id]);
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
