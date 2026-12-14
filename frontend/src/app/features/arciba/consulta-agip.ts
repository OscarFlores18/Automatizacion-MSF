import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ProcesoService } from '../../core/services/proceso.service';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { ArcibaService } from './arciba.service';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** El bot que busca en AGIP, CUIT por CUIT, qué es cada 1 y lo corrige. Muestra el procedimiento en vivo.
 *  Al final elimina la DDJJ que agregó para consultar (nunca otra).
 *  Si el período ya tiene una DDJJ, pregunta antes de agregar otra (queda como rectificativa). */
@Component({
  selector: 'app-arciba-consulta-agip',
  imports: [ConfirmModal, CuitPipe, DecimalPipe],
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
    .ca-pantalla { border: 1px solid #c8ced8; border-radius: 8px; overflow: hidden; background: #fff; }
    .ca-barra { display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: #1b2f57; color: #fff; font-size: 0.8rem; }
    .ca-barra i { width: 9px; height: 9px; border-radius: 50%; background: rgba(255, 255, 255, 0.35); }
    .ca-cuerpo { padding: 14px; display: grid; gap: 8px; min-height: 120px; align-content: start; }
    .ca-reglas { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 6px; font-size: 0.8rem; }
    .ca-reglas div { padding: 6px 8px; border-radius: 6px; background: #f4f6f9; }
    .ca-registro { max-height: 220px; overflow: auto; margin: 0; padding: 10px 12px; border-radius: 8px; background: #0f1a2b; color: #d6e2f3; font-size: 0.8rem; line-height: 1.5; white-space: pre-wrap; }
    .ca-registro .aviso { color: #ffd38a; }
    .ca-registro .error { color: #ff9b9b; }
    .ca-registro .ok { color: #9fe3b6; }
    .ar-aviso { padding: 10px 12px; border-radius: 8px; border-left: 4px solid var(--color-aviso, #d97706); background: #fff8eb; font-size: 0.86rem; }
    .ca-barra-avance { height: 6px; border-radius: 3px; background: #e5e9f0; overflow: hidden; }
    .ca-barra-avance div { height: 100%; background: var(--color-marino); transition: width 0.3s ease; }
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
          <div class="ca-pantalla" aria-live="polite">
            <div class="ca-barra"><i></i><i></i><i></i><span>e-ARCIBA · {{ proceso_()?.paso || 'sin abrir' }}</span></div>
            <div class="ca-cuerpo">
              @if (proceso_(); as p) {
                @if (enCuit()) {
                  <p class="m-0"><b>{{ p.paso }}</b></p>
                  <div class="ca-barra-avance" aria-hidden="true"><div [style.width.%]="avanceCuit()"></div></div>
                }
                @if (ultima(); as l) { <p class="m-0" [class.mf-tenue]="l.nivel === 'info'">{{ l.texto }}</p> }
                @if (!corriendo()) {
                  <p class="m-0"><b>{{ estados[p.estado] ?? p.estado }}.</b>
                    @if (p.resultado.corregidos) { {{ p.resultado.corregidos.length | number }} corregidos · {{ p.resultado.sin_resolver?.length ?? 0 | number }} sin resolver. }</p>
                }
              } @else {
                <p class="m-0 mf-tenue">Tocá «Buscar en AGIP» y acá vas a ver qué está haciendo el bot, paso por paso y CUIT por CUIT.</p>
              }
              <div class="ca-reglas">
                <div><b>IB</b> → queda 1, código = Nro. inscrip. IB a 11 cifras (101567004 → 00101567004)</div>
                <div><b>CM o RS</b> → pasa a 2, código = su CUIT</div>
                <div><b>No inscripto</b> → pasa a 4, código = 00000000000</div>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="mf-btn" [disabled]="!cuits() || proceso.corriendo() || lanzando()" (click)="confirmar.set(true)">Buscar en AGIP</button>
            <button type="button" class="mf-btn mf-btn-suave" [disabled]="proceso.corriendo() || lanzando()" (click)="lanzar(true)">Ensayo (entra y no toca nada)</button>
            @if (corriendo()) { <button type="button" class="mf-btn mf-btn-suave" (click)="proceso.cancelar()">Detener (igual elimina la DDJJ que agregó)</button> }
          </div>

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
            <pre class="ca-registro" aria-label="Registro del bot">@for (l of p.registro.slice(-40); track $index) {<span [class]="l.nivel">{{ l.hora.slice(11, 19) }}  {{ l.texto }}</span>
}</pre>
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

    <app-confirm-modal [(abierto)]="confirmar" titulo="¿Buscar los CUIT en AGIP?" textoConfirmar="Buscar en AGIP" (confirmado)="lanzar(false)">
      El bot va a agregar una DDJJ de {{ mes() }} con carga manual en e-ARCIBA, buscar {{ cuits() | number }} CUIT y corregir lo que encuentre.
      Al terminar elimina esa DDJJ nueva. No presenta nada.
    </app-confirm-modal>

    <app-confirm-modal [(abierto)]="confirmarIgual" titulo="¿Consultar igual?" textoConfirmar="Consultar igual" (confirmado)="lanzar(false, true)">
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
  protected readonly estados: Record<string, string> = {
    corriendo: 'En curso', terminado: 'Terminado', con_pendientes: 'Terminado con pendientes', error: 'Frenó', cancelado: 'Detenido', cortado: 'Cortado',
  };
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
  protected readonly enCuit = computed(() => this.corriendo() && /de los 1:/.test(this.proceso_()?.paso ?? ''));
  protected readonly avanceCuit = computed(() => {
    const m = (this.proceso_()?.paso ?? '').match(/(\d+) de (\d+)/);
    return m ? (100 * Number(m[1])) / Number(m[2]) : 0;
  });
  /** El bot frenó porque el período ya tiene una DDJJ: se pregunta si consultar igual. */
  protected readonly yaHayDdjj = computed(() => {
    const p = this.proceso_();
    if (p?.estado !== 'error') return null;
    const l = [...p.registro].reverse().find((x) => x.nivel === 'error');
    return l && l.texto.startsWith('Ya hay una DDJJ') ? l.texto.split(' Para consultar')[0] : null;
  });
  protected readonly ultima = computed(() => this.proceso_()?.registro.at(-1) ?? null);

  constructor() {
    // Cuando el bot termina, se vuelve a pedir todo: el TXT final ya tiene las correcciones.
    let antes = false;
    effect(() => {
      const ahora = this.corriendo();
      if (antes && !ahora) untracked(() => void this.s.cambiar(async () => undefined));
      antes = ahora;
    });
  }

  protected async lanzar(ensayo: boolean, aunqueHayaDdjj = false) {
    this.lanzando.set(true);
    if (await this.s.consultarAgip(ensayo, aunqueHayaDdjj)) this.proceso.seguir();
    this.lanzando.set(false);
  }
}
