import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Alerta } from '../../shared/components/alerta';
import { Api, explicar } from '../../core/services/api';
import { CambioPadron, Contribuyente, Pagina, paginaVacia } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { Encabezado } from '../../shared/components/encabezado';
import { Paginador } from '../../shared/components/paginador';
import { ToastService } from '../../core/services/toast.service';

@Component({
  imports: [Alerta, CuitPipe, DatePipe, Encabezado, FormsModule, Paginador, RouterLink],
  template: `
    <app-encabezado titulo="Contribuyentes" bajada="Padrón fiscal: verificá cada CUIT en AGIP y aprobalo acá, con la fuente. Se usa en todos los períodos y reemplaza lo que diga el TXT; cada cambio queda en el historial." />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <section class="mf-panel" aria-labelledby="t-lista" data-tour="lista-contribuyentes">
      <div class="mf-panel-titulo">
        <h2 id="t-lista">Listado</h2>
        <span class="mf-sub">{{ datos().total }} {{ datos().total === 1 ? 'contribuyente' : 'contribuyentes' }}</span>
        <form class="mf-filtros !gap-2" role="search" (ngSubmit)="cargar(1)">
          <input class="mf-input !w-64" type="search" name="buscar" placeholder="Buscar CUIT o razón social…" aria-label="Buscar contribuyente" [(ngModel)]="buscar" />
          <button class="mf-btn mf-btn-suave">Buscar</button>
        </form>
      </div>
      <div class="cl-filtros" role="group" aria-label="Filtrar contribuyentes">
        @for (f of filtros; track f.id) {
          <button type="button" class="cl-filtro" [class.activo]="filtro() === f.id" [attr.aria-pressed]="filtro() === f.id" (click)="filtro.set(f.id); cargar(1)">
            {{ f.texto }}
            @if (f.id === 'incompletos' && api.incompletos()) { <span class="cl-filtro-num">{{ api.incompletos() }}</span> }
          </button>
        }
      </div>
      <div class="mf-scroll">
        <table class="mf-tabla">
          <thead>
            <tr>
              <th>CUIT</th><th>Razón social</th><th>Situación IB</th>
              <th>N.º de inscripción</th><th>Aprobación</th><th><span class="sr-only">Acciones</span></th>
            </tr>
          </thead>
          <tbody>
            @for (c of datos().filas; track c.documento) {
              <tr [class.mf-fila-activa]="editando() === c.documento">
                <td class="mono">{{ c.documento | cuit }}</td>
                <td class="font-semibold">{{ c.razon_social }}</td>
                @if (editando() === c.documento) {
                  <td>
                    <select class="mf-select !w-56" aria-label="Situación IB" [(ngModel)]="situacion">
                      @for (s of situaciones; track s.codigo) { <option [value]="s.codigo">{{ s.codigo }} · {{ s.nombre }}</option> }
                    </select>
                  </td>
                  <td>
                    @if (situacion === '1') {
                      <input class="mf-input mono !w-40" aria-label="Número de inscripción" placeholder="10 dígitos" [(ngModel)]="inscripcion" (keydown.enter)="guardar(c)" (keydown.escape)="editando.set(null)" />
                    } @else {
                      <span class="mf-tenue">{{ situacion === '4' ? 'Va en ceros' : 'Va el CUIT' }}</span>
                    }
                  </td>
                  <td></td>
                  <td class="num">
                    <button type="button" class="mf-btn mf-btn-chico" (click)="guardar(c)">Guardar</button>
                    <button type="button" class="mf-btn mf-btn-suave mf-btn-chico ml-2" (click)="editando.set(null)">Cancelar</button>
                  </td>
                } @else {
                  <td>
                    @if (c.situacion) { {{ c.situacion }} · {{ nombreSituacion(esRS(c) ? 'RS' : c.situacion) }} }
                    @else { <span class="mf-badge mf-badge-error">Falta</span> }
                  </td>
                  <td>
                    @if (c.inscripcion) { <span class="mono">{{ c.inscripcion }}</span> } @else { <span class="mf-badge mf-badge-error">Falta</span> }
                  </td>
                  <td>
                    @if (c.verificado) {
                      <span class="mf-badge mf-badge-ok" [title]="'Fuente: ' + (c.fuente || '—') + ' · Aprobó: ' + (c.responsable || '—')">Aprobado {{ c.verificado | date: 'dd/MM/yyyy' }}</span>
                      @if (c.fuente) { <span class="mf-tenue block text-xs">{{ c.fuente }}</span> }
                    } @else {
                      <span class="mf-badge mf-badge-aviso" [title]="c.fuente ? 'Dato tomado de: ' + c.fuente : 'Sin datos'">Sin aprobar</span>
                    }
                  </td>
                  <td class="num whitespace-nowrap">
                    <button type="button" class="mf-btn-link mr-2" [attr.aria-expanded]="verHistorial() === c.documento" [attr.aria-label]="'Historial de ' + c.razon_social" (click)="alternarHistorial(c)">Historial</button>
                    <button type="button" class="mf-btn mf-btn-chico" [class.mf-btn-suave]="c.verificado || (c.situacion && c.inscripcion)" [attr.aria-label]="(c.verificado ? 'Cambiar ' : 'Aprobar ') + c.razon_social" (click)="editar(c)">{{ c.verificado ? 'Cambiar' : 'Aprobar' }}</button>
                  </td>
                }
              </tr>
              @if (editando() === c.documento) {
                <tr class="mf-fila-activa">
                  <td colspan="6">
                    <div class="flex flex-wrap items-end gap-3">
                      <label class="flex flex-col gap-1 text-xs font-semibold">Fuente de verificación
                        <input class="mf-input !w-72" maxlength="120" placeholder="Ej.: padrón de AGIP, constancia de inscripción" [(ngModel)]="fuente" />
                      </label>
                      <label class="flex flex-col gap-1 text-xs font-semibold">Fecha de consulta
                        <input class="mf-input !w-44" type="date" [(ngModel)]="consultado" />
                      </label>
                      <label class="flex flex-col gap-1 text-xs font-semibold">Motivo del cambio
                        <input class="mf-input !w-72" maxlength="300" placeholder="Opcional" [(ngModel)]="motivo" (keydown.enter)="guardar(c)" />
                      </label>
                      <span class="mf-ayuda">Queda aprobado a tu nombre y se registra en el historial.</span>
                    </div>
                  </td>
                </tr>
              }
              @if (verHistorial() === c.documento) {
                <tr>
                  <td colspan="6" class="!bg-[var(--color-fondo)]">
                    @if (historial(); as h) {
                      @if (h.length) {
                        <table class="mf-tabla">
                          <thead><tr><th>Fecha</th><th>Usuario</th><th>Campo</th><th>Antes → después</th><th>Motivo</th><th>Fuente</th></tr></thead>
                          <tbody>
                            @for (x of h; track $index) {
                              <tr>
                                <td class="whitespace-nowrap">{{ x.fecha | date: 'dd/MM/yyyy HH:mm' }}</td>
                                <td>{{ x.usuario || '—' }}</td>
                                <td>{{ nombresCampo[x.campo] || x.campo }}</td>
                                <td class="mono whitespace-nowrap">{{ x.anterior ?? '(vacío)' }} → <strong>{{ x.nuevo ?? '(vacío)' }}</strong></td>
                                <td class="text-sm">{{ x.motivo || '—' }}</td>
                                <td class="text-sm">{{ x.fuente || '—' }}</td>
                              </tr>
                            }
                          </tbody>
                        </table>
                      } @else { <p class="mf-sub m-0">Sin cambios registrados.</p> }
                    } @else { <p class="mf-sub m-0">Cargando…</p> }
                  </td>
                </tr>
              }
            } @empty {
              <tr>
                <td colspan="6" class="mf-tenue">
                  @if (cargando()) { Cargando… }
                  @else if (buscar || filtro() !== 'todos') { Nada que mostrar con esos filtros. }
                  @else {
                    <div class="cf-vacio">
                      <strong>Todavía no hay contribuyentes</strong>
                      <p>Aparecen solos cuando cargás el TXT de percepciones y retenciones de un período.</p>
                      <a class="mf-btn" routerLink="/">Ir al Panel</a>
                    </div>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <app-paginador [total]="datos().total" [porPagina]="datos().por_pagina" [pagina]="pagina()" (cambiar)="cargar($event)" />
    </section>
  `,
})
export class Contribuyentes {
  protected api = inject(Api);
  private toast = inject(ToastService);
  situaciones = [
    { codigo: '1', nombre: 'Local' },
    // No es un código de AGIP: es un local que en AGIP figura como RS. Se guarda como 1 con su CUIT.
    { codigo: 'RS', nombre: 'Local (figura RS en AGIP)' },
    { codigo: '2', nombre: 'Convenio Multilateral' },
    { codigo: '4', nombre: 'No inscripto' },
  ];
  datos = signal<Pagina<Contribuyente>>(paginaVacia);
  pagina = signal(1);
  editando = signal<string | null>(null);
  error = signal<string[]>([]);
  buscar = '';
  filtro = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('filtro') ?? 'todos');
  cargando = signal(true);
  filtros = [
    { id: 'todos', texto: 'Todos' },
    { id: 'incompletos', texto: 'Con datos faltantes' },
    { id: 'sin_verificar', texto: 'Sin aprobar' },
  ];
  situacion = '';
  inscripcion = '';
  fuente = '';
  consultado = '';
  motivo = '';
  verHistorial = signal<string | null>(null);
  historial = signal<CambioPadron[] | null>(null);
  nombresCampo: Record<string, string> = { situacion: 'Situación IB', inscripcion: 'Inscripción', estado: 'Estado' };

  constructor() {
    this.cargar(1);
  }

  nombreSituacion(codigo: string) {
    return this.situaciones.find((s) => s.codigo === codigo)?.nombre ?? 'Régimen Simplificado (hasta 2019)';
  }

  async cargar(pagina: number) {
    try {
      this.datos.set(await this.api.get('contribuyentes', { pagina, filtro: this.filtro(), buscar: this.buscar }));
      this.pagina.set(pagina);
      this.editando.set(null);
      this.error.set([]);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.cargando.set(false);
    }
  }

  /** Local cuyo número es su propio CUIT: en AGIP figura como RS. */
  esRS(c: Contribuyente) {
    return c.situacion === '1' && c.inscripcion === c.documento;
  }

  editar(c: Contribuyente) {
    this.situacion = this.esRS(c) ? 'RS' : c.situacion && c.situacion !== '5' ? c.situacion : '1';
    this.inscripcion = this.situacion === '1' ? (c.inscripcion ?? '') : '';
    this.fuente = c.verificado ? (c.fuente ?? '') : '';
    this.consultado = new Date().toISOString().slice(0, 10);
    this.motivo = '';
    this.error.set([]);
    this.editando.set(c.documento);
  }

  alternarHistorial(c: Contribuyente) {
    if (this.verHistorial() === c.documento) {
      this.verHistorial.set(null);
      return;
    }
    this.verHistorial.set(c.documento);
    void this.cargarHistorial(c.documento);
  }

  private async cargarHistorial(documento: string) {
    this.historial.set(null);
    try {
      this.historial.set(await this.api.get<CambioPadron[]>(`contribuyentes/${documento}/historial`));
    } catch (e) {
      this.error.set(explicar(e));
      this.verHistorial.set(null);
    }
  }

  async guardar(c: Contribuyente) {
    try {
      const rs = this.situacion === 'RS';
      const guardado = await this.api.put<Contribuyente>(`contribuyentes/${c.documento}`, {
        situacion: rs ? '1' : this.situacion,
        inscripcion: rs ? c.documento : this.inscripcion || null,
        fuente: this.fuente || null,
        motivo: this.motivo || null,
        consultado: this.consultado || null,
      });
      if (this.verHistorial() === c.documento) void this.cargarHistorial(c.documento);
      // Se actualiza la fila sin recargar, para no perder el lugar en la lista.
      this.datos.update((d) => ({ ...d, filas: d.filas.map((x) => (x.documento === c.documento ? guardado : x)) }));
      this.editando.set(null);
      this.error.set([]);
      void this.api.contarIncompletos();
      if (this.situacion === '1' && guardado.situacion === '2') {
        this.toast.ok('Guardado como Convenio Multilateral', 'El número empieza con 900: se usa el CUIT.');
      } else {
        this.toast.ok('Contribuyente aprobado', c.razon_social);
      }
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
