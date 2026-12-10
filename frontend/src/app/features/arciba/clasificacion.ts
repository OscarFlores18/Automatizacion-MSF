import { DecimalPipe } from '@angular/common';
import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, explicar } from '../../core/services/api';
import { Paginador } from '../../shared/components/paginador';
import { EstadoAgip, LineaTxtFinal, Pagina } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { ArcibaService, EnAgip } from './arciba.service';
import { ConsultaAgipArciba } from './consulta-agip';
import { ArcibaMarco } from './marco';

type Filtro = 'todas' | 'revisar' | 'corregido' | '1' | '2' | '4';

const AGIP: Record<EstadoAgip, { texto: string; clase: string }> = {
  pendiente: { texto: 'Pendiente de consulta', clase: 'mf-badge-aviso' },
  no_hace_falta: { texto: '—', clase: '' },
  IB: { texto: 'IB (local)', clase: 'mf-badge-ok' },
  CM: { texto: 'CM', clase: 'mf-badge-ok' },
  RS: { texto: 'RS', clase: 'mf-badge-ok' },
  NI: { texto: 'No inscripto', clase: 'mf-badge-ok' },
  CM_RS: { texto: 'Convenio (verificado)', clase: 'mf-badge-ok' },
  verificado: { texto: 'Verificado', clase: 'mf-badge-ok' },
};

/** Paso 4: el TXT final con sus columnas separadas, la categoría y el código antes y después, y AGIP. */
@Component({
  imports: [ArcibaMarco, ConsultaAgipArciba, CuitPipe, DecimalPipe, FormsModule, Paginador],
  styles: `
    .cl-cats { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
    .cl-cat { padding: 10px 12px; border: 1px solid var(--color-borde); border-radius: 8px; background: #fff; font-size: 0.86rem; }
    .cl-cat b { display: block; font-size: 0.95rem; }
    .cl-cambio { white-space: nowrap; font-family: var(--fuente-mono, monospace); }
    .cl-cambio s { color: var(--color-tenue); }
    tr.corregido td { background: #eef8f1; }
    tr.revisar td { background: #fff8e1; }
    .cl-aviso { padding: 12px 14px; border: 1px solid #f2d49b; border-left: 4px solid var(--color-aviso, #d97706); border-radius: 8px; background: #fff8eb; font-size: 0.92rem; }
    .cl-editar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .cl-editar .mf-input { width: 130px; }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/clasificacion">
      @if (s.datos(); as d) {
        <div class="cl-aviso" role="note">
          <b>Ojo:</b> en este paso el TXT y el Libro Mayor ya <b>no tienen las filas amarillas ni las naranjas</b>: se eliminaron de los dos
          ({{ d.eliminadas.length | number }} líneas del TXT y {{ d.conteo_mayor.amarillo + d.conteo_mayor.naranja | number }} filas del mayor).
          Acá se trabaja sobre lo que quedó: {{ d.totales.lineas_rp | number }} líneas.
        </div>
        <div class="cl-cats">
          <div class="cl-cat"><b>1 · Contribuyente local</b>Se consulta en AGIP. IB: queda 1 con su Nro. de inscripción (11 cifras, con ceros adelante).</div>
          <div class="cl-cat"><b>2 · Convenio Multilateral</b>CM o RS en AGIP, o un 1 con su CUIT o con un número 900: va el CUIT en el código.</div>
          <div class="cl-cat"><b>4 · No inscripto</b>Código 00000000000 (once ceros).</div>
        </div>
        <p class="mf-ayuda m-0">El sistema no cambia una categoría por suposición: si un 1 no se buscó en AGIP queda <b>pendiente de revisión</b> y no se puede aprobar.
          Lo que encuentre el bot queda guardado por CUIT para los próximos meses.</p>

        <app-arciba-consulta-agip />

        <section class="mf-panel" aria-labelledby="t-cls">
          <div class="mf-panel-titulo"><h2 id="t-cls">TXT final ({{ d.totales.lineas_rp | number }} líneas, sin amarillo ni naranja)</h2>
            <span class="mf-sub">{{ d.cambiadas | number }} corregidas · {{ d.a_verificar.length | number }} CUIT pendientes de AGIP</span></div>
          <div class="flex flex-wrap items-end gap-3 mb-3">
            <div class="cl-filtros" role="group" aria-label="Filtrar líneas">
              @for (f of filtros; track f.id) {
                <button type="button" class="cl-filtro" [class.activo]="filtro() === f.id" [attr.aria-pressed]="filtro() === f.id" (click)="filtro.set(f.id); cargar(1)">{{ f.texto }}</button>
              }
            </div>
            <label class="mf-campo"><span>Buscar</span><input class="mf-input" [(ngModel)]="buscar" (keyup.enter)="cargar(1)" placeholder="CUIT o razón social" /></label>
          </div>
          @if (lineas(); as t) {
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead><tr><th>Línea</th><th>CUIT</th><th>Razón social</th><th class="num">Percepción</th><th>Categoría</th><th>Código</th><th>Consulta AGIP</th><th>Estado</th><th>Motivo del cambio</th><th></th></tr></thead>
                <tbody>
                  @for (l of t.filas; track l.indice) {
                    <tr [class.corregido]="l.estado === 'corregido'" [class.revisar]="l.estado === 'revisar'">
                      <td>{{ l.linea }}</td><td class="mono">{{ l.documento | cuit }}</td><td>{{ l.razon_social }}</td>
                      <td class="num">{{ l.total | number: '1.2-2' }}</td>
                      <td class="cl-cambio">@if (l.situacion_antes !== l.situacion) { <s>{{ l.situacion_antes }}</s> → } {{ l.situacion }}</td>
                      <td class="cl-cambio">@if (l.inscripcion_antes !== l.inscripcion) { <s>{{ l.inscripcion_antes }}</s> → } {{ l.inscripcion }}</td>
                      <td>@if (agip[l.agip].clase) { <span class="mf-badge" [class]="agip[l.agip].clase">{{ agip[l.agip].texto }}</span> } @else { — }</td>
                      <td>{{ l.estado === 'corregido' ? 'Corregido' : l.estado === 'revisar' ? 'Revisar' : 'Sin cambios' }}</td>
                      <td class="text-sm">{{ l.motivo ?? '' }}</td>
                      <td>
                        @if (editando() === l.documento) {
                          <div class="cl-editar">
                            <select class="mf-select" [(ngModel)]="en" [attr.aria-label]="'En AGIP figura, para ' + l.razon_social">
                              <option value="IB">IB (local)</option><option value="CM">CM</option><option value="RS">RS</option><option value="NI">No inscripto</option>
                            </select>
                            @if (en === 'IB') { <input class="mf-input" placeholder="Nro. inscrip. IB" [(ngModel)]="nro" [attr.aria-label]="'Nro. de inscripción de ' + l.razon_social" /> }
                            <button type="button" class="mf-btn mf-btn-chico" [disabled]="en === 'IB' && !nro.trim()" (click)="guardar(l.documento)">Guardar</button>
                            <button type="button" class="mf-btn-link" (click)="editando.set(null)">Cancelar</button>
                          </div>
                        } @else {
                          <button type="button" class="mf-btn mf-btn-chico" [class.mf-btn-suave]="l.estado !== 'revisar'" (click)="editar(l)">Corregir</button>
                        }
                      </td>
                    </tr>
                  } @empty { <tr><td colspan="10" class="mf-tenue">Nada con este filtro.</td></tr> }
                </tbody>
              </table>
            </div>
            <app-paginador [total]="t.total" [porPagina]="t.por_pagina" [pagina]="pagina()" (cambiar)="cargar($event)" />
          } @else { <p class="mf-sub m-0">Cargando…</p> }
        </section>

        <section class="mf-panel" aria-labelledby="t-corr">
          <div class="mf-panel-titulo"><h2 id="t-corr">Corregidos con AGIP</h2><span class="mf-sub">{{ corregidos()?.total ?? 0 | number }} líneas con lo que figura en AGIP</span></div>
          @if (corregidos(); as t) {
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead><tr><th>Línea</th><th>CUIT</th><th>Razón social</th><th>En AGIP figura</th><th>Categoría</th><th>Código</th><th>Motivo</th></tr></thead>
                <tbody>
                  @for (l of t.filas; track l.indice) {
                    <tr class="corregido">
                      <td>{{ l.linea }}</td><td class="mono">{{ l.documento | cuit }}</td><td>{{ l.razon_social }}</td>
                      <td><span class="mf-badge mf-badge-ok">{{ agip[l.agip].texto }}</span></td>
                      <td class="cl-cambio">@if (l.situacion_antes !== l.situacion) { <s>{{ l.situacion_antes }}</s> → } {{ l.situacion }}</td>
                      <td class="cl-cambio">@if (l.inscripcion_antes !== l.inscripcion) { <s>{{ l.inscripcion_antes }}</s> → } {{ l.inscripcion }}</td>
                      <td class="text-sm">{{ l.motivo ?? '' }}</td>
                    </tr>
                  } @empty { <tr><td colspan="7" class="mf-tenue">Todavía no se corrigió ninguno: tocá «Buscar en AGIP».</td></tr> }
                </tbody>
              </table>
            </div>
            <app-paginador [total]="t.total" [porPagina]="t.por_pagina" [pagina]="paginaCorr()" (cambiar)="cargarCorregidos($event)" />
          }
        </section>
      }
    </app-arciba-marco>
  `,
})
export class ClasificacionArciba {
  private readonly api = inject(Api);
  protected readonly s = inject(ArcibaService);
  protected readonly agip = AGIP;
  protected readonly filtros: { id: Filtro; texto: string }[] = [
    { id: 'todas', texto: 'Todas' },
    { id: 'revisar', texto: 'A revisar en AGIP' },
    { id: 'corregido', texto: 'Corregidas' },
    { id: '1', texto: 'Categoría 1' },
    { id: '2', texto: 'Categoría 2' },
    { id: '4', texto: 'Categoría 4' },
  ];
  protected readonly filtro = signal<Filtro>('todas');
  protected readonly lineas = signal<Pagina<LineaTxtFinal> | null>(null);
  protected readonly pagina = signal(1);
  protected readonly editando = signal<string | null>(null);
  protected buscar = '';
  protected en: EnAgip = 'IB';
  protected nro = '';

  constructor() {
    effect(() => {
      this.s.periodo.id();
      this.s.version();
      this.s.datos();
      untracked(() => {
        void this.cargar(this.pagina());
        void this.cargarCorregidos(this.paginaCorr());
      });
    });
  }

  async cargar(pagina: number) {
    const id = this.s.periodo.id();
    if (!id || this.s.sinMayor()) return;
    try {
      this.lineas.set(await this.api.get<Pagina<LineaTxtFinal>>(`periodos/${id}/depuracion/txt-final`,
        { pagina, filtro: this.filtro(), buscar: this.buscar }));
      this.pagina.set(pagina);
    } catch (e) {
      this.s.error.set(explicar(e));
    }
  }

  protected readonly corregidos = signal<Pagina<LineaTxtFinal> | null>(null);
  protected readonly paginaCorr = signal(1);

  async cargarCorregidos(pagina: number) {
    const id = this.s.periodo.id();
    if (!id || this.s.sinMayor()) return;
    try {
      this.corregidos.set(await this.api.get<Pagina<LineaTxtFinal>>(`periodos/${id}/depuracion/txt-final`, { pagina, filtro: 'agip' }));
      this.paginaCorr.set(pagina);
    } catch (e) {
      this.s.error.set(explicar(e));
    }
  }

  protected editar(l: LineaTxtFinal) {
    this.en = l.situacion === '4' ? 'NI' : l.situacion === '2' ? 'CM' : 'IB';
    this.nro = l.situacion === '1' ? l.inscripcion.replace(/^0+/, '') : '';
    this.editando.set(l.documento);
  }

  protected async guardar(documento: string) {
    if (await this.s.verificar(documento, this.en, this.nro)) this.editando.set(null);
  }
}
