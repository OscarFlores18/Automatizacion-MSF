import { Component, inject } from '@angular/core';
import { Credencial } from '../../shared/models/modelos';
import { EstadoConfiguracion } from './configuracion';
import { CredencialPanel } from './credencial';

/** Configuración › Credenciales: una fila por sitio en el que entran los bots. */
@Component({
  imports: [CredencialPanel],
  template: `
    <section aria-label="Credenciales" class="flex flex-col gap-3" data-tour="credenciales">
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
