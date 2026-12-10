import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { explicar } from '../../core/services/api';
import { ConfiguracionService } from '../../core/services/arciba.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { Esqueleto } from '../../shared/components/esqueleto';
import { Representado } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';

/** Configuración › Automatización: por quién operan los bots, la pausa y si se compara por defecto. */
@Component({
  imports: [Alerta, CuitPipe, DatePipe, Esqueleto, FormsModule],
  template: `
    @if (error().length) { <div class="mb-3"><app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /></div> }
    @if (!cargado()) {
      <section class="mf-panel"><app-esqueleto [cantidad]="5" /></section>
    } @else {
      <form class="mf-panel flex flex-col gap-4" aria-labelledby="t-auto" data-tour="ajustes" (ngSubmit)="guardar()">
        <div>
          <h2 id="t-auto" class="m-0 text-lg font-bold">Preferencias de automatización</h2>
          <p class="mf-sub m-0 mt-1">La cuenta miBA es de una persona: acá se elige la empresa por la que operan los bots.</p>
        </div>
        <div class="grid gap-3 md:grid-cols-[2fr_1fr]">
          <label class="mf-campo"><span>Representa a</span>
            <select class="mf-select" name="representado" [(ngModel)]="representado">
              @if (!enLista()) { <option [value]="representado">{{ nombreElegido() }}</option> }
              @for (o of representados(); track o.cuit) { <option [value]="o.cuit">{{ o.nombre }} ({{ o.cuit | cuit }})</option> }
            </select>
          </label>
          <label class="mf-campo" title="Cuánto espera el bot entre un CUIT y el siguiente, para no saturar AGIP"><span>Pausa entre consultas (segundos)</span>
            <input class="mf-input" type="number" name="pausa" min="0.5" max="60" step="0.5" [(ngModel)]="pausa" required />
          </label>
        </div>
        <p class="mf-ayuda m-0">
          @if (representados().length) { Las opciones son las de tu cuenta miBA, leídas por el bot el {{ leidos() | date: 'dd/MM/yyyy HH:mm' }}. }
          @else { Las demás empresas aparecen después de la primera corrida de un bot. }
        </p>
        <label class="mf-campo md:max-w-xs" title="Va en el nombre del lote de retenciones: ER-CUIT-AAAAMMQ-6-LOTE1"><span>CUIT del agente en ARBA (retenciones)</span>
          <input class="mf-input mono" name="cuitArba" inputmode="numeric" [(ngModel)]="cuitArba" placeholder="30-70925053-8" />
        </label>
        <label class="mf-check items-start">
          <input type="checkbox" class="mt-1" name="comparar" [(ngModel)]="comparar" />
          <span>Comparar con e-ARCIBA en cada ejecución
            <small class="mf-tenue block">Viene tildado en Nueva ejecución. Solo lee la DDJJ del mes.</small>
          </span>
        </label>
        <div class="flex justify-end"><button class="mf-btn" [disabled]="guardando()">{{ guardando() ? 'Guardando…' : 'Guardar' }}</button></div>
      </form>
    }
  `,
})
export class ConfigAutomatizacion {
  private readonly config = inject(ConfiguracionService);
  private readonly toast = inject(ToastService);
  protected readonly error = signal<string[]>([]);
  protected readonly cargado = signal(false);
  protected readonly guardando = signal(false);
  protected readonly representados = signal<Representado[]>([]);
  protected readonly leidos = signal<string | null>(null);
  protected pausa = 3;
  protected representado = '';
  protected comparar = true;
  protected cuitArba = '';

  constructor() {
    Promise.all([this.config.representados(), this.config.ajustes()]).then(
      ([r, a]) => {
        this.representados.set(r.opciones);
        this.leidos.set(r.actualizado);
        this.pausa = a.pausa_agip_s;
        this.comparar = a.comparar_earciba;
        this.cuitArba = a.cuit_agente_arba;
        // Guardado por nombre (el predeterminado): se muestra la opción de la lista que le corresponde.
        const porNombre = r.opciones.filter((o) => o.nombre.toLowerCase().includes(a.representado.toLowerCase()));
        this.representado = !/^\d{11}$/.test(a.representado) && porNombre.length === 1 ? porNombre[0].cuit : a.representado;
        this.cargado.set(true);
      },
      (e) => this.error.set(explicar(e)),
    );
  }

  protected enLista() {
    return this.representados().some((o) => o.cuit === this.representado);
  }

  protected nombreElegido() {
    const n = this.representado.trim();
    return /san fernando/i.test(n) ? 'Materiales San Fernando (predeterminado)' : n || 'Sin elegir';
  }

  protected async guardar() {
    this.guardando.set(true);
    try {
      const a = await this.config.guardarAjustes({ pausa_agip_s: this.pausa, representado: this.representado, comparar_earciba: this.comparar, cuit_agente_arba: this.cuitArba });
      this.cuitArba = a.cuit_agente_arba;
      this.pausa = a.pausa_agip_s;
      this.error.set([]);
      const elegido = this.representados().find((o) => o.cuit === a.representado)?.nombre ?? this.nombreElegido();
      this.toast.ok('Preferencias guardadas', `Los bots operan por ${elegido}.`);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.guardando.set(false);
    }
  }
}
