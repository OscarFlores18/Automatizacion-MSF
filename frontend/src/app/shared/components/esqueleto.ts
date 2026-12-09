import { Component, computed, input } from '@angular/core';

/** Lugar reservado mientras cargan los datos: filas grises con un pulso suave. */
@Component({
  selector: 'app-esqueleto',
  host: { class: 'flex flex-col gap-2', role: 'status', 'aria-label': 'Cargando' },
  template: `
    @for (f of filas(); track f) {
      <span class="sk" [style.height.px]="alto()" [style.width.%]="f % 3 === 2 ? 70 : 100"></span>
    }
    <span class="sr-only">Cargando…</span>
  `,
})
export class Esqueleto {
  readonly cantidad = input(4);
  readonly alto = input(18);
  protected readonly filas = computed(() => Array.from({ length: this.cantidad() }, (_, i) => i));
}
