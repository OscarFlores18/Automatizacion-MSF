import { Component, input } from '@angular/core';

/**
 * El título de cada pantalla: nombre, una línea que explica para qué sirve y, a la
 * derecha, las acciones (<ng-content>).
 */
@Component({
  selector: 'app-encabezado',
  host: { class: 'pg-cabecera' },
  template: `
    <div class="min-w-0">
      <h1>{{ titulo() }}</h1>
      @if (bajada()) { <p>{{ bajada() }}</p> }
    </div>
    <div class="pg-acciones"><ng-content /></div>
  `,
})
export class Encabezado {
  readonly titulo = input.required<string>();
  readonly bajada = input('');
}
