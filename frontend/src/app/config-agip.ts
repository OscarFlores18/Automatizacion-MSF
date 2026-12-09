import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Alerta } from './alerta';
import { Api, explicar } from './api';
import { EstadoConfiguracion } from './configuracion';
import { CuitPipe } from './cuit.pipe';
import { ProcesoService } from './proceso.service';
import { ToastService } from './toast';

interface Ajustes {
  pausa_agip_s: number;
  representado: string;
}

interface Representado {
  cuit: string;
  nombre: string;
}

/** Configuración › AGIP y bots: por quién operan, la pausa y los bots (que solo leen). */
@Component({
  imports: [Alerta, CuitPipe, DatePipe, FormsModule, RouterLink],
  styles: `
    .ag-bots { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; }
    .ag-bot { display: flex; flex-direction: column; gap: 8px; padding: 14px; border: 1px solid var(--color-borde); border-radius: 12px; background: #fff; }
    .ag-bot .ag-titulo { margin: 0; color: var(--color-texto); font-size: 0.98rem; font-weight: 700; letter-spacing: 0; text-transform: none; }
    .ag-form { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 12px; }
    @media (max-width: 640px) { .ag-form { grid-template-columns: minmax(0, 1fr); } }
  `,
  template: `
    <div class="flex flex-col gap-4">
      @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

      <form class="mf-panel mf-panel-acento flex flex-col gap-3" aria-labelledby="t-entrada" data-tour="ajustes" (ngSubmit)="guardar()">
        <div>
          <h2 id="t-entrada" class="m-0 text-lg font-bold">Cómo entran a AGIP</h2>
          <p class="mf-sub m-0 mt-1">La cuenta miBA es de una persona: acá se elige la empresa por la que operan los bots.</p>
        </div>
        <div class="ag-form">
          <label class="mf-campo"><span>Representa a</span>
            <select class="mf-input" name="representado" [(ngModel)]="representado">
              @if (!enLista()) { <option [value]="representado">{{ nombreElegido() }}</option> }
              @for (o of representados(); track o.cuit) {
                <option [value]="o.cuit">{{ o.nombre }} ({{ o.cuit | cuit }})</option>
              }
            </select>
          </label>
          <label class="mf-campo" title="Cuánto espera el bot entre un CUIT y el siguiente, para no saturar AGIP"><span>Pausa (segundos)</span>
            <input class="mf-input" type="number" name="pausa" min="0.5" max="60" step="0.5" [(ngModel)]="pausa" required />
          </label>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <p class="mf-sub m-0">
            @if (representados().length) {
              Las opciones son las de tu cuenta miBA, leídas por el bot el {{ representadosLeidos() | date: 'dd/MM/yyyy HH:mm' }}.
            } @else {
              Las demás opciones aparecen después de la primera corrida de un bot.
            }
          </p>
          <button class="mf-btn" [disabled]="guardando()">Guardar</button>
        </div>
      </form>

      <section class="mf-panel flex flex-col gap-3" aria-labelledby="t-bots" data-tour="bots">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 id="t-bots" class="m-0 text-lg font-bold">Bots</h2>
            <p class="mf-sub m-0 mt-1">Abren Chrome en esta PC y entran con la cuenta miBA. Si piden un captcha o un código, lo resolvés vos en esa ventana.</p>
          </div>
          <span class="mf-badge mf-badge-ok" title="No crean, no importan ni presentan nada">Solo leen</span>
        </div>

        @if (!agipCargada()) {
          <app-alerta nivel="aviso" [mensajes]="['Falta la cuenta de AGIP. Cargala en Credenciales para usar los bots.']" />
        }

        <div class="ag-bots">
          <div class="ag-bot">
            <h3 class="ag-titulo">Probar ingreso</h3>
            <p class="mf-sub m-0 flex-1">Entra con la cuenta, elige la empresa y guarda una captura de dónde llega.</p>
            <button type="button" class="mf-btn mf-btn-suave self-start" [disabled]="!!motivo()" [title]="motivo()" (click)="correr('probar')">Probar ingreso</button>
          </div>
          <div class="ag-bot">
            <h3 class="ag-titulo">Consultar e-ARCIBA</h3>
            <p class="mf-sub m-0 flex-1">Lee el estado y los totales de cada DDJJ para compararlos en cada período. No toca nada en e-ARCIBA.</p>
            <button type="button" class="mf-btn self-start" [disabled]="!!motivo()" [title]="motivo()" (click)="correr('earciba')">Consultar e-ARCIBA</button>
          </div>
        </div>

        @if (bot(); as p) {
          <div class="flex flex-col gap-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="m-0 flex flex-wrap items-center gap-2 text-sm">
                <strong>{{ p.titulo }}</strong>
                @if (p.estado === 'corriendo') {
                  <span class="mf-badge mf-badge-acento">Corriendo · paso {{ p.actual }} de {{ p.total }}</span>
                } @else {
                  <span class="mf-badge" [class]="'mf-badge ' + (p.estado === 'terminado' ? 'mf-badge-ok' : p.estado === 'error' ? 'mf-badge-error' : 'mf-badge-aviso')">{{ estados[p.estado] ?? p.estado }}</span>
                  <span class="mf-tenue">{{ p.fin ?? p.inicio | date: 'dd/MM/yyyy HH:mm' }}</span>
                }
              </p>
              @if (p.estado === 'corriendo') {
                <button type="button" class="mf-btn mf-btn-peligro mf-btn-chico" [disabled]="p.cancelar_pedido" (click)="proceso.cancelar()">{{ p.cancelar_pedido ? 'Cancelando…' : 'Cancelar' }}</button>
              }
            </div>
            @if (p.estado === 'corriendo') {
              <div class="pr-barra" role="progressbar" aria-label="Avance del bot" [attr.aria-valuenow]="p.actual" aria-valuemin="0" [attr.aria-valuemax]="p.total">
                <span [style.width.%]="p.total ? (p.actual / p.total) * 100 : 4"></span>
              </div>
            }
            <ol class="pr-registro" aria-label="Registro del bot" aria-live="polite">
              @for (l of p.registro.slice(-8); track $index) {
                <li [attr.data-nivel]="l.nivel"><time>{{ l.hora | date: 'HH:mm:ss' }}</time> {{ l.texto }}</li>
              }
            </ol>
            @if (p.titulo === 'Consultar e-ARCIBA' && p.estado === 'terminado') {
              <p class="mf-sub m-0">Mirá la comparación en el recuadro «En e-ARCIBA» de cada <a routerLink="/">período</a>.</p>
            }
          </div>
        } @else {
          <p class="mf-vacio m-0">Todavía no corrió ningún bot.</p>
        }
      </section>
    </div>
  `,
})
export class ConfigAgip {
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);
  private readonly estado = inject(EstadoConfiguracion);
  protected readonly proceso = inject(ProcesoService);
  protected readonly error = signal<string[]>([]);
  protected readonly guardando = signal(false);
  protected readonly representados = signal<Representado[]>([]);
  protected readonly representadosLeidos = signal<string | null>(null);
  protected readonly estados: Record<string, string> = { terminado: 'Terminó bien', error: 'Con error', cancelado: 'Cancelado', cortado: 'Cortado' };
  protected pausa = 3;
  protected representado = '';

  protected readonly agipCargada = computed(() => !!this.estado.credenciales()?.find((c) => c.sistema === 'agip')?.tiene_clave);
  protected readonly motivo = computed(() =>
    !this.agipCargada() ? 'Primero cargá la cuenta de AGIP en Credenciales' : this.proceso.corriendo() ? 'Hay otro proceso corriendo' : '',
  );
  /** El bot que corre ahora o, si no, el último que corrió. */
  protected readonly bot = computed(() => {
    const p = this.proceso.actual();
    return p?.periodo === 'general' ? p : this.estado.ultimoBot();
  });

  constructor() {
    Promise.all([
      this.api.get<{ actualizado: string | null; opciones: Representado[] }>('representados'),
      this.api.get<Ajustes>('ajustes'),
    ]).then(([r, a]) => {
      this.representados.set(r.opciones);
      this.representadosLeidos.set(r.actualizado);
      this.pausa = a.pausa_agip_s;
      // Guardado por nombre (p. ej. el predeterminado): se muestra la opción de la lista que le corresponde.
      const porNombre = r.opciones.filter((o) => o.nombre.toLowerCase().includes(a.representado.toLowerCase()));
      this.representado = !/^\d{11}$/.test(a.representado) && porNombre.length === 1 ? porNombre[0].cuit : a.representado;
    }, (e) => this.error.set(explicar(e)));
  }

  protected enLista() {
    return this.representados().some((o) => o.cuit === this.representado);
  }

  /** El elegido cuando todavía no está en la lista (p. ej. el predeterminado, guardado por nombre). */
  protected nombreElegido() {
    const n = this.representado.trim();
    return /san fernando/i.test(n) ? 'Materiales San Fernando (predeterminado)' : n || 'Sin elegir';
  }

  protected async correr(bot: 'probar' | 'earciba') {
    try {
      await (bot === 'probar' ? this.proceso.probarAgip() : this.proceso.consultarEarciba());
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected async guardar() {
    this.guardando.set(true);
    try {
      const a = await this.api.put<Ajustes>('ajustes', { pausa_agip_s: this.pausa, representado: this.representado });
      this.pausa = a.pausa_agip_s;
      this.error.set([]);
      const elegido = this.representados().find((o) => o.cuit === a.representado)?.nombre ?? this.nombreElegido();
      this.toast.ok('Ajustes guardados', `Los bots operan por ${elegido}.`);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.guardando.set(false);
    }
  }
}
