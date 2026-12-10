import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, explicar } from '../../core/services/api';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { Paginador } from '../../shared/components/paginador';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { VistaDepuracion } from '../../shared/models/modelos';

type Ver = 'mes' | 'amarillo' | 'naranja' | 'quedan' | 'todos';
type EnAgip = '' | 'IB' | 'CM' | 'RS' | 'NI';

const ESTADOS: Record<VistaDepuracion['descuento']['estado'], string> = {
  exacta: 'Encontré líneas que suman exactamente el total.',
  manual: 'Elegidas a mano.',
  sin_combinacion: 'Ninguna combinación de líneas suma exactamente el total: elegilas a mano.',
  sin_lineas: 'No hay líneas de ese cliente en el TXT.',
  nada_que_descontar: 'No hay notas de crédito sin encontrar: no se descuenta nada.',
};

/** Depuración del TXT con el Libro Mayor: naranja, amarillo, descuento al cliente, 1-2-4 y TXT final. */
@Component({
  imports: [Alerta, ConfirmModal, CuitPipe, DecimalPipe, Encabezado, FormsModule, Icono, Paginador, RouterLink],
  styles: `
    .dp-cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
    .dp-cifra { padding: 14px 16px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; }
    .dp-cifra span { display: block; color: var(--color-tenue); font-size: 0.78rem; font-weight: 700; }
    .dp-cifra strong { display: block; margin-top: 4px; font-size: 1.25rem; font-variant-numeric: tabular-nums; }
    .dp-cifra small { display: block; margin-top: 2px; color: var(--color-tenue); font-size: 0.76rem; }
    .dp-cifra.naranja { border-color: #f4b183; background: #fdeee6; }
    .dp-cifra.amarillo { border-color: #e6cf7a; background: #fff8e1; }
    .dp-cifra.final { border-color: #9fd8b4; background: #eef8f1; }
    tr.dp-amarillo td { background: #fff2cc; }
    tr.dp-naranja td { background: #f8cbad; }
    .dp-leyenda { display: inline-flex; align-items: center; gap: 6px; font-size: 0.8rem; color: var(--color-tenue); }
    .dp-leyenda i { width: 14px; height: 14px; border-radius: 3px; }
    .dp-leyenda i.a { background: #fff2cc; border: 1px solid #e6cf7a; }
    .dp-leyenda i.n { background: #f8cbad; border: 1px solid #e59a6b; }
    .dp-agip { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .dp-agip .mf-input { width: 130px; }
  `,
  template: `
    <app-encabezado titulo="ARCIBA · Depuración y TXT final" [bajada]="'TXT de ' + (periodo.nombre() ?? 'el período') + ' depurado con el Libro Mayor. Arma archivos nuevos: no toca el TXT original ni e-ARCIBA.'" />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (!periodo.id()) {
      <section class="mf-panel"><div class="cf-vacio"><strong>Todavía no hay períodos</strong><p>Cargá los archivos del mes en Nueva ejecución.</p><a class="mf-btn" routerLink="/nueva-ejecucion">Nueva ejecución</a></div></section>
    } @else if (sinMayor()) {
      <section class="mf-panel"><div class="cf-vacio"><strong>{{ sinMayor() }}</strong><p>La depuración necesita el TXT y el Libro Mayor del mes (de ahí salen las notas de crédito).</p><a class="mf-btn" [routerLink]="pideColumnas() ? '/libro-mayor' : '/nueva-ejecucion'">{{ pideColumnas() ? 'Elegir las columnas del mayor' : 'Cargar en Nueva ejecución' }}</a></div></section>
    } @else if (datos(); as d) {
      @if (d.avisos.length) { <app-alerta nivel="aviso" [mensajes]="d.avisos" /> }

      @if (d.pago.elegido === null) {
        <section class="mf-panel" aria-labelledby="t-pago">
          <div class="mf-panel-titulo"><h2 id="t-pago">¿Cuál es el pago del mes anterior en el Libro Mayor?</h2></div>
          <p class="mf-sub m-0 mb-3">El pago no es una nota de crédito: se deja afuera del naranja. Son sugerencias, confirmá cuál es.</p>
          <div class="flex flex-col gap-2">
            @for (c of d.pago.candidatos; track c.fila) {
              <div class="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--color-borde)] px-3 py-2">
                <strong>Fila {{ c.fila }}</strong>
                <span>{{ c.fecha }} · {{ c.descripcion || '(sin descripción)' }} · <b>{{ c.importe | number: '1.2-2' }}</b></span>
                <span class="mf-sub flex-1">{{ c.motivos.join(' · ') }}</span>
                <button type="button" class="mf-btn mf-btn-chico" (click)="elegirPago(c.fila)">Es este</button>
              </div>
            } @empty { <p class="mf-sub m-0">No encontré un cargo del mes que parezca el pago.</p> }
            <button type="button" class="mf-btn mf-btn-suave mf-btn-chico self-start" (click)="elegirPago(0)">El pago no está en este mayor</button>
          </div>
        </section>
      } @else {
        <p class="mf-ayuda m-0">Pago del mes anterior: {{ d.pago.elegido ? 'fila ' + d.pago.elegido + ' · ' + (d.pago.importe | number: '1.2-2') : 'no está en este mayor' }}
          · <button type="button" class="mf-btn-link" (click)="elegirPago(null)">Cambiar</button></p>
      }

      <div class="dp-cifras">
        <div class="dp-cifra"><span>A pagar según el TXT original</span><strong>{{ d.totales.txt_a_pagar | number: '1.2-2' }}</strong>
          <small>{{ d.totales.txt_rp | number: '1.2-2' }} − NC {{ d.totales.txt_nc | number: '1.2-2' }}</small></div>
        <div class="dp-cifra naranja"><span>NC no encontradas en el mayor</span><strong>{{ d.notas_no_encontradas.total | number: '1.2-2' }}</strong>
          <small>{{ d.notas_no_encontradas.cantidad }} notas de crédito en naranja</small></div>
        <div class="dp-cifra naranja"><span>Descontado de {{ d.cliente }}</span><strong>{{ d.descuento.suma_elegidas | number: '1.2-2' }}</strong>
          <small>{{ d.descuento.elegidas.length }} líneas del TXT en naranja</small></div>
        <div class="dp-cifra amarillo"><span>Sacado del TXT por amarillo</span><strong>{{ +d.totales.sacado_amarillo_rp - +d.totales.sacado_amarillo_nc | number: '1.2-2' }}</strong>
          <small>{{ d.conteo_mayor.amarillo }} filas del mayor: facturas y NC que se anulan</small></div>
        <div class="dp-cifra final"><span>A pagar según el TXT final</span><strong>{{ d.totales.final_a_pagar | number: '1.2-2' }}</strong>
          <small>{{ d.totales.lineas_rp }} líneas · {{ d.totales.lineas_nc }} NC</small></div>
      </div>

      <section class="mf-panel">
        <div class="flex flex-wrap items-center gap-3">
          <app-icono nombre="descargar" [tamano]="20" />
          <span class="min-w-0 flex-1"><strong>TXT final, Excel de lo que se sacó y Libro Mayor con colores</strong>
            <span class="mf-sub"> · un .zip con el TXT depurado (percepciones/retenciones y notas de crédito) y el Excel</span></span>
          <a class="mf-btn" [href]="'/api/periodos/' + periodo.id() + '/depuracion/descargar'"><app-icono nombre="descargar" [tamano]="16" /> Descargar</a>
        </div>
      </section>

      <section class="mf-panel" aria-labelledby="t-earciba">
        <div class="mf-panel-titulo"><h2 id="t-earciba">Subir el TXT final a e-ARCIBA</h2></div>
        <p class="mf-sub m-0 mb-3">El bot entra a e-ARCIBA, abre la DDJJ abierta de {{ periodo.nombre() }}, elimina la carga de Retenciones/Percepciones,
          agrega una nueva por Importación y carga el TXT final. Después frena: <b>nunca presenta la DDJJ</b>. Si e-ARCIBA da errores, los muestra y no reintenta.
          El ensayo hace el mismo camino hasta encontrar los botones y no toca nada.</p>
        @if (d.impedimentos.length) { <app-alerta nivel="aviso" [mensajes]="['Antes de subirlo:', ...d.impedimentos]" /> }
        <div class="flex flex-wrap items-center gap-2 mt-3">
          <button type="button" class="mf-btn mf-btn-suave" [disabled]="lanzando()" (click)="cargarEnEarciba(true)">Ensayo (no cambia nada)</button>
          <button type="button" class="mf-btn" [disabled]="lanzando() || d.impedimentos.length > 0" (click)="confirmarCarga.set(true)">Eliminar la carga y subir el TXT final</button>
          <a class="mf-btn-link" routerLink="/automatizacion">Ver el avance del bot →</a>
        </div>
      </section>
      <app-confirm-modal [(abierto)]="confirmarCarga" [titulo]="'¿Subir el TXT final de ' + periodo.nombre() + ' a e-ARCIBA?'" textoConfirmar="Eliminar y subir" [peligro]="true" (confirmado)="cargarEnEarciba(false)">
        En la DDJJ abierta del período se elimina la carga de Retenciones/Percepciones y se importa el TXT final
        ({{ d.totales.lineas_rp }} líneas, {{ d.totales.final_rp | number: '1.2-2' }}). La DDJJ no se presenta.
      </app-confirm-modal>

      <section class="mf-panel" aria-labelledby="t-desc">
        <div class="mf-panel-titulo"><h2 id="t-desc">NC no encontradas → se descuentan de {{ d.cliente }}</h2></div>
        <p class="mf-sub m-0 mb-3">Las notas de crédito del mes que no se anulan con su factura suman <b>{{ d.descuento.objetivo | number: '1.2-2' }}</b>.
          Se sacan del TXT líneas de este cliente por ese total. {{ estados[d.descuento.estado] }}
          @if (+d.descuento.diferencia !== 0 && d.descuento.estado !== 'nada_que_descontar') { <span class="mf-badge mf-badge-aviso">Diferencia {{ d.descuento.diferencia | number: '1.2-2' }}</span> }</p>
        <div class="flex flex-wrap items-end gap-2 mb-3">
          <label class="mf-campo"><span>Cliente (parte del nombre o CUIT)</span><input class="mf-input" [(ngModel)]="cliente" /></label>
          <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="guardarCliente()">Cambiar cliente</button>
        </div>
        @if (d.descuento.lineas.length) {
          <div class="mf-scroll">
            <table class="mf-tabla">
              <thead><tr><th>Sacar</th><th>Línea</th><th>Fecha</th><th>CUIT</th><th>Razón social</th><th>Comprobante</th><th class="num">Percepción</th><th>En el mayor</th></tr></thead>
              <tbody>
                @for (l of d.descuento.lineas; track l.indice) {
                  <tr [class.dp-naranja]="marcadas().has(l.indice)">
                    <td><input type="checkbox" [checked]="marcadas().has(l.indice)" (change)="alternar(l.indice)" [attr.aria-label]="'Sacar la línea ' + l.linea" /></td>
                    <td>{{ l.linea }}</td><td>{{ l.fecha }}</td><td class="mono">{{ l.documento | cuit }}</td><td>{{ l.razon_social }}</td>
                    <td>{{ l.comprobante }}</td><td class="num">{{ l.total | number: '1.2-2' }}</td>
                    <td>{{ l.fila_mayor ? 'Fila ' + l.fila_mayor : '' }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="flex flex-wrap items-center gap-2 mt-3">
            <span>Marcadas: <b>{{ sumaMarcadas() | number: '1.2-2' }}</b> de {{ d.descuento.objetivo | number: '1.2-2' }}</span>
            @if (cambioElegidas()) { <button type="button" class="mf-btn mf-btn-chico" (click)="guardarElegidas(false)">Guardar elección</button> }
            @if (d.descuento.estado === 'manual') { <button type="button" class="mf-btn-link" (click)="guardarElegidas(true)">Volver a la búsqueda automática</button> }
          </div>
        }
      </section>

      <section class="mf-panel" aria-labelledby="t-agip">
        <div class="mf-panel-titulo"><h2 id="t-agip">Locales (1) a buscar en AGIP</h2><span class="mf-sub">{{ d.a_verificar.length }} CUIT</span></div>
        <p class="mf-sub m-0 mb-3">Buscá cada CUIT en e-ARCIBA (Retenciones/Percepciones → Detalle del período → CUIT) y cargá lo que figura en Ing. Brutos.
          CM o RS pasa a 2 con el CUIT; IB queda 1 con su Nro. de inscripción (se completa con ceros hasta 11); No inscripto pasa a 4 con once ceros.
          Queda guardado en Contribuyentes para los próximos meses. El bot no lo hace solo: para llegar a esa pantalla hay que agregar una DDJJ en e-ARCIBA.</p>
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>CUIT</th><th>Razón social</th><th>N.º que trae</th><th class="num">Líneas</th><th class="num">Importe</th><th>En AGIP figura</th></tr></thead>
            <tbody>
              @for (v of d.a_verificar; track v.documento) {
                <tr>
                  <td class="mono">{{ v.documento | cuit }}</td><td>{{ v.razon_social }}</td><td class="mono">{{ v.inscripcion }}</td>
                  <td class="num">{{ v.lineas }}</td><td class="num">{{ v.importe | number: '1.2-2' }}</td>
                  <td>
                    <div class="dp-agip">
                      <select class="mf-select" [(ngModel)]="agip[v.documento]" [attr.aria-label]="'Situación en AGIP de ' + v.razon_social">
                        <option value="">Elegí…</option><option value="IB">IB (local)</option><option value="CM">CM</option><option value="RS">RS</option><option value="NI">No inscripto</option>
                      </select>
                      @if (agip[v.documento] === 'IB') { <input class="mf-input" placeholder="Nro. inscrip. IB" [(ngModel)]="nro[v.documento]" [attr.aria-label]="'Nro. de inscripción de ' + v.razon_social" /> }
                      <button type="button" class="mf-btn mf-btn-chico" [disabled]="!agip[v.documento]" (click)="verificar(v.documento)">Guardar</button>
                    </div>
                  </td>
                </tr>
              } @empty { <tr><td colspan="6" class="mf-tenue">No quedan locales sin verificar.</td></tr> }
            </tbody>
          </table>
        </div>
      </section>

      <section class="mf-panel" aria-labelledby="t-sacado">
        <div class="mf-panel-titulo"><h2 id="t-sacado">Lo que se saca del TXT</h2><span class="mf-sub">{{ d.eliminadas.length }} líneas</span>
          <span class="dp-leyenda"><i class="a"></i> Amarillo</span><span class="dp-leyenda"><i class="n"></i> Naranja</span></div>
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>Archivo</th><th>Línea</th><th>Fecha</th><th>CUIT</th><th>Razón social</th><th>Comprobante</th><th class="num">Importe</th><th>Por qué</th></tr></thead>
            <tbody>
              @for (e of d.eliminadas; track e.archivo + e.indice) {
                <tr [class.dp-amarillo]="e.color === 'amarillo'" [class.dp-naranja]="e.color === 'naranja'">
                  <td>{{ e.archivo === 'NC' ? 'Nota de crédito' : 'Percepción/retención' }}</td><td>{{ e.linea }}</td><td>{{ e.fecha }}</td>
                  <td class="mono">{{ e.documento | cuit }}</td><td>{{ e.razon_social }}</td><td>{{ e.comprobante }}</td>
                  <td class="num">{{ e.importe | number: '1.2-2' }}</td><td>{{ e.motivo }}</td>
                </tr>
              } @empty { <tr><td colspan="8" class="mf-tenue">No se saca nada.</td></tr> }
            </tbody>
          </table>
        </div>
      </section>

      <section class="mf-panel" aria-labelledby="t-mayor">
        <div class="mf-panel-titulo"><h2 id="t-mayor">Libro Mayor con colores</h2>
          <span class="mf-sub">{{ d.conteo_mayor.amarillo }} amarillo · {{ d.conteo_mayor.naranja }} naranja · {{ d.conteo_mayor.quedan }} quedan</span></div>
        <div class="cl-filtros" role="group" aria-label="Filtrar movimientos">
          @for (f of filtros; track f.id) {
            <button type="button" class="cl-filtro" [class.activo]="ver() === f.id" [attr.aria-pressed]="ver() === f.id" (click)="ver.set(f.id); cargar(1)">{{ f.texto }}</button>
          }
        </div>
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>Fila</th><th>Fecha</th><th>Descripción</th><th class="num">Cargo</th><th class="num">Abono</th><th>Por qué</th></tr></thead>
            <tbody>
              @for (m of d.pagina.filas; track m.fila) {
                <tr [class.dp-amarillo]="m.color === 'amarillo'" [class.dp-naranja]="m.color === 'naranja'">
                  <td>{{ m.fila }}</td><td class="whitespace-nowrap">{{ m.fecha }}</td><td>{{ m.descripcion }}</td>
                  <td class="num">{{ +m.cargo ? (m.cargo | number: '1.2-2') : '' }}</td><td class="num">{{ +m.abono ? (m.abono | number: '1.2-2') : '' }}</td>
                  <td>{{ m.motivo ?? (m.tipo === 'pago' ? 'Pago del mes anterior (queda)' : 'Queda') }}</td>
                </tr>
              } @empty { <tr><td colspan="6" class="mf-tenue">Nada que mostrar con este filtro.</td></tr> }
            </tbody>
          </table>
        </div>
        <app-paginador [total]="d.pagina.total" [porPagina]="d.pagina.por_pagina" [pagina]="pagina()" (cambiar)="cargar($event)" />
      </section>

      <section class="mf-panel" aria-labelledby="t-corr">
        <div class="mf-panel-titulo"><h2 id="t-corr">Correcciones de situación (1, 2 y 4)</h2><span class="mf-sub">{{ d.correcciones.length }} cambios en el TXT final</span></div>
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>Línea</th><th>CUIT</th><th>Campo</th><th>Antes</th><th>Después</th><th>Motivo</th></tr></thead>
            <tbody>
              @for (c of d.correcciones.slice(0, 200); track $index) {
                <tr><td>{{ c.linea }}</td><td class="mono">{{ c.documento | cuit }}</td><td>{{ c.campo === 'situacion_ib' ? 'Situación IB' : 'N.º inscripción' }}</td>
                  <td class="mono">{{ c.antes }}</td><td class="mono">{{ c.despues }}</td><td>{{ c.motivo }}</td></tr>
              } @empty { <tr><td colspan="6" class="mf-tenue">Sin cambios.</td></tr> }
            </tbody>
          </table>
        </div>
        @if (d.correcciones.length > 200) { <p class="mf-ayuda m-0 mt-2">Se muestran 200; están todas en el Excel.</p> }
      </section>
    } @else { <section class="mf-panel"><p class="mf-sub m-0">Cargando…</p></section> }
  `,
})
export class Depuracion {
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);
  protected readonly periodo = inject(PeriodoActivoService);
  protected readonly estados = ESTADOS;
  protected readonly filtros: { id: Ver; texto: string }[] = [
    { id: 'mes', texto: 'Del mes' },
    { id: 'naranja', texto: 'Naranja' },
    { id: 'amarillo', texto: 'Amarillo' },
    { id: 'quedan', texto: 'Lo que queda' },
    { id: 'todos', texto: 'Todos los meses' },
  ];
  protected readonly datos = signal<VistaDepuracion | null>(null);
  protected readonly sinMayor = signal<string | null>(null);
  protected readonly pideColumnas = computed(() => /columnas/.test(this.sinMayor() ?? ''));
  protected readonly error = signal<string[]>([]);
  protected readonly ver = signal<Ver>('mes');
  protected readonly pagina = signal(1);
  protected readonly marcadas = signal<Set<number>>(new Set());
  protected readonly confirmarCarga = signal(false);
  protected readonly lanzando = signal(false);
  protected cliente = '';
  protected agip: Record<string, EnAgip> = {};
  protected nro: Record<string, string> = {};

  protected readonly sumaMarcadas = computed(() => {
    const d = this.datos();
    if (!d) return 0;
    return d.descuento.lineas.filter((l) => this.marcadas().has(l.indice)).reduce((s, l) => s + +l.total, 0);
  });
  protected readonly cambioElegidas = computed(() => {
    const d = this.datos();
    if (!d) return false;
    const antes = new Set(d.descuento.elegidas);
    const ahora = this.marcadas();
    return antes.size !== ahora.size || [...ahora].some((i) => !antes.has(i));
  });

  constructor() {
    effect(() => {
      const id = this.periodo.id();
      if (id) untracked(() => void this.cargar(1));
    });
  }

  async cargar(pagina: number) {
    const id = this.periodo.id();
    if (!id) return;
    try {
      const d = await this.api.get<VistaDepuracion>(`periodos/${id}/depuracion`, { pagina, ver: this.ver() });
      this.sinMayor.set(null);
      this.datos.set(d);
      this.pagina.set(pagina);
      this.cliente = d.cliente;
      this.marcadas.set(new Set(d.descuento.elegidas));
    } catch (e) {
      const mensajes = explicar(e);
      if (mensajes.some((m) => /Libro Mayor/.test(m))) this.sinMayor.set(mensajes[0]);
      else this.error.set(mensajes);
    }
  }

  protected alternar(indice: number) {
    const s = new Set(this.marcadas());
    if (s.has(indice)) s.delete(indice);
    else s.add(indice);
    this.marcadas.set(s);
  }

  protected async guardarElegidas(automatica: boolean) {
    const id = this.periodo.id();
    if (!id) return;
    try {
      await this.api.put(`periodos/${id}/depuracion/descuento`, { indices: automatica ? null : [...this.marcadas()] });
      await this.cargar(this.pagina());
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected async guardarCliente() {
    try {
      await this.api.put('depuracion/cliente', { cliente: this.cliente });
      await this.cargar(1);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected async elegirPago(fila: number | null) {
    const id = this.periodo.id();
    if (!id) return;
    try {
      await this.api.put(`periodos/${id}/mayor/pago`, { fila });
      await this.cargar(this.pagina());
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected async cargarEnEarciba(ensayo: boolean) {
    const id = this.periodo.id();
    if (!id) return;
    this.lanzando.set(true);
    try {
      await this.api.post(`periodos/${id}/earciba/cargar`, { ensayo });
      this.toast.info(ensayo ? 'Ensayo iniciado' : 'Carga iniciada', 'Seguí el avance en Automatizaciones.');
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.lanzando.set(false);
    }
  }

  protected async verificar(documento: string) {
    const en = this.agip[documento];
    const cuerpo =
      en === 'IB' ? { situacion: '1', inscripcion: (this.nro[documento] ?? '').trim() }
      : en === 'NI' ? { situacion: '4', inscripcion: null }
      : { situacion: '2', inscripcion: documento };
    try {
      await this.api.put(`contribuyentes/${documento}`, {
        ...cuerpo,
        fuente: 'AGIP e-ARCIBA (consulta manual)',
        motivo: `En AGIP figura ${en === 'NI' ? 'No inscripto' : en}`,
      });
      this.toast.info('Guardado', 'Se actualizó el contribuyente y el TXT final.');
      await this.cargar(this.pagina());
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
