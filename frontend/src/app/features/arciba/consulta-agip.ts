import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ProcesoService } from '../../core/services/proceso.service';
import { AvanceBot } from '../../shared/components/avance-bot';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { ArcibaService } from './arciba.service';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** El bot que busca en AGIP, CUIT por CUIT, qué es cada 1 y lo corrige. Muestra el procedimiento en vivo.
 *  Al final elimina la DDJJ que agregó para consultar (nunca otra).
 *  Si el período ya tiene una DDJJ, pregunta antes de agregar otra (queda como rectificativa). */
@Component({
  selector: 'app-arciba-consulta-agip',
  imports: [AvanceBot, ConfirmModal, CuitPipe, DecimalPipe],
  styles: `
    .ca-grilla { display: grid; grid-template-columns: minmax(0, 320px) minmax(0, 1fr); gap: 16px; }
    @media (max-width: 860px) { .ca-grilla { grid-template-columns: 1fr; } }
    ol.ca-pasos { margin: 0; padding: 0; list-style: none; display: grid; gap: 2px; counter-reset: paso; }
    ol.ca-pasos li { counter-increment: paso; display: flex; gap: 8px; align-items: baseline; padding: 5px 8px; border-radius: 6px; font-size: 0.86rem; color: var(--color-tenue); }
    ol.ca-pasos li::before { content: counter(paso); flex: none; width: 20px; height: 20px; border-radius: 50%; background: #e5e9f0; color: #556; font-size: 0.72rem; font-weight: 800; display: inline-grid; place-items: center; }
    ol.ca-pasos li.hecho { color: var(--color-texto, #1f2937); }
    ol.ca-pasos li.hecho::before { content: '✓'; background: #2f9e5b; color: #fff; }
    ol.ca-pasos li.actual { background: #e8f1fd; color: var(--color-marino); font-weight: 700; }
    ol.ca-pasos li.actual::before { background: var(--color-marino); color: #fff; }
    ol.ca-pasos li.fallo::before { content: '!'; background: #c53030; color: #fff; }
    ol.ca-pasos li.importante { font-weight: 700; }
    .ca-reglas { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 6px; font-size: 0.8rem; }
    .ca-reglas div { padding: 6px 8px; border-radius: 6px; background: #f4f6f9; }
    .ar-aviso { padding: 10px 12px; border-radius: 8px; border-left: 4px solid var(--color-aviso, #d97706); background: #fff8eb; font-size: 0.86rem; }
    .ca-cifras { display: flex; flex-wrap: wrap; gap: 8px; }
  `,
  template: `
    <section class="mf-panel" aria-labelledby="t-ca">
      <div class="mf-panel-titulo">
        <h2 id="t-ca">Buscar en AGIP con el bot</h2>
        <span class="mf-sub">{{ cuits() | number }} CUIT con categoría 1 sin verificar</span>
      </div>
      <p class="mf-ayuda m-0 mb-3">El bot entra a e-ARCIBA, agrega una DDJJ de {{ mes() }} con carga manual (si el mes ya tiene una, queda como
        rectificativa), busca cada CUIT en «Cargar retención/percepción», lee «Ing. brutos» y corrige la categoría y el código.
        <b>Al terminar elimina esa DDJJ nueva</b>, aunque algo falle en el medio, y comprueba que haya quedado todo como antes.
        La Original y lo ya presentado (✓) no se tocan nunca. Nunca presenta la DDJJ. Lo que no pueda leer queda sin resolver: no inventa.</p>

      <div class="ca-grilla">
        <ol class="ca-pasos" aria-label="Procedimiento del bot">
          @for (p of pasos(); track $index) {
            <li [class.hecho]="$index < etapa()" [class.actual]="$index === etapa() && corriendo()" [class.fallo]="$index === etapa() && fallo()"
                [class.importante]="$index === pasos().length - 1" [attr.aria-current]="$index === etapa() ? 'step' : null">{{ p }}</li>
          }
        </ol>

        <div class="grid gap-3 content-start">
          @if (proceso_(); as p) {
            <app-avance-bot [proceso]="p" nombre="Bot de AGIP">
              @if (!corriendo() && p.resultado.corregidos) {
                <p class="ca-cifras m-0"><span class="mf-badge mf-badge-ok">{{ p.resultado.corregidos.length | number }} corregidos</span>
                  @if (p.resultado.sin_resolver?.length; as n) { <span class="mf-badge mf-badge-aviso">{{ n | number }} sin resolver</span> }</p>
              }
            </app-avance-bot>
          } @else {
            <p class="m-0 mf-tenue">Tocá «Buscar en AGIP» y acá vas a ver cómo va, CUIT por CUIT.</p>
          }

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="mf-btn" [disabled]="!cuits() || proceso.corriendo() || lanzando()" (click)="confirmar.set(true)">Buscar en AGIP</button>
            @if (corriendo()) { <span class="mf-sub">Si lo cancelás, igual elimina la DDJJ que agregó.</span> }
          </div>

          <details>
            <summary class="cursor-pointer text-sm font-semibold">Qué cambia según lo que encuentre</summary>
            <div class="ca-reglas mt-2">
              <div><b>Figura IB</b> → queda en 1, con su número de inscripción</div>
              <div><b>Figura CM o RS</b> → pasa a 2, con su CUIT</div>
              <div><b>No inscripto</b> → pasa a 4, con ceros</div>
            </div>
          </details>

          @if (yaHayDdjj(); as aviso) {
            <div class="ar-aviso" role="alert">
              <p class="m-0"><b>{{ aviso }}</b></p>
              <p class="m-0 mt-1">Para consultar igual, el bot agrega otra DDJJ dentro de {{ mes() }} (e-ARCIBA la crea como rectificativa, como cuando
                se hace a mano), busca los CUIT ahí y al final elimina <b>solo esa DDJJ nueva</b>.
                La Original y lo ya presentado no se tocan. No presenta nada.</p>
              <button type="button" class="mf-btn mt-2" [disabled]="proceso.corriendo() || lanzando()" (click)="confirmarIgual.set(true)">Consultar igual</button>
            </div>
          }

          @if (proceso_(); as p) {
            @if (p.resultado.sin_resolver?.length) {
              <div>
                <p class="m-0 mb-1 font-bold">Sin resolver ({{ p.resultado.sin_resolver!.length }}): quedan pendientes, no se cambiaron</p>
                <div class="mf-scroll"><table class="mf-tabla">
                  <thead><tr><th>CUIT</th><th>Razón social</th><th>Qué leyó</th><th>Por qué</th></tr></thead>
                  <tbody>@for (x of p.resultado.sin_resolver; track x.documento) {
                    <tr><td class="mono">{{ x.documento | cuit }}</td><td>{{ x.razon_social }}</td><td>{{ x.leido || '—' }}</td><td>{{ x.motivo }}</td></tr>
                  }</tbody>
                </table></div>
              </div>
            }
          }
        </div>
      </div>
    </section>

    <app-confirm-modal [(abierto)]="confirmar" titulo="¿Buscar los CUIT en AGIP?" textoConfirmar="Buscar en AGIP" (confirmado)="lanzar()">
      El bot va a agregar una DDJJ de {{ mes() }} con carga manual en e-ARCIBA, buscar {{ cuits() | number }} CUIT y corregir lo que encuentre.
      Al terminar elimina esa DDJJ nueva. No presenta nada.
    </app-confirm-modal>

    <app-confirm-modal [(abierto)]="confirmarIgual" titulo="¿Consultar igual?" textoConfirmar="Consultar igual" (confirmado)="lanzar(true)">
      {{ mes() }} ya tiene una DDJJ en e-ARCIBA. El bot va a agregar otra dentro del mismo período (queda como rectificativa), buscar
      {{ cuits() | number }} CUIT y al final eliminar solo esa DDJJ nueva. La Original no se toca.
    </app-confirm-modal>
  `,
})
export class ConsultaAgipArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly proceso = inject(ProcesoService);
  protected readonly confirmar = signal(false);
  protected readonly confirmarIgual = signal(false);
  protected readonly lanzando = signal(false);
  protected readonly cuits = computed(() => this.s.datos()?.a_verificar.length ?? 0);
  protected readonly mes = computed(() => {
    const [anio, mes] = (this.s.periodo.id() ?? '-').split('-');
    return `${MESES[Number(mes) - 1] ?? mes} ${anio}`;
  });
  protected readonly pasos = computed(() => {
    const [anio, mes] = (this.s.periodo.id() ?? '-').split('-');
    return [
      'Abrir Chrome', 'Ingresar e iniciar sesión', 'Seleccionar Materiales San Fernando', 'Entrar a e-ARCIBA',
      `Nueva DDJJ: año ${anio}, mes ${MESES[Number(mes) - 1] ?? mes}, carga manual, Guardar`,
      'DDJJ nueva → Retenciones/percepciones → Cargar retención/percepción', 'Buscar cada CUIT de los 1 y corregir',
      'Eliminar la DDJJ que se agregó para consultar',
    ];
  });
  /** El proceso del bot de consulta de este período (el último que corrió). */
  protected readonly proceso_ = computed(() => {
    const p = this.proceso.actual();
    return p && p.periodo === this.s.periodo.id() && /consulta de CUIT/i.test(p.titulo) ? p : null;
  });
  protected readonly corriendo = computed(() => this.proceso_()?.estado === 'corriendo');
  protected readonly fallo = computed(() => ['error', 'cortado'].includes(this.proceso_()?.estado ?? ''));
  protected readonly etapa = computed(() => {
    const p = this.proceso_();
    if (!p) return -1;
    if (p.estado === 'terminado' || p.estado === 'con_pendientes') return this.pasos().length;
    return Math.max(0, p.actual - 1);
  });
  /** El bot frenó porque el período ya tiene una DDJJ: se pregunta si consultar igual. */
  protected readonly yaHayDdjj = computed(() => {
    const p = this.proceso_();
    if (p?.estado !== 'error') return null;
    const l = [...p.registro].reverse().find((x) => x.nivel === 'error');
    return l && l.texto.startsWith('Ya hay una DDJJ') ? l.texto.split(' Para consultar')[0] : null;
  });

  constructor() {
    // Cuando el bot termina, se vuelve a pedir todo: el TXT final ya tiene las correcciones.
    let antes = false;
    effect(() => {
      const ahora = this.corriendo();
      if (antes && !ahora) untracked(() => void this.s.cambiar(async () => undefined));
      antes = ahora;
    });
  }

  protected async lanzar(aunqueHayaDdjj = false) {
    this.lanzando.set(true);
    if (await this.s.consultarAgip(aunqueHayaDdjj)) this.proceso.seguir();
    this.lanzando.set(false);
  }
}
