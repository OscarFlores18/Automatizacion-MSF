import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProcesoService } from '../../core/services/proceso.service';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { ArcibaService } from './arciba.service';
import { ArcibaMarco } from './marco';

/** Paso 7: el bot sube el TXT final aprobado a e-ARCIBA y frena. Nunca presenta la DDJJ. */
@Component({
  imports: [ArcibaMarco, ConfirmModal, DecimalPipe, RouterLink],
  styles: `
    ol.bt-recorrido { margin: 0; padding-left: 22px; display: grid; gap: 4px; font-size: 0.92rem; }
    .bt-registro { max-height: 320px; overflow: auto; margin: 0; padding: 10px 12px; border-radius: 8px; background: #0f1a2b; color: #d6e2f3; font-size: 0.82rem; line-height: 1.5; }
    .bt-registro .aviso { color: #ffd38a; }
    .bt-registro .error { color: #ff9b9b; }
    .bt-registro .ok { color: #9fe3b6; }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/bot">
      @if (s.datos(); as d) {
        <section class="mf-panel" aria-labelledby="t-rec">
          <div class="mf-panel-titulo"><h2 id="t-rec">Qué hace el bot</h2></div>
          <ol class="bt-recorrido">
            <li>Ingresa a AGIP e inicia sesión con la cuenta de Credenciales.</li>
            <li>Selecciona Materiales San Fernando y entra a e-ARCIBA.</li>
            <li>Busca la DDJJ abierta de {{ s.periodo.nombre() }}. Si está presentada o no hay una abierta, frena.</li>
            <li>En Retenciones/Percepciones aprieta Eliminar (borra la carga anterior).</li>
            <li>Agregar Nueva: año y mes del período, tipo de carga IMPORTACIÓN, Guardar.</li>
            <li>Vuelve a Retenciones/Percepciones y carga el TXT final aprobado.</li>
            <li>Lee el resultado de la importación y muestra los errores o rechazos. Si hay errores, no reintenta.</li>
          </ol>
          <p class="mf-ayuda m-0 mt-3"><b>Nunca presenta, confirma ni envía la DDJJ.</b> Si encuentra un botón de presentar, no lo toca: eso lo hace siempre una persona a mano.</p>
        </section>

        <section class="mf-panel" aria-labelledby="t-bot">
          <div class="mf-panel-titulo"><h2 id="t-bot">Iniciar</h2></div>
          @if (!d.aprobacion.vigente) {
            <p class="m-0 mb-3"><span class="mf-badge mf-badge-aviso">Bloqueado</span>
              {{ d.aprobacion.aprobada ? 'El TXT final cambió después de la aprobación.' : 'Falta aprobar el TXT final.' }}
              <a class="mf-btn-link" routerLink="/arciba/aprobacion">Ir a Aprobación</a></p>
          } @else {
            <p class="m-0 mb-3">Va a subir el TXT final aprobado: {{ d.totales.lineas_rp | number }} líneas, {{ d.totales.final_rp | number: '1.2-2' }} (huella {{ d.aprobacion.huella }}).</p>
          }
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="mf-btn mf-btn-suave" [disabled]="lanzando() || proceso.corriendo()" (click)="lanzar(true)">Ensayo (no cambia nada)</button>
            <button type="button" class="mf-btn" [disabled]="lanzando() || proceso.corriendo() || !d.aprobacion.vigente || d.impedimentos.length > 0" (click)="confirmar.set(true)">Iniciar bot de AGIP</button>
            <a class="mf-btn-link" routerLink="/automatizacion">Capturas y detalle en Automatizaciones →</a>
          </div>
          <p class="mf-sub m-0 mt-2">El ensayo hace el mismo camino hasta encontrar los botones, sin apretar Eliminar ni cargar nada.</p>
        </section>
        <app-confirm-modal [(abierto)]="confirmar" [titulo]="'¿Subir el TXT final de ' + s.periodo.nombre() + ' a e-ARCIBA?'" textoConfirmar="Eliminar y subir" [peligro]="true" (confirmado)="lanzar(false)">
          En la DDJJ abierta se elimina la carga de Retenciones/Percepciones y se importa el TXT final ({{ d.totales.lineas_rp | number }} líneas). La DDJJ no se presenta.
        </app-confirm-modal>

        @if (ultimo(); as p) {
          <section class="mf-panel" aria-labelledby="t-res">
            <div class="mf-panel-titulo"><h2 id="t-res">{{ p.titulo }}</h2><span class="mf-sub">{{ estados[p.estado] ?? p.estado }} · {{ p.paso }}</span></div>
            <pre class="bt-registro">@for (l of p.registro; track $index) {<span [class]="l.nivel">{{ l.hora.slice(11, 19) }}  {{ l.texto }}</span>
}</pre>
          </section>
        }
      }
    </app-arciba-marco>
  `,
})
export class BotArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly proceso = inject(ProcesoService);
  protected readonly confirmar = signal(false);
  protected readonly lanzando = signal(false);
  protected readonly estados: Record<string, string> = {
    corriendo: 'En curso', terminado: 'Terminado', con_pendientes: 'Con pendientes', error: 'Con error', cancelado: 'Cancelado', cortado: 'Cortado',
  };
  /** El último proceso del bot de e-ARCIBA de este período. */
  protected readonly ultimo = computed(() => {
    const p = this.proceso.actual();
    return p && p.periodo === this.s.periodo.id() && /e-ARCIBA/.test(p.titulo) ? p : null;
  });

  protected async lanzar(ensayo: boolean) {
    this.lanzando.set(true);
    if (await this.s.lanzarBot(ensayo)) this.proceso.seguir();
    this.lanzando.set(false);
  }
}
