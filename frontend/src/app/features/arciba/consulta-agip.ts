import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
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
  imports: [AvanceBot, ConfirmModal, CuitPipe, DecimalPipe, NgTemplateOutlet],
  styles: `
    .ca-cabeza { margin-bottom: 0; }
    .ca-cuerpo { display: grid; gap: 10px; margin-top: 10px; }
    .ca-como summary { cursor: pointer; color: var(--color-acento); font-size: 0.86rem; font-weight: 700; }
    /* Los pasos van uno al lado del otro y bajan de renglón si no entran. */
    ol.ca-pasos { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px; counter-reset: paso; }
    ol.ca-pasos li { counter-increment: paso; display: flex; gap: 8px; align-items: baseline; padding: 3px 9px 3px 4px; border-radius: 999px; background: #f4f6f9; font-size: 0.8rem; color: var(--color-tenue); }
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
    .ca-cifras { display: flex; flex-wrap: wrap; gap: 6px 8px; }
    .ca-barra-texto { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; margin: 0 0 6px; font-size: 0.9rem; }
    .ca-barra-texto > span:last-child { color: var(--color-tenue); font-variant-numeric: tabular-nums; }
    .ca-barra { height: 14px; }
    .ca-cifra { display: inline-flex; align-items: baseline; gap: 6px; padding: 4px 11px; border-radius: 8px; background: #f4f6f9; font-size: 0.82rem; color: var(--color-tenue); }
    .ca-cifra b { color: var(--color-texto, #1f2937); font-size: 1rem; font-variant-numeric: tabular-nums; }
    .ca-cifra.hay { background: #e9f8ef; } .ca-cifra.hay b { color: #1e7a45; }
    .ca-cifra.mal { background: #fff3dc; } .ca-cifra.mal b { color: #9a5b00; }
    .ca-botones { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
  `,
  template: `
    <section class="mf-panel" aria-labelledby="t-ca">
      <div class="mf-panel-titulo ca-cabeza">
        <h2 id="t-ca">Buscar en AGIP con el bot</h2>
        @if (cuits()) { <span class="mf-badge mf-badge-aviso">{{ cuits() | number }} CUIT con categoría 1 sin verificar</span> }
        @else { <span class="mf-badge mf-badge-ok">✓ No queda ningún CUIT sin verificar</span> }
        @if (corriendo()) { <span class="mf-sub">Si lo cancelás, igual elimina la DDJJ que agregó.</span> }
        <div class="ca-botones">
          @if (buscados()) { <button type="button" class="mf-btn" [class.mf-btn-suave]="cuits()" [disabled]="proceso.corriendo() || lanzando()" (click)="pedir(true)">Volver a buscar en AGIP</button> }
          @if (cuits() || !buscados()) { <button type="button" class="mf-btn" [disabled]="!cuits() || proceso.corriendo() || lanzando()" (click)="pedir(false)">Buscar en AGIP</button> }
        </div>
      </div>
      <div class="ca-cuerpo">
      @if (proceso_()) { <ng-container [ngTemplateOutlet]="procedimiento" /> }
      <details class="ca-como"><summary>Cómo trabaja el bot y qué cambia</summary>
      <p class="mf-ayuda m-0 my-2">El bot entra a e-ARCIBA, agrega una DDJJ de {{ mes() }} con carga manual (si el mes ya tiene una, queda como
        rectificativa), busca cada CUIT en «Cargar retención/percepción», lee «Ing. brutos» y corrige la categoría y el código.
        <b>Al terminar elimina esa DDJJ nueva</b>, aunque algo falle en el medio, y comprueba que haya quedado todo como antes.
        La Original y lo ya presentado (✓) no se tocan nunca. Nunca presenta la DDJJ. Lo que no pueda leer queda sin resolver: no inventa.</p>
      @if (!proceso_()) { <ng-container [ngTemplateOutlet]="procedimiento" /> }
      <div class="ca-reglas mt-2">
        <div><b>Figura IB</b> → queda en 1, con su número de inscripción</div>
        <div><b>Figura CM o RS</b> → pasa a 2, con su CUIT</div>
        <div><b>No inscripto</b> → pasa a 4, con ceros</div>
      </div>
      </details>

      <ng-template #procedimiento>
        <ol class="ca-pasos" aria-label="Procedimiento del bot">
          @for (p of pasos(); track $index) {
            <li [class.hecho]="$index < etapa()" [class.actual]="$index === etapa() && corriendo()" [class.fallo]="$index === etapa() && fallo()"
                [class.importante]="$index === pasos().length - 1" [attr.aria-current]="$index === etapa() ? 'step' : null">{{ p }}</li>
          }
        </ol>
      </ng-template>

          @if (proceso_(); as p) {
            <app-avance-bot [proceso]="p" nombre="Bot de AGIP" [conBarra]="!buscando()">
              @if (p.resultado.busqueda; as b) {
                <div>
                  <p class="ca-barra-texto"><span>
                    @if (buscando()) { <b>Buscando {{ b.documento | cuit }}</b> {{ b.razon_social }} }
                    @else if (corriendo()) { <b>Búsqueda terminada.</b> Eliminando la DDJJ que agregó… }
                    @else { <b>CUIT buscados en AGIP</b> }</span>
                    <span>{{ b.hechos | number }} de {{ b.total | number }} · {{ porcentaje() }}%</span></p>
                  <div class="pr-barra ca-barra" role="progressbar" aria-label="CUIT buscados en AGIP" [attr.aria-valuenow]="b.hechos" aria-valuemin="0" [attr.aria-valuemax]="b.total"><span [style.width.%]="porcentaje()"></span></div>
                </div>
              }
              @if (cifras(); as cs) {
                <div class="ca-cifras" aria-label="Qué encontró, por clasificación">
                  @for (c of cs; track c.texto) { <span class="ca-cifra" [class.hay]="c.n && !c.mal" [class.mal]="c.n && c.mal"><b>{{ c.n | number }}</b> {{ c.texto }}</span> }
                </div>
              }
            </app-avance-bot>
          }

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
                <p class="m-0 mb-1 font-bold">Sin resolver ({{ p.resultado.sin_resolver!.length }}): no se cambió nada, quedan como estaban</p>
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
    </section>

    <app-confirm-modal [(abierto)]="confirmar" [titulo]="deNuevo() ? '¿Volver a buscar en AGIP?' : '¿Buscar los CUIT en AGIP?'" [textoConfirmar]="deNuevo() ? 'Volver a buscar' : 'Buscar en AGIP'" (confirmado)="lanzar()">
      El bot va a agregar una DDJJ de {{ mes() }} con carga manual en e-ARCIBA, buscar {{ aBuscar() | number }} CUIT y corregir lo que encuentre.
      Al terminar elimina esa DDJJ nueva. No presenta nada.
      @if (deNuevo()) { Lo que corregiste a mano no se vuelve a buscar. Si AGIP ahora dice otra cosa, cambia el TXT final y hay que volver a dar el OK. }
    </app-confirm-modal>

    <app-confirm-modal [(abierto)]="confirmarIgual" titulo="¿Consultar igual?" textoConfirmar="Consultar igual" (confirmado)="lanzar(true)">
      {{ mes() }} ya tiene una DDJJ en e-ARCIBA. El bot va a agregar otra dentro del mismo período (queda como rectificativa), buscar
      {{ aBuscar() | number }} CUIT y al final eliminar solo esa DDJJ nueva. La Original no se toca.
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
  /** Los que el bot ya buscó (los corregidos a mano no entran). */
  protected readonly buscados = computed(() => this.s.datos()?.ya_buscados.length ?? 0);
  private readonly pedido = signal<boolean | null>(null);
  /** Buscar también los ya buscados. Si se recargó la página y no queda ninguno pendiente, es eso. */
  protected readonly deNuevo = computed(() => this.pedido() ?? !this.cuits());
  protected readonly aBuscar = computed(() => this.cuits() + (this.deNuevo() ? this.buscados() : 0));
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
  protected readonly buscando = computed(() => {
    const b = this.proceso_()?.resultado.busqueda;
    return this.corriendo() && !!b && b.hechos < b.total;
  });
  protected readonly porcentaje = computed(() => {
    const b = this.proceso_()?.resultado.busqueda;
    return b?.total ? Math.floor((100 * b.hechos) / b.total) : 0;
  });
  /** Lo que va encontrando, por clasificación. */
  protected readonly cifras = computed(() => {
    const r = this.proceso_()?.resultado;
    if (!r?.corregidos) return null;
    const cuantos = (en: string) => r.corregidos!.filter((c) => c.en === en).length;
    return [
      { texto: 'locales (1)', n: cuantos('IB'), mal: false },
      { texto: 'convenio CM (2)', n: cuantos('CM'), mal: false },
      { texto: 'simplificado RS (2)', n: cuantos('RS'), mal: false },
      { texto: 'no inscriptos (4)', n: cuantos('NI'), mal: false },
      { texto: 'sin resolver', n: r.sin_resolver?.length ?? 0, mal: true },
    ];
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

  protected pedir(deNuevo: boolean) {
    this.pedido.set(deNuevo);
    this.confirmar.set(true);
  }

  protected async lanzar(aunqueHayaDdjj = false) {
    this.lanzando.set(true);
    if (await this.s.consultarAgip(aunqueHayaDdjj, this.deNuevo())) this.proceso.seguir();
    this.lanzando.set(false);
  }
}
