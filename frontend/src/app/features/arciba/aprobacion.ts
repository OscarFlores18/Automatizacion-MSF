import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Alerta } from '../../shared/components/alerta';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { ArcibaService } from './arciba.service';
import { ArcibaMarco } from './marco';

type Estado = 'ok' | 'pendiente' | 'aviso';

/** Paso 6: una persona revisa y aprueba el TXT final. Si después cambia algo, la aprobación deja de valer. */
@Component({
  imports: [Alerta, ArcibaMarco, ConfirmModal, DatePipe, DecimalPipe, RouterLink],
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
    .ap-pasos b { display: block; }
    .ap-pasos small { color: var(--color-tenue); }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/aprobacion">
      @if (s.datos(); as d) {
        <div class="ap-estado" [class]="estadoGeneral().clase">Estado de presentación: {{ estadoGeneral().texto }}</div>

        <section class="mf-panel" aria-labelledby="t-ap">
          <div class="mf-panel-titulo"><h2 id="t-ap">Antes de iniciar el bot</h2></div>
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

        @if (d.impedimentos.length) { <app-alerta nivel="aviso" titulo="Para poder aprobar falta:" [mensajes]="d.impedimentos" /> }

        <section class="mf-panel" aria-labelledby="t-aprobar">
          <div class="mf-panel-titulo"><h2 id="t-aprobar">Aprobación del usuario</h2></div>
          @if (d.aprobacion.vigente) {
            <p class="m-0">Aprobado por <b>{{ d.aprobacion.usuario }}</b> el {{ d.aprobacion.fecha | date: 'dd/MM/yyyy HH:mm' }}:
              {{ d.aprobacion.lineas | number }} líneas, a pagar {{ d.aprobacion.total | number: '1.2-2' }}. Huella {{ d.aprobacion.huella }}.</p>
            <div class="flex flex-wrap gap-2 mt-3">
              <a class="mf-btn" routerLink="/arciba/bot">Ir al bot de AGIP →</a>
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
          {{ d.totales.lineas_rp | number }} líneas, a pagar {{ d.totales.final_a_pagar | number: '1.2-2' }}. Aprobar no sube nada: habilita el bot de AGIP.
        </app-confirm-modal>
      }
    </app-arciba-marco>
  `,
})
export class AprobacionArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly confirmar = signal(false);

  protected readonly pasos = computed(() => {
    const d = this.s.datos();
    if (!d) return [];
    const errores = d.impedimentos.filter((m) => /errores de formato|no tiene líneas/.test(m));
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

  protected readonly estadoGeneral = computed(() => {
    const d = this.s.datos();
    if (d?.aprobacion.vigente) return { texto: 'Aprobado, listo para el bot', clase: 'ok' };
    if (d?.aprobacion.aprobada) return { texto: 'Cambió después de aprobar', clase: 'aviso' };
    if (d?.impedimentos.length) return { texto: 'Faltan resolver cosas', clase: 'aviso' };
    return { texto: 'Esperando aprobación', clase: 'pendiente' };
  });
}
