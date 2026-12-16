import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ProcesoService } from '../../core/services/proceso.service';
import { AvanceBot } from '../../shared/components/avance-bot';
import { Icono } from '../../shared/components/icono';
import { ArcibaService } from './arciba.service';
import { ArcibaMarco } from './marco';
import { VistaTxtArciba } from './vista-txt';

/** Paso 7: el TXT final aprobado, para subir a e-ARCIBA. La carga del bot está apagada: solo se puede ensayar. */
@Component({
  imports: [ArcibaMarco, AvanceBot, DatePipe, DecimalPipe, Icono, VistaTxtArciba],
  styles: `
    .bt-grilla { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; align-items: start; }
    @media (max-width: 960px) { .bt-grilla { grid-template-columns: minmax(0, 1fr); } }
    .bt-tarjeta { border: 1px solid var(--color-borde); border-radius: 14px; background: #fff; box-shadow: 0 2px 8px rgba(30, 58, 138, 0.06); overflow: hidden; }
    .bt-cab { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 16px 20px; }
    .bt-cab h2, .bt-lado h2 { margin: 0; font-size: 1.08rem; font-weight: 800; }
    .bt-num { display: grid; flex: none; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--color-marino); color: #fff; font-size: 0.84rem; font-weight: 800; }
    .bt-archivo { display: flex; flex-wrap: wrap; align-items: center; gap: 16px 36px; padding: 18px 20px; border-block: 1px solid var(--color-borde); background: var(--color-panel-alt); }
    .bt-tipo { display: grid; flex: none; place-items: center; width: 48px; height: 58px; border-radius: 8px; background: var(--color-acento); color: #fff; font-size: 0.82rem; font-weight: 800; }
    .bt-dato span { display: block; color: var(--color-tenue); font-size: 0.82rem; }
    .bt-dato b { font-size: 1.35rem; font-weight: 800; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
    .bt-acciones { display: flex; flex-wrap: wrap; gap: 8px; padding: 16px 20px; }
    .bt-pie { margin: 0; padding: 0 20px 16px; color: var(--color-tenue); font-size: 0.84rem; }
    .bt-pasos { display: flex; flex-direction: column; margin: 0; padding: 4px 20px 18px; list-style: none; }
    .bt-pasos li { position: relative; display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 14px; padding-bottom: 18px; }
    .bt-pasos li:last-child { padding-bottom: 0; }
    .bt-pasos li:not(:last-child)::before { content: ''; position: absolute; top: 36px; bottom: 2px; left: 16px; width: 2px; background: var(--color-borde); }
    .bt-punto { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--color-info-suave); color: var(--color-acento-texto); }
    .bt-pasos strong { display: block; font-size: 0.97rem; }
    .bt-pasos p { margin: 2px 0 0; color: var(--color-tenue); font-size: 0.9rem; }
    .bt-pasos p b { color: var(--color-texto); }
    .bt-lado { display: flex; min-width: 0; flex-direction: column; gap: 16px; }
    .bt-caja { padding: 18px 20px; }
    .bt-caja p { margin: 10px 0 0; color: var(--color-tenue); font-size: 0.9rem; }
  `,
  template: `
    <app-arciba-marco ruta="/arciba/bot" [bajada]="s.periodo.nombre() ? s.periodo.nombre() + ' · Mirá el TXT aprobado, bajalo y subilo en e-ARCIBA' : ''">
      @if (s.datos(); as d) {
        <div class="bt-grilla">
          <div class="flex min-w-0 flex-col gap-4">
            <section class="bt-tarjeta" aria-labelledby="t-txt">
              <div class="bt-cab"><span class="bt-num">1</span><h2 id="t-txt" class="flex-1">Bajá el archivo</h2>
                <span class="mf-badge mf-badge-ok"><app-icono nombre="ok" [tamano]="13" [trazo]="3" /> Aprobado</span></div>
              <div class="bt-archivo">
                <span class="bt-tipo" aria-hidden="true">TXT</span>
                <div class="bt-dato"><span>Líneas</span><b>{{ d.totales.lineas_rp | number }}</b></div>
                <div class="bt-dato"><span>Importe total</span><b>{{ d.totales.final_rp | number: '1.2-2' }}</b></div>
                @if (d.totales.lineas_nc) { <div class="bt-dato"><span>Notas de crédito ({{ d.totales.lineas_nc | number }})</span><b>{{ d.totales.final_nc | number: '1.2-2' }}</b></div> }
              </div>
              <div class="bt-acciones">
                <a class="mf-btn" [href]="s.archivo('txt')" download><app-icono nombre="descargar" /> Descargar TXT final</a>
                <app-arciba-vista-txt />
                @if (d.totales.lineas_nc) { <a class="mf-btn mf-btn-suave" [href]="s.archivo('txt_nc')" download><app-icono nombre="descargar" /> TXT de notas de crédito</a> }
                <a class="mf-btn mf-btn-suave" [href]="s.archivo('excel_final')" download><app-icono nombre="planilla" /> Excel</a>
              </div>
              <p class="bt-pie">Lo aprobó {{ d.aprobacion.usuario }} el {{ d.aprobacion.fecha | date: 'dd/MM/yyyy HH:mm' }} · huella {{ d.aprobacion.huella }}</p>
            </section>

            <section class="bt-tarjeta" aria-labelledby="t-rec">
              <div class="bt-cab"><span class="bt-num">2</span><h2 id="t-rec" class="flex-1">Subilo en e-ARCIBA</h2>
                <a class="mf-btn mf-btn-suave mf-btn-chico" href="https://claveciudad.agip.gob.ar/" target="_blank" rel="noopener noreferrer">Abrir AGIP <app-icono nombre="externo" [tamano]="15" /></a></div>
              <ol class="bt-pasos">
                <li><span class="bt-punto"><app-icono nombre="usuario" /></span><div><strong>Entrá a AGIP</strong><p>Elegí <b>Materiales San Fernando</b> y abrí <b>e-ARCIBA</b>.</p></div></li>
                <li><span class="bt-punto"><app-icono nombre="mas" /></span><div><strong>Creá la declaración</strong><p>Nueva DDJJ de <b>{{ s.periodo.nombre() }}</b>, tipo de carga <b>Importación</b>, y Guardar.</p></div></li>
                <li><span class="bt-punto"><app-icono nombre="subir" /></span><div><strong>Importá el TXT</strong><p>En <b>Retenciones/Percepciones</b>, elegí el archivo que bajaste e importalo.</p></div></li>
                <li><span class="bt-punto"><app-icono nombre="validaciones" /></span><div><strong>Controlá el resultado</strong><p>Tienen que figurar <b>{{ d.totales.lineas_rp | number }} líneas</b> por <b>{{ d.totales.final_rp | number: '1.2-2' }}</b>, sin rechazos. Presentar la declaración lo hacés vos.</p></div></li>
              </ol>
            </section>
          </div>

          <aside class="bt-lado">
            @if (ultimo(); as p) { <app-avance-bot [proceso]="p" nombre="Bot de AGIP" /> }
            <section class="bt-tarjeta bt-caja" aria-labelledby="t-bot">
              <div class="flex items-center justify-between gap-2"><h2 id="t-bot">Bot de AGIP</h2><span class="mf-badge">Carga apagada</span></div>
              <p>Por ahora el archivo lo subís vos: en e-ARCIBA, «Eliminar» borra la declaración entera y no solo la carga.</p>
              <p>El ensayo entra y recorre las pantallas <b>sin cargar ni borrar nada</b>. Necesita una DDJJ abierta del período.</p>
              <button type="button" class="mf-btn mf-btn-suave mt-3 w-full" [disabled]="lanzando() || proceso.corriendo()" (click)="lanzar()"><app-icono nombre="iniciar" [tamano]="16" /> Iniciar ensayo</button>
              @if (proceso.corriendo() && ultimo()?.estado !== 'corriendo') { <p>Hay otro bot trabajando: esperá a que termine.</p> }
            </section>
          </aside>
        </div>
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
