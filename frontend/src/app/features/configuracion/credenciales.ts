import { Component, inject } from '@angular/core';
import { Credencial } from '../../shared/models/modelos';
import { EstadoConfiguracion } from './configuracion';
import { CredencialPanel } from './credencial';

/** Configuración › Credenciales: una fila por sitio en el que entran los bots. */
@Component({
  imports: [CredencialPanel],
  template: `
    <section aria-labelledby="t-credenciales" class="flex flex-col gap-3" data-tour="credenciales">
      <div class="mf-panel mf-panel-acento flex items-start gap-3">
        <span class="mt-0.5 text-[var(--color-acento)]" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" /><path d="M9 12l2 2 4-4" /></svg>
        </span>
        <div>
          <h2 id="t-credenciales" class="m-0 text-lg font-bold">Credenciales</h2>
          <p class="mf-sub m-0 mt-1">
            Las claves quedan en el Administrador de credenciales de Windows de esta PC, no en la base ni en los registros.
            La página solo sabe si están cargadas: nunca las muestra.
          </p>
        </div>
      </div>

      @if (estado.credenciales(); as lista) {
        @for (c of lista; track c.sistema) {
          <app-credencial [credencial]="c" (cambio)="actualizar($event)" />
        } @empty {
          <p class="mf-vacio">No se pudieron leer las credenciales. ¿Está prendido el backend?</p>
        }
      } @else {
        <p class="mf-vacio">Cargando…</p>
      }
    </section>
  `,
})
export class ConfigCredenciales {
  protected readonly estado = inject(EstadoConfiguracion);

  protected actualizar(c: Credencial) {
    this.estado.credenciales.update((lista) => lista?.map((x) => (x.sistema === c.sistema ? c : x)) ?? null);
  }
}
