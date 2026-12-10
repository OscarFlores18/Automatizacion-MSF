import { Component, computed, input, signal } from '@angular/core';

let siguiente = 0;

/**
 * Panel con título que se oculta y se muestra (para no llenar la pantalla). Con `clave`, se
 * acuerda de cómo lo dejó la persona. `resumen` se ve siempre, también con el panel cerrado.
 * Lo que va en la cabecera a la derecha se pasa con el atributo `acciones`.
 */
@Component({
  selector: 'app-plegable',
  host: { class: 'mf-panel block min-w-0' },
  styles: `
    .pl-cabeza { flex-wrap: wrap; }
    .pl-cabeza.cerrado { margin-bottom: 0; }
    .pl-boton { display: inline-flex; align-items: center; gap: 8px; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; text-align: left; }
    .pl-boton:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 3px; border-radius: 4px; }
    .pl-flecha { width: 18px; height: 18px; color: var(--color-tenue); transition: transform 0.15s; transform: rotate(-90deg); }
    .pl-flecha.abierta { transform: none; }
    .pl-resumen { font-size: 0.8rem; font-weight: 600; color: var(--color-tenue); }
    .pl-ver { margin-left: auto; border: 0; background: none; color: var(--color-acento-texto, var(--color-acento)); font-size: 0.8rem; font-weight: 600; cursor: pointer; }
  `,
  template: `
    <div class="mf-panel-titulo pl-cabeza" [class.cerrado]="cerrado()">
      <h2 [id]="id + '-t'">
        <button type="button" class="pl-boton" [attr.aria-expanded]="!cerrado()" [attr.aria-controls]="id" (click)="alternar()">
          <svg class="pl-flecha" [class.abierta]="!cerrado()" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          {{ titulo() }}
        </button>
      </h2>
      @if (resumen()) { <span class="pl-resumen">{{ resumen() }}</span> }
      @if (!cerrado() && sub()) { <span class="mf-sub">{{ sub() }}</span> }
      <span class="ml-auto flex flex-wrap items-center gap-2" [hidden]="cerrado()"><ng-content select="[acciones]" /></span>
      @if (cerrado()) { <button type="button" class="pl-ver" (click)="alternar()">Mostrar</button> }
    </div>
    <div [id]="id" role="region" [attr.aria-labelledby]="id + '-t'" [hidden]="cerrado()"><ng-content /></div>
  `,
})
export class Plegable {
  readonly titulo = input.required<string>();
  readonly sub = input('');
  readonly resumen = input('');
  /** Para acordarse de si estaba abierto o cerrado (en este navegador). */
  readonly clave = input('');
  /** Cómo arranca si la persona nunca lo tocó. */
  readonly cerradoAlEmpezar = input(false);

  protected readonly id = `plegable-${++siguiente}`;
  private readonly tocado = signal<boolean | null>(null);
  protected readonly cerrado = computed(() => {
    const t = this.tocado();
    if (t !== null) return t;
    const guardado = this.clave() ? localStorage.getItem(`plegable:${this.clave()}`) : null;
    return guardado === null ? this.cerradoAlEmpezar() : guardado === '1';
  });

  protected alternar(): void {
    const nuevo = !this.cerrado();
    this.tocado.set(nuevo);
    if (this.clave()) localStorage.setItem(`plegable:${this.clave()}`, nuevo ? '1' : '0');
  }
}
