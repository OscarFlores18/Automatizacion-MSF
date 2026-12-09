import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { explicar } from '../../core/services/api';
import { ConfiguracionService } from '../../core/services/arciba.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { Esqueleto } from '../../shared/components/esqueleto';

/** Configuración › Navegador: si Chrome se ve mientras trabaja el bot. */
@Component({
  imports: [Alerta, Esqueleto, FormsModule],
  template: `
    @if (error().length) { <div class="mb-3"><app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /></div> }
    <section class="mf-panel flex flex-col gap-4" aria-labelledby="t-nav">
      <div>
        <h2 id="t-nav" class="m-0 text-lg font-bold">Navegador</h2>
        <p class="mf-sub m-0 mt-1">Los bots usan Google Chrome instalado en esta PC, con un perfil propio separado del tuyo.</p>
      </div>
      @if (oculto() === null) {
        <app-esqueleto [cantidad]="2" />
      } @else {
        <label class="mf-check items-start">
          <input type="checkbox" class="mt-1" [ngModel]="oculto()" (ngModelChange)="guardar($event)" [disabled]="guardando()" />
          <span>Trabajar con el navegador oculto
            <small class="mf-tenue block">Más cómodo, pero si AGIP pide un captcha o un código no lo vas a ver y el bot va a frenar con un error. Recomendado: dejarlo visible.</small>
          </span>
        </label>
      }
      <dl class="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt class="mf-tenue">Capturas</dt><dd class="m-0">Se guarda una en cada pantalla importante (las ves en Automatización).</dd>
        <dt class="mf-tenue">Reintentos</dt><dd class="m-0">Ninguno automático: si algo falla, el bot frena y muestra el error.</dd>
      </dl>
    </section>
  `,
})
export class ConfigNavegador {
  private readonly config = inject(ConfiguracionService);
  private readonly toast = inject(ToastService);
  protected readonly error = signal<string[]>([]);
  protected readonly oculto = signal<boolean | null>(null);
  protected readonly guardando = signal(false);

  constructor() {
    this.config.ajustes().then((a) => this.oculto.set(a.navegador_oculto), (e) => this.error.set(explicar(e)));
  }

  protected async guardar(valor: boolean) {
    this.guardando.set(true);
    try {
      const a = await this.config.guardarAjustes({ navegador_oculto: valor });
      this.oculto.set(a.navegador_oculto);
      this.toast.ok('Guardado', a.navegador_oculto ? 'El navegador va a trabajar oculto.' : 'El navegador se va a ver mientras trabaja.');
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.guardando.set(false);
    }
  }
}
