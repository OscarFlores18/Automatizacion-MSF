import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icono } from './icono';

/** Pantalla o tabla sin datos: dice por qué y qué hacer, nunca queda en blanco. */
@Component({
  selector: 'app-vacio',
  imports: [Icono, RouterLink],
  host: { class: 'flex flex-col items-center gap-2 px-4 py-10 text-center' },
  template: `
    <span class="grid h-12 w-12 place-items-center rounded-full bg-[var(--color-panel-alt)] text-[var(--color-tenue)]">
      <app-icono [nombre]="icono()" [tamano]="22" />
    </span>
    <strong class="text-base">{{ titulo() }}</strong>
    @if (texto()) { <p class="mf-sub m-0 max-w-md">{{ texto() }}</p> }
    @if (accion() && ruta()) {
      <a class="mf-btn mf-btn-chico mt-2" [routerLink]="ruta()">{{ accion() }}</a>
    }
  `,
})
export class Vacio {
  readonly titulo = input.required<string>();
  readonly texto = input('');
  readonly icono = input('info');
  readonly accion = input('');
  readonly ruta = input('');
}
