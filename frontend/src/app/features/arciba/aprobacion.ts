import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Alerta } from '../../shared/components/alerta';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { ArcibaService } from './arciba.service';
import { ArcibaMarco } from './marco';

type Estado = 'ok' | 'pendiente' | 'aviso';

/** Paso 6: una persona revisa y aprueba el TXT final. Si después cambia algo, la aprobación deja de valer. */
@Component({
  imports: [Alerta, ArcibaMarco, ConfirmModal, CuitPipe, DatePipe, DecimalPipe, RouterLink],
  styles: `
    .ap-estado { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 14px 16px; border-radius: 10px; font-weight: 800; }
    .ap-estado.ok { background: #eef8f1; color: #1f6b3a; }
    .ap-estado.pendiente { background: #f2f5f9; color: var(--color-texto); }
    .ap-estado.aviso { background: #fff3e0; color: #8a4b00; }
    ol.ap-pasos { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
    ol.ap-pasos li { display: flex; gap: 12px; align-items: flex-start; padding: 12px 4px; border-bottom: 1px solid var(--color-borde); }
    .ap-num { display: grid; place-items: center; flex: none; width: 28px; height: 28px; border-radius: 50%; background: #e3e8ef; font-weight: 800; }
    .ap-num.ok { background: #2f9e5a; color: #fff; }
    .ap-num.aviso { background: #e0892b; color: #fff; }
    .ap-caso { display: grid; gap: 8px; padding: 14px 16px; border: 1px solid #f2d49b; border-left: 5px solid #e0892b; border-radius: 10px; background: #fffaf2; }
    .ap-caso + .ap-caso { margin-top: 10px; }
    .ap-caso.ok { border-color: #b9e2c7; border-left-color: #2f9e5a; background: #f4fbf6; }
    .ap-caso h3 { margin: 0; color: var(--color-texto); font-size: 1rem; font-weight: 800; letter-spacing: 0; text-transform: none; }
    .ap-caso p { margin: 0; }
    .ap-opciones { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .ap-pasos b { display: block; }
    .ap-pasos small { color: var(--color-tenue); }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/aprobacion">
      @if (s.datos(); as d) {
        <div class="ap-estado" [class]="estadoGeneral().clase">Estado de presentación: {{ estadoGeneral().texto }}</div>

        <section class="mf-panel" aria-labelledby="t-ap">
          <div class="mf-panel-titulo"><h2 id="t-ap">Cómo viene {{ s.periodo.nombre() }}</h2></div>
          <ol class="ap-pasos">
            @for (p of pasos(); track p.titulo; let i = $index) {
              <li>
                <span class="ap-num" [class.ok]="p.estado === 'ok'" [class.aviso]="p.estado === 'aviso'">{{ p.estado === 'ok' ? '✓' : i + 1 }}</span>
                <span class="flex-1"><b>{{ p.titulo }}</b><small>{{ p.detalle }}</small></span>
                @if (p.ir) { <a class="mf-btn-link" [routerLink]="p.ir">Ir</a> }
              </li>
            }
          </ol>
        </section>

        @if (d.lineas_con_error.length || hayDiferencia()) {
          <section class="mf-panel" aria-labelledby="t-res">
            <div class="mf-panel-titulo"><h2 id="t-res">{{ d.impedimentos.length ? 'Qué falta decidir para aprobar' : 'Lo que decidiste' }}</h2></div>
            <p class="mf-sub m-0 mb-3">Elegí una opción en cada una. Todo se puede deshacer, y el TXT de SAP no se toca.</p>

            @if (hayDiferencia()) {
              <div class="ap-caso" [class.ok]="d.descuento.diferencia_aceptada">
                <h3>{{ d.descuento.diferencia_aceptada ? '✓ ' : '' }}Notas de crédito para descontar de {{ d.cliente }}: {{ d.descuento.objetivo | number: '1.2-2' }}</h3>
                @if (d.descuento.diferencia_aceptada) {
                  @if (d.descuento.elegidas.length) {
                    <p>Se descuentan <b>{{ d.descuento.suma_elegidas | number: '1.2-2' }}</b> (líneas {{ lineasElegidas() }} del TXT de SAP). Quedan <b>{{ d.descuento.diferencia | number: '1.2-2' }}</b> sin descontar, que se pagan.</p>
                  } @else {
                    <p>No se descuenta nada: los <b>{{ d.descuento.diferencia | number: '1.2-2' }}</b> se pagan.</p>
                  }
                  <div class="ap-opciones"><button type="button" class="mf-btn-link" [disabled]="trabajando()" (click)="descuento('deshacer')">Deshacer</button></div>
                } @else {
                  <p>Ninguna combinación de líneas de {{ d.cliente }} suma justo ese importe.
                    @if (+d.descuento.suma_elegidas) { Lo elegido a mano suma {{ d.descuento.suma_elegidas | number: '1.2-2' }}. }</p>
                  @if (d.descuento.propuesta; as p) {
                    <p>La más cercana sin pasarse: líneas <b>{{ p.lineas.join(', ') }}</b>, que suman <b>{{ p.suma | number: '1.2-2' }}</b>. Quedarían {{ p.diferencia | number: '1.2-2' }} sin descontar, que se pagan.</p>
                  }
                  <div class="ap-opciones">
                    @if (d.descuento.propuesta; as p) { <button type="button" class="mf-btn" [disabled]="trabajando()" (click)="descuento('propuesta')">Descontar esas {{ p.lineas.length }} líneas</button> }
                    @if (d.descuento.elegidas.length && +d.descuento.diferencia > 0) { <button type="button" class="mf-btn mf-btn-suave" [disabled]="trabajando()" (click)="descuento('actual')">Seguir con lo elegido a mano</button> }
                    <button type="button" class="mf-btn mf-btn-suave" [disabled]="trabajando()" (click)="descuento('nada')">No descontar nada</button>
                    <a class="mf-btn-link" routerLink="/arciba/conciliacion">Elegir las líneas a mano</a>
                  </div>
                }
              </div>
            }

            @for (l of d.lineas_con_error; track l.clave) {
              <div class="ap-caso" [class.ok]="l.decision">
                <h3>{{ l.decision ? '✓ ' : '' }}Línea {{ l.linea }} del TXT de SAP · {{ l.razon_social }}</h3>
                <p class="mf-sub">{{ l.operacion }} · CUIT {{ l.documento | cuit }} · comprobante {{ l.comprobante }} · importe {{ l.total | number: '1.2-2' }}</p>
                @if (l.decision === 'mover') {
                  <p>El IVA ({{ l.iva | number: '1.2-2' }}) pasó a «Otros conceptos». El importe de la {{ l.operacion.toLowerCase() }} no cambia.</p>
                } @else if (l.decision === 'dejar') {
                  <p>Queda como vino de SAP. AGIP puede rechazarla: {{ l.mensaje }}</p>
                } @else {
                  <p>{{ l.mensaje }}</p>
                  @if (l.se_puede_mover) { <p>Trae {{ l.iva | number: '1.2-2' }} de IVA. Si pasa a «Otros conceptos», el importe de la {{ l.operacion.toLowerCase() }} no cambia.</p> }
                }
                <div class="ap-opciones">
                  @if (l.decision) { <button type="button" class="mf-btn-link" [disabled]="trabajando()" (click)="linea(l.clave, null)">Deshacer</button> }
                  @else {
                    @if (l.se_puede_mover) { <button type="button" class="mf-btn" [disabled]="trabajando()" (click)="linea(l.clave, 'mover')">Pasar el IVA a Otros conceptos</button> }
                    <button type="button" class="mf-btn mf-btn-suave" [disabled]="trabajando()" (click)="linea(l.clave, 'dejar')">Dejarla como está</button>
                  }
                </div>
              </div>
            }
          </section>
        }
        @if (otros().length) { <app-alerta nivel="aviso" titulo="Para poder aprobar también falta:" [mensajes]="otros()" /> }

        <section class="mf-panel" aria-labelledby="t-aprobar">
          <div class="mf-panel-titulo"><h2 id="t-aprobar">Aprobación del usuario</h2></div>
          @if (d.aprobacion.vigente) {
            <p class="m-0">Aprobado por <b>{{ d.aprobacion.usuario }}</b> el {{ d.aprobacion.fecha | date: 'dd/MM/yyyy HH:mm' }}:
              {{ d.aprobacion.lineas | number }} líneas, a pagar {{ d.aprobacion.total | number: '1.2-2' }}. Huella {{ d.aprobacion.huella }}.</p>
            <div class="flex flex-wrap gap-2 mt-3">
              <a class="mf-btn" routerLink="/arciba/bot">Seguir al paso 7 →</a>
              <button type="button" class="mf-btn mf-btn-suave" (click)="s.retirarAprobacion()">Retirar la aprobación</button>
            </div>
          } @else {
            @if (d.aprobacion.aprobada) {
              <app-alerta nivel="aviso" [mensajes]="['Algo cambió después de la aprobación del ' + (d.aprobacion.fecha | date: 'dd/MM/yyyy HH:mm') + ' (una categoría, el descuento, el pago o un archivo). Revisá los archivos finales y aprobá de nuevo.']" />
            }
            <p class="m-0">Vas a aprobar el TXT final de {{ s.periodo.nombre() }}: <b>{{ d.totales.lineas_rp | number }} líneas</b>, a pagar <b>{{ d.totales.final_a_pagar | number: '1.2-2' }}</b>.
              Si después cambia cualquier dato, la aprobación deja de valer sola.</p>
            <div class="flex flex-wrap gap-2 mt-3">
              <button type="button" class="mf-btn" [disabled]="d.impedimentos.length > 0" (click)="confirmar.set(true)">Aprobar el resultado</button>
              <a class="mf-btn mf-btn-suave" routerLink="/arciba/archivos">Revisar los archivos finales</a>
            </div>
          }
        </section>
        <app-confirm-modal [(abierto)]="confirmar" [titulo]="'¿Aprobar el TXT final de ' + s.periodo.nombre() + '?'" textoConfirmar="Aprobar" (confirmado)="s.aprobar()">
          {{ d.totales.lineas_rp | number }} líneas, a pagar {{ d.totales.final_a_pagar | number: '1.2-2' }}. Aprobar no sube nada: habilita el paso 7.
        </app-confirm-modal>
      }
    </app-arciba-marco>
  `,
})
export class AprobacionArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly confirmar = signal(false);
  protected readonly trabajando = signal(false);
  protected readonly hayDiferencia = computed(() => {
    const d = this.s.datos()?.descuento;
    return !!d && +d.diferencia !== 0 && ['sin_combinacion', 'manual', 'exacta'].includes(d.estado);
  });
  protected readonly lineasElegidas = computed(() =>
    (this.s.datos()?.descuento.lineas ?? []).filter((l) => l.elegida).map((l) => l.linea).join(', '));
  /** Lo que falta y no se decide acá (tiene su propio paso). */
  protected readonly otros = computed(() =>
    (this.s.datos()?.impedimentos ?? []).filter((m) => !/de formato\.|descontadas/.test(m)));

  protected readonly pasos = computed(() => {
    const d = this.s.datos();
    if (!d) return [];
    const errores = d.impedimentos.filter((m) => /de formato\.|no tiene líneas/.test(m));
    const descuento = d.impedimentos.filter((m) => /descontadas|sin decidir/.test(m));
    const lista: { titulo: string; detalle: string; estado: Estado; ir?: string }[] = [
      { titulo: 'Archivos procesados', estado: d.pago.elegido === null || descuento.length ? 'aviso' : 'ok', ir: '/arciba/conciliacion',
        detalle: d.pago.elegido === null ? 'Falta confirmar el pago del mes anterior.' : descuento.length ? descuento.join(' ') : 'TXT y Libro Mayor conciliados.' },
      { titulo: 'Clasificación fiscal', estado: d.a_verificar.length ? 'aviso' : 'ok', ir: '/arciba/clasificacion',
        detalle: d.a_verificar.length ? `Faltan consultar en AGIP ${d.a_verificar.length} CUIT con categoría 1.` : 'CUIT y categorías revisados.' },
      { titulo: 'Archivos finales generados', estado: errores.length ? 'aviso' : 'ok', ir: '/arciba/archivos',
        detalle: errores.length ? errores.join(' ') : 'TXT y Excel listos para revisión.' },
      { titulo: 'Aprobación del usuario', estado: d.aprobacion.vigente ? 'ok' : d.aprobacion.aprobada ? 'aviso' : 'pendiente',
        detalle: d.aprobacion.vigente ? 'Aprobado.' : d.aprobacion.aprobada ? 'Cambió algo después de aprobar: hay que aprobar de nuevo.' : 'Pendiente.' },
      { titulo: 'Carga en AGIP', estado: 'pendiente', ir: d.aprobacion.vigente ? '/arciba/bot' : undefined,
        detalle: d.aprobacion.vigente ? 'Lista para iniciar.' : 'Todavía no iniciada.' },
    ];
    return lista;
  });

  protected linea(clave: string, accion: 'mover' | 'dejar' | null) {
    return this.hacer(() => this.s.resolverLinea(clave, accion));
  }

  protected descuento(accion: 'propuesta' | 'nada' | 'actual' | 'deshacer') {
    return this.hacer(() => this.s.resolverDescuento(accion));
  }

  private async hacer(accion: () => Promise<boolean>) {
    this.trabajando.set(true);
    await accion();
    this.trabajando.set(false);
  }

  protected readonly estadoGeneral = computed(() => {
    const d = this.s.datos();
    if (d?.aprobacion.vigente) return { texto: 'Aprobado', clase: 'ok' };
    if (d?.aprobacion.aprobada) return { texto: 'Cambió después de aprobar', clase: 'aviso' };
    if (d?.impedimentos.length) return { texto: 'Falta tu decisión en lo de abajo', clase: 'aviso' };
    return { texto: 'Esperando aprobación', clase: 'pendiente' };
  });
}
