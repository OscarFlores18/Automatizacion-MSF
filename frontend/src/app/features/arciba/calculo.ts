import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { ArcibaService } from './arciba.service';
import { ArcibaMarco } from './marco';

type Abierto = 'original' | 'amarillo' | 'naranja' | 'pago' | 'mayor' | null;

/** Paso 3: de dónde sale lo que se paga en el período, renglón por renglón. */
@Component({
  imports: [ArcibaMarco, CuitPipe, DecimalPipe],
  styles: `
    .ca-cuenta { display: flex; flex-direction: column; border: 1px solid var(--color-borde); border-radius: 10px; overflow: hidden; background: #fff; }
    .ca-renglon { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; width: 100%; padding: 14px 16px; border: 0; border-bottom: 1px solid var(--color-borde); background: none; color: inherit; text-align: left; cursor: pointer; }
    .ca-renglon:hover { background: #f6f8fb; }
    .ca-renglon:focus-visible { outline: 2px solid var(--color-vivo); outline-offset: -2px; }
    .ca-renglon .ca-nombre { flex: 1; min-width: 220px; font-weight: 700; }
    .ca-renglon .ca-nombre small { display: block; color: var(--color-tenue); font-weight: 500; font-size: 0.8rem; }
    .ca-renglon .ca-importe { font-size: 1.15rem; font-weight: 800; font-variant-numeric: tabular-nums; }
    .ca-renglon.amarillo { background: #fff8e1; }
    .ca-renglon.naranja { background: #fdeee6; }
    .ca-renglon.info { background: #f6f8fb; }
    .ca-total { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 16px; background: #eef8f1; }
    .ca-total span { flex: 1; font-weight: 800; }
    .ca-total strong { font-size: 1.7rem; font-weight: 800; font-variant-numeric: tabular-nums; }
    .ca-detalle { padding: 12px 16px; border-bottom: 1px solid var(--color-borde); background: #fbfcfe; }
    .ca-flecha { color: var(--color-tenue); font-size: 0.8rem; }
    .ca-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin-bottom: 14px; }
    .ca-kpi { display: grid; gap: 2px; padding: 12px 14px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; }
    .ca-kpi span { color: var(--color-tenue); font-size: 0.78rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; }
    .ca-kpi b { font-size: 1.35rem; font-variant-numeric: tabular-nums; }
    .ca-kpi small { color: var(--color-tenue); font-size: 0.8rem; }
    .ca-kpi.naranja { background: #fdeee6; border-color: #f3c3a8; }
    .ca-kpi.ok { background: #eef8f1; border-color: #b9e2c7; }
    .ca-kpi.aviso { background: #fff8eb; border-color: #f2d49b; }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/calculo">
      @if (s.datos(); as d) {
        <section class="mf-panel" aria-labelledby="t-calc">
          <div class="mf-panel-titulo"><h2 id="t-calc">Cálculo de ARCIBA · {{ s.periodo.nombre() }}</h2></div>
          <div class="ca-kpis">
            <div class="ca-kpi naranja"><span>Notas de crédito en naranja</span><b>{{ d.notas_no_encontradas.cantidad | number }}</b><small>No encontradas en el mayor</small></div>
            <div class="ca-kpi naranja"><span>Costo total de esas notas</span><b>$ {{ d.notas_no_encontradas.total | number: '1.2-2' }}</b><small>Lo que hay que descontar</small></div>
            <div class="ca-kpi naranja"><span>Descontado de {{ d.cliente }}</span><b>$ {{ d.descuento.suma_elegidas | number: '1.2-2' }}</b><small>{{ naranjas().length }} {{ naranjas().length === 1 ? 'línea' : 'líneas' }} del TXT</small></div>
            <div class="ca-kpi" [class.ok]="+d.descuento.diferencia === 0" [class.aviso]="+d.descuento.diferencia !== 0"><span>{{ +d.descuento.diferencia === 0 ? 'Descuento completo' : 'Falta descontar' }}</span><b>$ {{ d.descuento.diferencia | number: '1.2-2' }}</b>
              <small>{{ +d.descuento.diferencia === 0 ? 'Coincide con las notas en naranja' : 'Se eligen en Conciliación → Naranja' }}</small></div>
          </div>
          <p class="mf-sub m-0 mb-3">Tocá cada renglón para ver de dónde sale el importe.</p>
          <div class="ca-cuenta">
            <button type="button" class="ca-renglon" (click)="alternar('original')" [attr.aria-expanded]="abierto() === 'original'">
              <span class="ca-nombre">Total original del período<small>Percepciones y retenciones del TXT de SAP ({{ d.conteo.registros_txt | number }} líneas){{ +d.totales.txt_nc ? ' menos sus notas de crédito' : '' }}</small></span>
              <span class="ca-importe">$ {{ d.totales.txt_a_pagar | number: '1.2-2' }}</span><span class="ca-flecha">{{ abierto() === 'original' ? '▲' : '▼' }}</span>
            </button>
            @if (abierto() === 'original') {
              <div class="ca-detalle">
                <p class="m-0">Suma de la columna «Retención/percepción» de todas las líneas del TXT de SAP: <b>{{ d.totales.txt_rp | number: '1.2-2' }}</b>.
                  @if (+d.totales.txt_nc) { Notas de crédito del TXT: <b>− {{ d.totales.txt_nc | number: '1.2-2' }}</b>. }</p>
                <p class="mf-sub m-0 mt-1">El detalle línea por línea está en Conciliación → TXT de SAP.</p>
              </div>
            }

            <button type="button" class="ca-renglon amarillo" (click)="alternar('amarillo')" [attr.aria-expanded]="abierto() === 'amarillo'">
              <span class="ca-nombre">NC neutralizadas (amarillo)<small>{{ amarillas().length }} líneas del TXT que se anulan con una nota de crédito del mayor</small></span>
              <span class="ca-importe">− $ {{ +d.totales.sacado_amarillo_rp - +d.totales.sacado_amarillo_nc | number: '1.2-2' }}</span><span class="ca-flecha">{{ abierto() === 'amarillo' ? '▲' : '▼' }}</span>
            </button>
            @if (abierto() === 'amarillo') { <div class="ca-detalle">
              <div class="mf-scroll"><table class="mf-tabla">
                <thead><tr><th>Línea del TXT</th><th>Fecha</th><th>CUIT</th><th>Razón social</th><th>Comprobante</th><th class="num">Importe</th><th>Por qué</th></tr></thead>
                <tbody>@for (e of amarillas(); track e.archivo + e.indice) {
                  <tr><td>{{ e.linea }}</td><td>{{ e.fecha }}</td><td class="mono">{{ e.documento | cuit }}</td><td>{{ e.razon_social }}</td><td>{{ e.comprobante }}</td><td class="num">{{ e.importe | number: '1.2-2' }}</td><td>{{ e.motivo }}</td></tr>
                } @empty { <tr><td colspan="7" class="mf-tenue">No hay neutralizaciones.</td></tr> }</tbody>
              </table></div>
            </div> }

            <button type="button" class="ca-renglon naranja" (click)="alternar('naranja')" [attr.aria-expanded]="abierto() === 'naranja'">
              <span class="ca-nombre">NC no encontradas / {{ d.cliente }} (naranja)<small>{{ d.notas_no_encontradas.cantidad }} notas de crédito por {{ d.notas_no_encontradas.total | number: '1.2-2' }}, descontadas de {{ naranjas().length }} líneas del cliente</small></span>
              <span class="ca-importe">− $ {{ d.totales.sacado_naranja | number: '1.2-2' }}</span><span class="ca-flecha">{{ abierto() === 'naranja' ? '▲' : '▼' }}</span>
            </button>
            @if (abierto() === 'naranja') { <div class="ca-detalle">
              @if (+d.descuento.diferencia !== 0 && d.descuento.estado !== 'nada_que_descontar') {
                <p class="m-0 mb-2"><span class="mf-badge mf-badge-aviso">Falta descontar {{ d.descuento.diferencia | number: '1.2-2' }}</span> Las líneas se eligen en Conciliación → Naranja.</p>
              }
              <div class="mf-scroll"><table class="mf-tabla">
                <thead><tr><th>Línea del TXT</th><th>Fecha</th><th>CUIT</th><th>Comprobante</th><th class="num">Importe</th><th>Por qué</th></tr></thead>
                <tbody>@for (e of naranjas(); track e.archivo + e.indice) {
                  <tr><td>{{ e.linea }}</td><td>{{ e.fecha }}</td><td class="mono">{{ e.documento | cuit }}</td><td>{{ e.comprobante }}</td><td class="num">{{ e.importe | number: '1.2-2' }}</td><td>{{ e.motivo }}</td></tr>
                } @empty { <tr><td colspan="6" class="mf-tenue">Todavía no se descontó ninguna línea.</td></tr> }</tbody>
              </table></div>
            </div> }

            <div class="ca-total"><span>Total calculado del período (TXT final)</span><strong>$ {{ d.totales.final_a_pagar | number: '1.2-2' }}</strong></div>

            <button type="button" class="ca-renglon info" (click)="alternar('pago')" [attr.aria-expanded]="abierto() === 'pago'">
              <span class="ca-nombre">Pago del mes anterior (control, no se resta)<small>{{ d.pago.elegido ? 'Fila ' + d.pago.elegido + ' del Libro Mayor' : d.pago.elegido === 0 ? 'No está en este mayor' : 'Falta confirmarlo en Conciliación' }}</small></span>
              <span class="ca-importe">{{ d.pago.importe ? '$ ' + (d.pago.importe | number: '1.2-2') : '—' }}</span><span class="ca-flecha">{{ abierto() === 'pago' ? '▲' : '▼' }}</span>
            </button>
            @if (abierto() === 'pago') { <div class="ca-detalle">
              <p class="m-0">Es lo que se pagó por la DDJJ del mes anterior: cancela esa deuda, no la de este mes. Por eso se muestra para controlar y no se resta del total.</p>
              <p class="m-0 mt-1">Saldo con que arrancó la cuenta en el mayor: <b>{{ d.control_mayor.saldo_anterior ? (d.control_mayor.saldo_anterior | number: '1.2-2') : '—' }}</b>.</p>
            </div> }

            <button type="button" class="ca-renglon info" (click)="alternar('mayor')" [attr.aria-expanded]="abierto() === 'mayor'">
              <span class="ca-nombre">Según el Libro Mayor (control)<small>Abonos del mes menos cargos, sin el pago</small></span>
              <span class="ca-importe">$ {{ d.control_mayor.segun_mayor | number: '1.2-2' }}</span><span class="ca-flecha">{{ abierto() === 'mayor' ? '▲' : '▼' }}</span>
            </button>
            @if (abierto() === 'mayor') { <div class="ca-detalle">
              <p class="m-0">Abonos del mes: <b>{{ d.control_mayor.abonos_mayor | number: '1.2-2' }}</b> · cargos (notas de crédito, sin el pago): <b>− {{ d.control_mayor.cargos_mayor | number: '1.2-2' }}</b>.</p>
              <p class="m-0 mt-1">Diferencia con el TXT original: <b>{{ d.control_mayor.diferencia | number: '1.2-2' }}</b>. Son las líneas del TXT que no están en el mayor y las notas que no se anulan.</p>
            </div> }
          </div>
        </section>
      }
    </app-arciba-marco>
  `,
})
export class CalculoArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly abierto = signal<Abierto>(null);
  protected readonly amarillas = computed(() => (this.s.datos()?.eliminadas ?? []).filter((e) => e.color === 'amarillo'));
  protected readonly naranjas = computed(() => (this.s.datos()?.eliminadas ?? []).filter((e) => e.color === 'naranja'));

  protected alternar(a: Abierto) {
    this.abierto.set(this.abierto() === a ? null : a);
  }
}
