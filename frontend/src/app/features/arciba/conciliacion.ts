import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, explicar } from '../../core/services/api';
import { Paginador } from '../../shared/components/paginador';
import { MovimientoDepurado, Pagina, VistaDepuracion } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { ArcibaService, VerMayor } from './arciba.service';
import { ArcibaMarco } from './marco';

type Pestana = 'mes' | 'amarillo' | 'naranja' | 'txt';
interface FilaTxt { linea: number; registro: Record<string, string>; en_mayor: boolean | null }

const ESTADOS: Record<VistaDepuracion['descuento']['estado'], string> = {
  exacta: 'Encontré líneas que suman exactamente el total.',
  manual: 'Elegidas a mano.',
  sin_combinacion: 'Ninguna combinación de líneas suma exactamente el total: elegilas a mano.',
  sin_lineas: 'No hay líneas de ese cliente en el TXT.',
  nada_que_descontar: 'No hay notas de crédito sin encontrar: no se descuenta nada.',
};

/** Paso 2: qué encontró la automatización entre el Libro Mayor y el TXT, con el porqué de cada fila. */
@Component({
  imports: [ArcibaMarco, CuitPipe, DecimalPipe, FormsModule, Paginador],
  styles: `
    .cc-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
    .cc-kpi { padding: 14px 16px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; }
    .cc-kpi span { display: block; color: var(--color-tenue); font-size: 0.74rem; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; }
    .cc-kpi strong { display: block; margin-top: 2px; font-size: 1.9rem; font-weight: 800; font-variant-numeric: tabular-nums; }
    .cc-kpi small { color: var(--color-tenue); font-size: 0.78rem; }
    .cc-kpi.amarillo { border-color: #e6cf7a; background: #fff8e1; }
    .cc-kpi.naranja { border-color: #f4b183; background: #fdeee6; }
    .cc-tabs { display: flex; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--color-borde); margin-bottom: 12px; }
    .cc-tab { padding: 8px 14px; border: 0; border-bottom: 3px solid transparent; background: none; color: var(--color-tenue); font-weight: 700; cursor: pointer; }
    .cc-tab.activo { border-bottom-color: var(--color-acento); color: var(--color-texto); }
    .cc-tab:focus-visible { outline: 2px solid var(--color-vivo); outline-offset: -2px; }
    .cc-descuento { border: 1px solid #f4b183; border-left: 6px solid #e07b39; background: #fffaf6; }
    .cc-desc-cab { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
    .cc-desc-suma { min-width: 170px; padding: 8px 14px; border-radius: 10px; background: #e9f8ef; color: #1e7a45; text-align: right; }
    .cc-desc-suma.mal { background: #fdeee6; color: #a4501b; }
    .cc-desc-suma span { display: block; font-size: 0.72rem; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; }
    .cc-desc-suma b { display: block; font-size: 1.35rem; font-variant-numeric: tabular-nums; }
    .cc-desc-suma small { font-weight: 700; }
    .cc-desc-tabla { max-height: 300px; overflow-y: auto; background: #fff; border-radius: 8px; }
    tr.amarillo td { background: #fff2cc; }
    tr.naranja td { background: #f8cbad; }
    tr.clic { cursor: pointer; }
    tr.clic:hover td { filter: brightness(0.97); }
    tr.elegida td { box-shadow: inset 0 2px 0 var(--color-acento), inset 0 -2px 0 var(--color-acento); }
    .cc-leyenda { display: grid; gap: 8px; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
    .cc-leyenda div { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 8px; font-size: 0.86rem; }
    .cc-leyenda i { flex: none; width: 16px; height: 16px; margin-top: 2px; border-radius: 4px; }
    .cc-traza { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 0; font-size: 0.9rem; }
    .cc-traza dt { color: var(--color-tenue); font-weight: 700; }
    .cc-traza dd { margin: 0; }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/conciliacion">
      @if (s.datos(); as d) {
        @if (d.pago.elegido === null) {
          <section class="mf-panel" aria-labelledby="t-pago">
            <div class="mf-panel-titulo"><h2 id="t-pago">Primero: ¿cuál es el pago del mes anterior?</h2></div>
            <p class="mf-sub m-0 mb-3">El pago está en el Libro Mayor pero no es una nota de crédito: se deja afuera de la conciliación. Son sugerencias, confirmá cuál es.</p>
            <div class="flex flex-col gap-2">
              @for (c of d.pago.candidatos; track c.fila) {
                <div class="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--color-borde)] px-3 py-2">
                  <strong>Fila {{ c.fila }}</strong>
                  <span>{{ c.fecha }} · {{ c.descripcion || '(sin descripción)' }} · <b>{{ c.importe | number: '1.2-2' }}</b></span>
                  <span class="mf-sub flex-1">{{ c.motivos.join(' · ') }}</span>
                  <button type="button" class="mf-btn mf-btn-chico" (click)="s.elegirPago(c.fila)">Es este</button>
                </div>
              } @empty { <p class="mf-sub m-0">No encontré un cargo del mes que parezca el pago.</p> }
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico self-start" (click)="s.elegirPago(0)">El pago no está en este mayor</button>
            </div>
          </section>
        }

        @if (d.descuento.estado !== 'nada_que_descontar' || d.descuento.lineas.length) {
          <section class="mf-panel cc-descuento" aria-labelledby="t-desc">
            <div class="cc-desc-cab">
              <div class="min-w-0 flex-1 basis-96">
                <h2 id="t-desc" class="m-0 text-lg font-extrabold">Se le descuenta a {{ d.cliente }}: {{ d.descuento.objetivo | number: '1.2-2' }}</h2>
                <p class="mf-sub m-0 mt-1">
                  Las {{ d.notas_no_encontradas.cantidad }} notas de crédito que no se anulan con nada se compensan sacando del TXT líneas de este cliente por ese total.
                  {{ estados[d.descuento.estado] }}
                </p>
              </div>
              <div class="cc-desc-suma" [class.mal]="faltante() !== 0">
                <span>Marcadas</span>
                <b>{{ sumaMarcadas() | number: '1.2-2' }}</b>
                <small>@if (faltante() === 0) { ✓ cubre el total } @else { {{ faltante() > 0 ? 'faltan' : 'sobran' }} {{ abs(faltante()) | number: '1.2-2' }} }</small>
              </div>
            </div>
            @if (d.descuento.lineas.length) {
              <div class="mf-scroll cc-desc-tabla">
                <table class="mf-tabla">
                  <thead><tr><th>Sacar</th><th>Línea del TXT</th><th>Fecha</th><th>CUIT</th><th>Comprobante</th><th class="num">Percepción</th><th>En el mayor</th></tr></thead>
                  <tbody>
                    @for (l of d.descuento.lineas; track l.indice) {
                      <tr [class.naranja]="marcadas().has(l.indice)">
                        <td><input type="checkbox" [checked]="marcadas().has(l.indice)" (change)="alternar(l.indice)" [attr.aria-label]="'Sacar la línea ' + l.linea" /></td>
                        <td>{{ l.linea }}</td><td>{{ l.fecha }}</td><td class="mono">{{ l.documento | cuit }}</td><td>{{ l.comprobante }}</td>
                        <td class="num">{{ l.total | number: '1.2-2' }}</td><td>{{ l.fila_mayor ? 'Fila ' + l.fila_mayor : '' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
            <div class="flex flex-wrap items-end gap-2 mt-3">
              @if (cambioElegidas()) { <button type="button" class="mf-btn mf-btn-chico" (click)="s.elegirDescuento([...marcadas()])">Guardar elección</button> }
              @if (d.descuento.estado === 'manual') { <button type="button" class="mf-btn-link" (click)="s.elegirDescuento(null)">Volver a la búsqueda automática</button> }
              <span class="flex-1"></span>
              <label class="mf-campo"><span>Otro cliente (parte del nombre o CUIT)</span><input class="mf-input" [(ngModel)]="cliente" /></label>
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="s.cambiarCliente(cliente)">Cambiar cliente</button>
            </div>
          </section>
        }

        <div class="cc-kpis">
          <div class="cc-kpi"><span>Registros del TXT</span><strong>{{ d.conteo.registros_txt | number }}</strong><small>{{ d.conteo.movimientos_mayor | number }} movimientos del mes en el mayor</small></div>
          <div class="cc-kpi"><span>Notas de crédito</span><strong>{{ d.conteo.nc_detectadas | number }}</strong><small>Detectadas en el mayor</small></div>
          <div class="cc-kpi amarillo"><span>Neutralizaciones</span><strong>{{ d.conteo.neutralizaciones | number }}</strong><small>Marcadas en amarillo</small></div>
          <div class="cc-kpi naranja"><span>No encontradas</span><strong>{{ d.conteo.no_encontradas | number }}</strong><small>Marcadas en naranja · {{ d.notas_no_encontradas.total | number: '1.2-2' }}</small></div>
        </div>

        <div class="cc-leyenda">
          <div style="background:#fff8e1"><i style="background:#fff2cc;border:1px solid #e6cf7a"></i>
            <span><b>Amarillo:</b> la nota de crédito y el movimiento con el que se anula (63.000 y −63.000). Se sacan del TXT y del mayor.</span></div>
          <div style="background:#fdeee6"><i style="background:#f8cbad;border:1px solid #e59a6b"></i>
            <span><b>Naranja:</b> las notas de crédito no encontradas y las líneas de {{ d.cliente }} que las descuentan. Se sacan del TXT y del mayor.</span></div>
        </div>

        <section class="mf-panel" aria-label="Detalle de la ejecución">
          <div class="cc-tabs" role="tablist">
            @for (t of pestanas; track t.id) {
              <button type="button" role="tab" class="cc-tab" [class.activo]="pestana() === t.id" [attr.aria-selected]="pestana() === t.id" (click)="abrir(t.id)">{{ t.texto }}</button>
            }
          </div>

          @if (pestana() === 'naranja') {
            <h3 class="m-0 mb-2 text-base font-bold">Movimientos del mayor en naranja</h3>
          }

          @if (pestana() === 'txt') {
            <div class="flex flex-wrap items-end gap-2 mb-2">
              <label class="mf-campo"><span>Buscar en el TXT</span><input class="mf-input" [(ngModel)]="buscar" (keyup.enter)="cargarTxt(1)" placeholder="CUIT, razón social, comprobante…" /></label>
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="cargarTxt(1)">Buscar</button>
            </div>
            @if (txt(); as t) {
              <div class="mf-scroll">
                <table class="mf-tabla">
                  <thead><tr><th>Línea</th><th>Fecha</th><th>CUIT</th><th>Razón social</th><th>Comprobante</th><th>Situación IB</th><th>N.º inscripción</th><th class="num">Monto</th><th class="num">Percepción</th><th>En el mayor</th></tr></thead>
                  <tbody>
                    @for (f of t.filas; track f.linea) {
                      <tr class="clic" [class.elegida]="txtElegida()?.linea === f.linea" (click)="txtElegida.set(f); elegida.set(null)">
                        <td>{{ f.linea }}</td><td class="whitespace-nowrap">{{ f.registro['fecha'] }}</td><td class="mono">{{ f.registro['documento'] | cuit }}</td>
                        <td>{{ f.registro['razon_social'] }}</td><td>{{ f.registro['letra'] }} {{ +f.registro['nro_comprobante'] }}</td>
                        <td>{{ f.registro['situacion_ib'] }}</td><td class="mono">{{ f.registro['inscripcion_ib'] }}</td>
                        <td class="num">{{ importe(f.registro['monto_comprobante']) | number: '1.2-2' }}</td><td class="num">{{ importe(f.registro['total']) | number: '1.2-2' }}</td>
                        <td>{{ f.en_mayor === null ? '' : f.en_mayor ? 'Sí' : 'No' }}</td>
                      </tr>
                    } @empty { <tr><td colspan="10" class="mf-tenue">Nada que mostrar.</td></tr> }
                  </tbody>
                </table>
              </div>
              <app-paginador [total]="t.total" [porPagina]="t.por_pagina" [pagina]="paginaTxt()" (cambiar)="cargarTxt($event)" />
            }
          } @else {
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead><tr><th>Fila</th><th>Fecha</th><th>Comprobante</th><th>Descripción</th><th class="num">Cargo</th><th class="num">Abono</th><th>En el TXT</th><th>Por qué</th></tr></thead>
                <tbody>
                  @for (m of d.pagina.filas; track m.fila) {
                    <tr class="clic" [class.amarillo]="m.color === 'amarillo'" [class.naranja]="m.color === 'naranja'" [class.elegida]="elegida()?.fila === m.fila"
                        (click)="elegida.set(m); txtElegida.set(null)">
                      <td>{{ m.fila }}</td><td class="whitespace-nowrap">{{ m.fecha }}</td><td class="whitespace-nowrap">{{ m.comprobante }}</td><td>{{ m.descripcion }}</td>
                      <td class="num">{{ +m.cargo ? (m.cargo | number: '1.2-2') : '' }}</td><td class="num">{{ +m.abono ? (m.abono | number: '1.2-2') : '' }}</td>
                      <td>{{ m.txt ? 'Línea ' + m.txt.linea : '' }}</td>
                      <td>{{ m.motivo ?? (m.tipo === 'pago' ? 'Pago del mes anterior (queda)' : 'Queda') }}</td>
                    </tr>
                  } @empty { <tr><td colspan="8" class="mf-tenue">Nada que mostrar.</td></tr> }
                </tbody>
              </table>
            </div>
            <app-paginador [total]="d.pagina.total" [porPagina]="d.pagina.por_pagina" [pagina]="s.pagina()" (cambiar)="s.cargar($event)" />
          }
        </section>

        @if (elegida(); as m) {
          <section class="mf-panel" aria-labelledby="t-traza">
            <div class="mf-panel-titulo"><h2 id="t-traza">Trazabilidad · fila {{ m.fila }} del Libro Mayor</h2>
              <button type="button" class="mf-btn-link" (click)="elegida.set(null)">Cerrar</button></div>
            <dl class="cc-traza">
              <dt>Archivo</dt><dd>Libro Mayor ARCIBA, fila {{ m.fila }} del Excel</dd>
              <dt>Movimiento</dt><dd>{{ m.fecha }} · {{ m.comprobante }} · {{ m.descripcion }}</dd>
              <dt>Importe</dt><dd>{{ +m.cargo ? 'Cargo ' + (m.cargo | number: '1.2-2') : 'Abono ' + (m.abono | number: '1.2-2') }} (columna Cargo/Abono del mayor)</dd>
              <dt>Marca</dt><dd>{{ m.color ? (m.color === 'amarillo' ? 'Amarillo' : 'Naranja') : 'Sin color: queda' }}{{ m.motivo ? ' · ' + m.motivo : '' }}</dd>
              <dt>Se vincula con</dt><dd>{{ m.neutraliza_con ? 'La fila ' + m.neutraliza_con + ' del mayor (mismo importe con signo contrario)' : '—' }}</dd>
              <dt>En el TXT</dt><dd>{{ m.txt ? 'Línea ' + m.txt.linea + ' · CUIT ' + (m.txt.documento | cuit) + ' · comprobante ' + m.txt.comprobante + (m.txt.por_numero ? ' (coincide el número)' : ' (coincide el importe)') : 'No está en el TXT' }}</dd>
              <dt>Se saca</dt><dd>{{ m.se_saca ? 'Sí: del TXT y del mayor' : 'No' }}</dd>
            </dl>
          </section>
        }
        @if (txtElegida(); as f) {
          <section class="mf-panel" aria-labelledby="t-traza-txt">
            <div class="mf-panel-titulo"><h2 id="t-traza-txt">Trazabilidad · línea {{ f.linea }} del TXT de SAP</h2>
              <button type="button" class="mf-btn-link" (click)="txtElegida.set(null)">Cerrar</button></div>
            <dl class="cc-traza">
              <dt>Archivo</dt><dd>TXT de SAP, línea {{ f.linea }}</dd>
              <dt>Contribuyente</dt><dd>{{ f.registro['razon_social'] }} · CUIT {{ f.registro['documento'] | cuit }}</dd>
              <dt>Comprobante</dt><dd>{{ f.registro['tipo_comprobante'] }} {{ f.registro['letra'] }} {{ +f.registro['nro_comprobante'] }} del {{ f.registro['fecha_comprobante'] }}</dd>
              <dt>Importes</dt><dd>Monto {{ importe(f.registro['monto_comprobante']) | number: '1.2-2' }} · sujeto {{ importe(f.registro['monto_sujeto']) | number: '1.2-2' }} ·
                alícuota {{ importe(f.registro['alicuota']) | number: '1.2-2' }} % · percepción {{ importe(f.registro['total']) | number: '1.2-2' }}</dd>
              <dt>En el mayor</dt><dd>{{ f.en_mayor === null ? '—' : f.en_mayor ? 'Sí: está en la pestaña Conciliación' : 'No aparece en el Libro Mayor' }}</dd>
              <dt>Categoría y código</dt><dd>Se ven, con lo que cambió, en Clasificación.</dd>
            </dl>
          </section>
        }
      }
    </app-arciba-marco>
  `,
})
export class ConciliacionArciba {
  private readonly api = inject(Api);
  protected readonly s = inject(ArcibaService);
  protected readonly estados = ESTADOS;
  protected readonly pestanas: { id: Pestana; texto: string }[] = [
    { id: 'mes', texto: 'Conciliación' },
    { id: 'amarillo', texto: 'Amarillo' },
    { id: 'naranja', texto: 'Naranja' },
    { id: 'txt', texto: 'TXT de SAP' },
  ];
  protected readonly pestana = signal<Pestana>('mes');
  protected readonly elegida = signal<MovimientoDepurado | null>(null);
  protected readonly txtElegida = signal<FilaTxt | null>(null);
  protected readonly txt = signal<Pagina<FilaTxt> | null>(null);
  protected readonly paginaTxt = signal(1);
  protected readonly marcadas = signal<Set<number>>(new Set());
  protected cliente = '';
  protected buscar = '';

  protected readonly sumaMarcadas = computed(() =>
    (this.s.datos()?.descuento.lineas ?? []).filter((l) => this.marcadas().has(l.indice)).reduce((t, l) => t + +l.total, 0));
  /** Cuánto falta (positivo) o sobra (negativo) para llegar al total a descontar. */
  protected readonly faltante = computed(() => {
    const objetivo = +(this.s.datos()?.descuento.objetivo ?? 0);
    return Math.round((objetivo - this.sumaMarcadas()) * 100) / 100;
  });
  protected readonly abs = Math.abs;
  protected readonly cambioElegidas = computed(() => {
    const antes = new Set(this.s.datos()?.descuento.elegidas ?? []);
    const ahora = this.marcadas();
    return antes.size !== ahora.size || [...ahora].some((i) => !antes.has(i));
  });

  constructor() {
    effect(() => {
      const d = this.s.datos();
      untracked(() => {
        this.marcadas.set(new Set(d?.descuento.elegidas ?? []));
        this.cliente = d?.cliente ?? '';
      });
    });
    effect(() => {
      this.s.periodo.id();
      untracked(() => this.txt.set(null));
    });
  }

  protected abrir(p: Pestana) {
    this.pestana.set(p);
    this.elegida.set(null);
    this.txtElegida.set(null);
    if (p === 'txt') void this.cargarTxt(1);
    else this.s.verMayor(p as VerMayor);
  }

  protected alternar(indice: number) {
    const m = new Set(this.marcadas());
    if (m.has(indice)) m.delete(indice);
    else m.add(indice);
    this.marcadas.set(m);
  }

  protected importe(texto: string | undefined): number {
    return Number((texto ?? '0').replace(/\./g, '').replace(',', '.'));
  }

  async cargarTxt(pagina: number) {
    const id = this.s.periodo.id();
    if (!id) return;
    try {
      this.txt.set(await this.api.get<Pagina<FilaTxt>>(`periodos/${id}/txt`, { pagina, buscar: this.buscar }));
      this.paginaTxt.set(pagina);
    } catch (e) {
      this.s.error.set(explicar(e));
    }
  }
}
