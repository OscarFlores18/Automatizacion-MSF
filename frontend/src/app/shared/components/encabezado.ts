import { Component, input } from '@angular/core';

/**
 * El título de cada pantalla: nombre, una línea que explica para qué sirve y, a la
 * derecha, las acciones (<ng-content>). Lo marcado con el atributo «junto» va pegado al título.
 */
@Component({
  selector: 'app-encabezado',
  host: { class: 'pg-cabecera' },
  template: `
    <div class="min-w-0">
      <div class="pg-titulo"><h1>{{ titulo() }}</h1><ng-content select="[junto]" /></div>
      @if (bajada()) { <p>{{ bajada() }}</p> }
    </div>
    <div class="pg-acciones"><ng-content /></div>
  `,
})
export class Encabezado {
  readonly titulo = input.required<string>();
  readonly bajada = input('');
}
