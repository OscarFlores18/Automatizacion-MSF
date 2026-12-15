import { DecimalPipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { ArcibaService } from './arciba.service';
import { ArcibaMarco } from './marco';
import { CompararArciba } from './comparar';

/** Paso 5: el OK arriba, el aviso de lo que se modificó y, uno al lado del otro, el TXT final en Excel y el TXT final. */
@Component({
  imports: [ArcibaMarco, DecimalPipe, CompararArciba],
  styles: `
    .ar-arriba { display: contents; }
    .ar-aviso { border-left: 4px solid var(--color-aviso, #d97706); background: #fff8eb; }
    .ar-aviso p { margin: 0; }
    .ar-aviso ul { margin: 6px 0 0; padding-left: 20px; }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/archivos">
      @if (s.datos(); as d) {
        <div class="ar-arriba">
          <section class="mf-panel ar-aviso" role="note">
            <p><b>Atención: estos archivos ya no son iguales al TXT de SAP.</b> Se modificaron la clasificación y las notas de crédito:</p>
            <ul>
              <li><b>Clasificación:</b> {{ d.cambiadas | number }} líneas con la categoría o el código corregidos (en verde en el Excel).</li>
              <li><b>Notas de crédito:</b> se sacaron {{ amarillas() | number }} líneas en amarillo (se neutralizaban entre sí)@if (naranjas()) { y {{ naranjas() | number }} en naranja ({{ d.totales.sacado_naranja | number: '1.2-2' }})}.
                @if (d.notas_no_encontradas.cantidad) {
                  Las {{ d.notas_no_encontradas.cantidad | number }} notas en naranja del Libro Mayor ({{ d.notas_no_encontradas.total | number: '1.2-2' }})
                  @if (d.descuento.estado !== 'nada_que_descontar') { se descuentan de {{ d.cliente }}: van {{ d.descuento.suma_elegidas | number: '1.2-2' }}. }
                }
              </li>
            </ul>
            <p class="mf-sub mt-1">Quedan {{ d.totales.lineas_rp | number }} líneas · {{ d.totales.final_rp | number: '1.2-2' }}. El TXT de SAP y el Libro Mayor que cargaste no se tocan:
              estos son archivos nuevos, y el TXT final se arma campo por campo en el formato de AGIP (no es una exportación del Excel).</p>
            @if (d.impedimentos.length) {
              <p class="mt-1"><span class="mf-badge mf-badge-aviso">Borrador</span> Quedan {{ d.impedimentos.length }} cosas por resolver: se pueden revisar, y se resuelven en el paso Aprobación.</p>
            }
          </section>
          <app-arciba-comparar />
        </div>
      }
    </app-arciba-marco>
  `,
})
export class ArchivosArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly naranjas = computed(() => this.s.datos()?.eliminadas.filter((e) => e.color === 'naranja').length ?? 0);
  protected readonly amarillas = computed(() => this.s.datos()?.eliminadas.filter((e) => e.color === 'amarillo').length ?? 0);
}
