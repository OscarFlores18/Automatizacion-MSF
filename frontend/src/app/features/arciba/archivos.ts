import { DecimalPipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { Icono } from '../../shared/components/icono';
import { ArcibaService } from './arciba.service';
import { ArcibaMarco } from './marco';

/** Paso 5: los archivos que salen de la depuración, cada uno por separado. */
@Component({
  imports: [ArcibaMarco, DecimalPipe, Icono],
  styles: `
    .ar-grilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .ar-card { display: flex; flex-direction: column; gap: 6px; padding: 16px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; }
    .ar-card h3 { margin: 0; font-size: 1rem; font-weight: 800; }
    .ar-card p { flex: 1; margin: 0; color: var(--color-tenue); font-size: 0.86rem; }
    .ar-card .mf-btn { align-self: flex-start; }
    .ar-card.principal { border-color: #9fd8b4; background: #f5fbf7; }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/archivos">
      @if (s.datos(); as d) {
        <p class="mf-ayuda m-0"><b>El TXT de SAP y el Libro Mayor que cargaste nunca se modifican.</b> Estos son archivos nuevos, armados en el momento con lo que se ve en
          Conciliación y Clasificación. El TXT final se arma campo por campo en el formato de AGIP (posiciones, ceros adelante, decimales y espacios); no es una exportación del Excel.</p>
        @if (d.impedimentos.length) {
          <p class="mf-sub m-0"><span class="mf-badge mf-badge-aviso">Borrador</span> Quedan {{ d.impedimentos.length }} cosas por resolver: se pueden bajar para revisar, pero todavía no se pueden aprobar.</p>
        }
        <div class="ar-grilla">
          <div class="ar-card principal">
            <h3>TXT final corregido</h3>
            <p>Archivo posicional para importar en e-ARCIBA. {{ d.totales.lineas_rp | number }} líneas · {{ d.totales.final_rp | number: '1.2-2' }}.
              Huella {{ d.aprobacion.huella }}.</p>
            <a class="mf-btn" [href]="s.archivo('txt')"><app-icono nombre="descargar" [tamano]="16" /> Bajar TXT</a>
          </div>
          @if (d.totales.lineas_nc) {
            <div class="ar-card">
              <h3>TXT final de notas de crédito</h3>
              <p>{{ d.totales.lineas_nc | number }} notas · {{ d.totales.final_nc | number: '1.2-2' }}. El bot no las sube: van a mano.</p>
              <a class="mf-btn mf-btn-suave" [href]="s.archivo('txt_nc')"><app-icono nombre="descargar" [tamano]="16" /> Bajar TXT de NC</a>
            </div>
          }
          <div class="ar-card">
            <h3>Excel final del TXT</h3>
            <p>Las mismas líneas que el TXT final, en columnas, con categorías y códigos corregidos, las correcciones 1-2-4 y lo que falta verificar en AGIP.</p>
            <a class="mf-btn mf-btn-suave" [href]="s.archivo('excel_final')"><app-icono nombre="descargar" [tamano]="16" /> Bajar Excel</a>
          </div>
          <div class="ar-card">
            <h3>Excel de movimientos eliminados</h3>
            <p>{{ d.eliminadas.length | number }} líneas del TXT que se sacaron (amarillo y naranja), con el motivo de cada una, y el resumen de cifras.</p>
            <a class="mf-btn mf-btn-suave" [href]="s.archivo('eliminados')"><app-icono nombre="descargar" [tamano]="16" /> Bajar Excel</a>
          </div>
          <div class="ar-card">
            <h3>Libro Mayor marcado</h3>
            <p>Una copia del Excel que cargaste con {{ d.conteo_mayor.amarillo | number }} filas en amarillo y {{ d.conteo_mayor.naranja | number }} en naranja, y dos columnas al final: la marca y por qué.</p>
            <a class="mf-btn mf-btn-suave" [href]="s.archivo('mayor')"><app-icono nombre="descargar" [tamano]="16" /> Bajar Excel</a>
          </div>
        </div>
      }
    </app-arciba-marco>
  `,
})
export class ArchivosArciba {
  protected readonly s = inject(ArcibaService);
}
