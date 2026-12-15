import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ProcesoService } from '../../core/services/proceso.service';
import { AvanceBot } from '../../shared/components/avance-bot';
import { ArcibaService } from './arciba.service';
import { ArcibaMarco } from './marco';

/** Paso 7: el TXT final aprobado, para subir a e-ARCIBA. La carga del bot está apagada: solo se puede ensayar. */
@Component({
  imports: [ArcibaMarco, AvanceBot, DecimalPipe],
  styles: `
    ol.bt-recorrido { margin: 0; padding-left: 22px; display: grid; gap: 4px; font-size: 0.92rem; }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/bot">
      @if (s.datos(); as d) {
        <section class="mf-panel" aria-labelledby="t-txt">
          <div class="mf-panel-titulo"><h2 id="t-txt">1. Bajá el TXT aprobado</h2></div>
          <p class="m-0 mb-3">{{ d.totales.lineas_rp | number }} líneas, {{ d.totales.final_rp | number: '1.2-2' }}. Aprobado por {{ d.aprobacion.usuario }} (huella {{ d.aprobacion.huella }}).</p>
          <div class="flex flex-wrap gap-2">
            <a class="mf-btn" [href]="s.archivo('txt')" download>Descargar TXT final</a>
            @if (d.totales.lineas_nc) { <a class="mf-btn mf-btn-suave" [href]="s.archivo('txt_nc')" download>Descargar TXT de notas de crédito</a> }
            <a class="mf-btn mf-btn-suave" [href]="s.archivo('excel_final')" download>Descargar Excel</a>
          </div>
        </section>

        <section class="mf-panel" aria-labelledby="t-rec">
          <div class="mf-panel-titulo"><h2 id="t-rec">2. Subilo en e-ARCIBA</h2></div>
          <ol class="bt-recorrido">
            <li>Entrá a AGIP, elegí Materiales San Fernando y abrí e-ARCIBA.</li>
            <li>Nueva DDJJ: {{ s.periodo.nombre() }}, tipo de carga <b>Importación</b>, Guardar.</li>
            <li>En Retenciones/Percepciones, elegí el TXT que bajaste e importalo.</li>
            <li>Controlá que figuren {{ d.totales.lineas_rp | number }} líneas por {{ d.totales.final_rp | number: '1.2-2' }} y que no haya rechazos.</li>
          </ol>
          <p class="mf-ayuda m-0 mt-3"><b>La carga automática está apagada.</b> En e-ARCIBA, «Eliminar» borra la declaración entera y no solo la carga: hasta ajustar el bot, este paso lo hace una persona.</p>
        </section>

        <section class="mf-panel" aria-labelledby="t-bot">
          <div class="mf-panel-titulo"><h2 id="t-bot">Ensayo del bot (opcional)</h2></div>
          <button type="button" class="mf-btn mf-btn-suave" [disabled]="lanzando() || proceso.corriendo()" (click)="lanzar()">Iniciar ensayo</button>
          <p class="mf-sub m-0 mt-2">Hace el recorrido hasta encontrar los botones, sin apretar Eliminar ni cargar nada. Necesita una DDJJ abierta del período.</p>
        </section>

        @if (ultimo(); as p) {
          <app-avance-bot [proceso]="p" nombre="Bot de AGIP" />
        }
      }
    </app-arciba-marco>
  `,
})
export class BotArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly proceso = inject(ProcesoService);
  protected readonly lanzando = signal(false);
  /** El último proceso del bot de e-ARCIBA de este período. */
  protected readonly ultimo = computed(() => {
    const p = this.proceso.actual();
    return p && p.periodo === this.s.periodo.id() && /carga/i.test(p.titulo) ? p : null;
  });

  protected async lanzar() {
    this.lanzando.set(true);
    if (await this.s.lanzarBot(true)) this.proceso.seguir();
    this.lanzando.set(false);
  }
}
