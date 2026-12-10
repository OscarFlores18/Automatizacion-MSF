import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, explicar } from '../../core/services/api';
import { EjecucionesService } from '../../core/services/arciba.service';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { Alerta } from '../../shared/components/alerta';
import { Icono } from '../../shared/components/icono';
import { Paginador } from '../../shared/components/paginador';
import { Plegable } from '../../shared/components/plegable';
import { ArchivoCargado, CambioTxt, Pagina, Salida, paginaVacia } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';

const CAMPOS: Record<string, string> = { situacion_ib: 'Situación IB', inscripcion_ib: 'N.º de inscripción' };
const TIPOS: Record<string, string> = { RP: 'TXT de percepciones y retenciones', P: 'Percepciones', R: 'Retenciones', NC: 'Notas de crédito', LM: 'Libro Mayor' };

/**
 * Trazabilidad del período: qué archivo exacto se cargó (con su huella SHA-256), qué campos
 * del TXT se corrigen y por qué, y cada versión generada con su control.
 */
@Component({
  selector: 'app-trazabilidad',
  imports: [Alerta, CuitPipe, DatePipe, DecimalPipe, FormsModule, Icono, Paginador, Plegable],
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; margin-top: 16px; }
    .tz-hash { font-family: var(--font-mono, monospace); font-size: 0.75rem; color: var(--color-tenue); cursor: help; }
    .tz-de { color: var(--color-tenue); text-decoration: line-through; }
    .tz-a { font-weight: 700; color: var(--color-acento-texto); }
    .tz-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
    .tz-version { display: flex; flex-direction: column; gap: 6px; padding: 12px 0; border-top: 1px solid var(--color-borde); }
    .tz-version:first-of-type { border-top: 0; padding-top: 0; }
    .tz-archivos { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 4px 12px; align-items: center; font-size: 0.82rem; }
    .tz-archivos a { color: var(--color-acento-texto); font-weight: 600; }
  `,
  template: `
    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <app-plegable titulo="Archivos cargados" clave="traz-archivos" [cerradoAlEmpezar]="true"
      sub="El original se guarda sin tocar. La huella SHA-256 permite comprobar después que es el mismo archivo."
      [resumen]="cargados().length + (cargados().length === 1 ? ' archivo' : ' archivos')">
      @if (cargados().length) {
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>Tipo</th><th>Archivo</th><th>Cargado</th><th>Usuario</th><th class="num">Tamaño</th><th>SHA-256</th><th><span class="sr-only">Descargar</span></th></tr></thead>
            <tbody>
              @for (a of cargados(); track a.id) {
                <tr>
                  <td class="whitespace-nowrap">{{ a.tipos }}</td>
                  <td class="font-semibold">{{ a.nombre }}</td>
                  <td class="whitespace-nowrap">{{ a.cargado | date: 'dd/MM/yyyy HH:mm' }}</td>
                  <td>{{ a.usuario || '—' }}</td>
                  <td class="num whitespace-nowrap">{{ a.tamanio === null ? '—' : (a.tamanio / 1024 | number: '1.0-1') + ' KB' }}</td>
                  <td>@if (a.sha256) { <span class="tz-hash" [title]="a.sha256">{{ a.sha256.slice(0, 16) }}…</span> } @else { <span class="mf-tenue">Cargado antes de guardar la huella</span> }</td>
                  <td class="num"><a class="mf-btn mf-btn-suave mf-btn-chico" [href]="'/api/periodos/' + periodo() + '/originales/' + a.id" title="Descargar el original"><app-icono nombre="descargar" [tamano]="14" /> Original</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else { <p class="mf-sub m-0">El período todavía no tiene archivos.</p> }
    </app-plegable>

    <app-plegable titulo="Cambios que se aplican al TXT" clave="traz-cambios"
      sub="Cada campo que cambia respecto del TXT de SAP: valor original, valor corregido y motivo. El original no se modifica."
      [resumen]="cambios().total ? cambios().total + (cambios().total === 1 ? ' cambio' : ' cambios') : 'Sin cambios'">
      @if (motivos().length) {
        <div class="tz-chips">
          @for (m of motivos(); track m.texto) { <span class="mf-badge" [class.mf-badge-ok]="m.aprobado" [class.mf-badge-aviso]="!m.aprobado">{{ m.texto }}: {{ m.cantidad }}</span> }
        </div>
      }
      <form class="mf-filtros !gap-2 mb-3" role="search" (ngSubmit)="pagina.set(1); recargar()">
        <input class="mf-input !w-64" type="search" name="buscar" placeholder="CUIT o comprobante…" aria-label="Buscar cambio por CUIT o comprobante" [(ngModel)]="buscar" />
        <button class="mf-btn mf-btn-suave">Buscar</button>
      </form>
      @if (cambios().filas.length) {
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>Línea</th><th>CUIT</th><th>Comprobante</th><th>Campo</th><th>Valor original → corregido</th><th>Motivo</th></tr></thead>
            <tbody>
              @for (c of cambios().filas; track $index) {
                <tr>
                  <td class="num">{{ c.linea }}</td>
                  <td class="mono whitespace-nowrap">{{ c.documento | cuit }}</td>
                  <td class="mono whitespace-nowrap">{{ c.comprobante }}</td>
                  <td class="whitespace-nowrap">{{ campos[c.campo] || c.campo }}</td>
                  <td class="mono whitespace-nowrap"><span class="tz-de">{{ c.original.trim() || '(vacío)' }}</span> → <span class="tz-a">{{ c.corregido }}</span></td>
                  <td class="text-sm">{{ c.motivo }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <app-paginador [total]="cambios().total" [porPagina]="cambios().por_pagina" [pagina]="pagina()" (cambiar)="pagina.set($event); recargar()" />
      } @else {
        <p class="mf-sub m-0">{{ buscar ? 'Ningún cambio con esa búsqueda.' : 'El TXT sale igual al de SAP en situación e inscripción.' }}</p>
      }
    </app-plegable>

    <app-plegable titulo="Versiones generadas" clave="traz-versiones" [cerradoAlEmpezar]="true"
      sub="Cada generación queda en su carpeta: nunca se pisa una anterior."
      [resumen]="salidas().length + (salidas().length === 1 ? ' versión' : ' versiones')">
      @for (s of salidas(); track s.carpeta) {
        <div class="tz-version">
          <div class="flex flex-wrap items-center gap-2">
            <strong>{{ s.carpeta }}</strong>
            @if (s.manifiesto; as m) {
              @if (m.bloqueado) { <span class="mf-badge mf-badge-error">Bloqueado para presentar</span> } @else { <span class="mf-badge mf-badge-ok">Control estructural OK</span> }
              <span class="mf-sub">por {{ m.usuario }} · {{ m.cambios }} {{ m.cambios === 1 ? 'cambio' : 'cambios' }}</span>
              @if (m.anterior) { <span class="mf-sub">· contra {{ m.anterior }}: {{ resumenDiferencias(s) }}</span> }
            } @else { <span class="mf-sub">Versión anterior al registro de huellas.</span> }
          </div>
          @if (s.manifiesto?.control?.length) { <app-alerta nivel="error" [mensajes]="s.manifiesto!.control" /> }
          <div class="tz-archivos">
            @for (f of s.archivos; track f) {
              <a [href]="'/api/periodos/' + periodo() + '/salidas/' + s.carpeta + '/' + f">{{ f }}</a>
              <span class="mf-sub">{{ s.manifiesto?.archivos?.[f]?.registros ?? '' }}{{ s.manifiesto?.archivos?.[f]?.registros !== null && s.manifiesto?.archivos?.[f] ? ' registros' : '' }}</span>
              @if (s.manifiesto?.archivos?.[f]; as h) { <span class="tz-hash" [title]="h.sha256">{{ h.sha256.slice(0, 16) }}…</span> } @else { <span></span> }
            }
          </div>
        </div>
      } @empty { <p class="mf-sub m-0">Todavía no se generó ninguna versión.</p> }
    </app-plegable>
  `,
})
export class Trazabilidad {
  readonly periodo = input.required<string>();
  private readonly api = inject(Api);
  private readonly ejecuciones = inject(EjecucionesService);
  private readonly activo = inject(PeriodoActivoService);
  protected readonly campos = CAMPOS;
  protected readonly error = signal<string[]>([]);
  protected readonly cambios = signal<Pagina<CambioTxt> & { por_motivo?: Record<string, number> }>(paginaVacia);
  protected readonly salidas = signal<Salida[]>([]);
  protected readonly pagina = signal(1);
  protected buscar = '';

  /** Un TXT con percepciones y retenciones figura en los dos cuadros: se muestra una vez. */
  protected readonly cargados = computed(() => {
    const porId = new Map<number, ArchivoCargado & { tipos: string }>();
    for (const [tipo, a] of Object.entries(this.activo.resumen()?.archivos ?? {})) {
      if (!a) continue;
      const previo = porId.get(a.id);
      porId.set(a.id, { ...a, tipos: previo ? 'Percepciones y retenciones' : (TIPOS[tipo] ?? tipo) });
    }
    return [...porId.values()];
  });

  protected readonly motivos = computed(() =>
    Object.entries(this.cambios().por_motivo ?? {}).map(([texto, cantidad]) => ({ texto, cantidad, aprobado: texto.startsWith('Padrón aprobado') })),
  );

  constructor() {
    effect(() => {
      const id = this.periodo();
      this.activo.resumen(); // se recarga cuando cambia el período o sus archivos
      untracked(() => {
        this.pagina.set(1);
        void this.recargar(id);
      });
    });
  }

  protected resumenDiferencias(s: Salida) {
    const d = Object.values(s.manifiesto?.diferencias ?? {});
    const agregadas = d.reduce((t, x) => t + x.agregadas, 0);
    const quitadas = d.reduce((t, x) => t + x.quitadas, 0);
    return agregadas || quitadas ? `+${agregadas} / −${quitadas} líneas` : 'sin diferencias';
  }

  protected async recargar(id = this.periodo()) {
    try {
      const [cambios, salidas] = await Promise.all([
        this.api.get<Pagina<CambioTxt> & { por_motivo: Record<string, number> }>(`periodos/${id}/cambios`, { pagina: this.pagina(), buscar: this.buscar }),
        this.ejecuciones.salidas(id),
      ]);
      this.cambios.set(cambios);
      this.salidas.set(salidas);
      this.error.set([]);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
