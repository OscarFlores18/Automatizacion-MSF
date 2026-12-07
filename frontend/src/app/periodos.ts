import { CurrencyPipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Alerta } from './alerta';
import { Api, Resumen, explicar, nombrePeriodo, nombresMeses } from './api';
import { CuentaAgip } from './cuenta';
import { Encabezado } from './encabezado';

@Component({
  imports: [Alerta, CuentaAgip, CurrencyPipe, Encabezado, FormsModule, RouterLink],
  template: `
    <app-encabezado titulo="Períodos" bajada="Cada mes que se presenta en e-ARCIBA: cómo viene y qué le falta." />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <div class="cl-grilla">
      <section class="mf-panel min-w-0" aria-labelledby="t-lista" data-tour="lista-periodos">
        <div class="mf-panel-titulo">
          <h2 id="t-lista">Listado</h2>
          @if (lista(); as periodos) { <span class="mf-sub">{{ periodos.length }} {{ periodos.length === 1 ? 'período' : 'períodos' }}</span> }
        </div>
        @if (lista(); as periodos) {
          @if (periodos.length) {
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead>
                  <tr><th>Período</th><th class="num">Operaciones</th><th class="num">Notas de crédito</th><th class="num">Estimado</th><th>Estado</th><th><span class="sr-only">Acciones</span></th></tr>
                </thead>
                <tbody>
                  @for (p of periodos; track p.id) {
                    <tr class="mf-fila" (click)="abrir(p.id)">
                      <td class="font-semibold">{{ nombre(p.id) }}</td>
                      <td class="num">{{ p.operaciones || '—' }}</td>
                      <td class="num">{{ p.notas || '—' }}</td>
                      <td class="num">{{ vacio(p) ? '—' : (p.totales.estimado | currency: 'ARS' : '$ ') }}</td>
                      <td>
                        @if (vacio(p)) { <span class="mf-badge">Sin archivos</span> }
                        @else if (p.impedimento) { <span class="mf-badge mf-badge-aviso" [title]="p.impedimento">Con pendientes</span> }
                        @else { <span class="mf-badge mf-badge-ok">Listo para generar</span> }
                      </td>
                      <td class="num">
                        <a class="mf-btn mf-btn-suave mf-btn-chico" [routerLink]="['/periodo', p.id]" (click)="$event.stopPropagation()" [attr.aria-label]="(vacio(p) ? 'Cargar archivos de ' : 'Abrir ') + nombre(p.id)">{{ vacio(p) ? 'Cargar' : 'Abrir' }}</a>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <div class="cf-vacio">
              <strong>Todavía no hay períodos</strong>
              <ol>
                <li>Creá el mes que vas a presentar.</li>
                <li>Cargá los TXT de percepciones, retenciones y notas de crédito.</li>
                <li>Revisá lo que falta y generá los archivos para AGIP.</li>
              </ol>
            </div>
          }
        } @else if (!error().length) {
          <p class="mf-vacio">Cargando…</p>
        }
      </section>

      <aside class="flex flex-col gap-4">
        <form class="mf-panel flex flex-col gap-3" aria-labelledby="t-nuevo" data-tour="nuevo-periodo" (ngSubmit)="crear()">
          <div>
            <h2 id="t-nuevo" class="m-0 text-lg font-bold">Nuevo período</h2>
            <p class="mf-sub m-0 mt-1">Viene puesto el último mes cerrado.</p>
          </div>
          <div class="grid grid-cols-[1fr_6.5rem] gap-3">
            <label class="mf-campo"><span>Mes</span>
              <select class="mf-select" name="mes" [(ngModel)]="mes">
                @for (m of meses; track m) {
                  <option [ngValue]="$index + 1" [disabled]="anio === anioMax && $index + 1 > mesMax">{{ m }}</option>
                }
              </select>
            </label>
            <label class="mf-campo"><span>Año</span>
              <input class="mf-input" type="number" name="anio" min="2022" [max]="anioMax" [(ngModel)]="anio" />
            </label>
          </div>
          <button class="mf-btn w-full">+ Crear período</button>
        </form>
        <app-cuenta-agip />
      </aside>
    </div>
  `,
})
export class Periodos {
  private api = inject(Api);
  private router = inject(Router);
  meses = nombresMeses;
  nombre = nombrePeriodo;
  lista = signal<Resumen[] | null>(null);
  error = signal<string[]>([]);
  private hoy = new Date();
  readonly anioMax = this.hoy.getFullYear();
  readonly mesMax = this.hoy.getMonth() + 1;
  // Se liquida el mes que ya cerró.
  private cerrado = new Date(this.anioMax, this.mesMax - 2, 1);
  mes = this.cerrado.getMonth() + 1;
  anio = this.cerrado.getFullYear();

  constructor() {
    this.api.get<Resumen[]>('periodos').then((p) => this.lista.set(p), (e) => this.error.set(explicar(e)));
  }

  vacio(p: Resumen) {
    return !p.operaciones && !p.notas;
  }

  abrir(id: string) {
    void this.router.navigate(['/periodo', id]);
  }

  async crear() {
    this.error.set([]);
    if (this.anio > this.anioMax || (this.anio === this.anioMax && this.mes > this.mesMax)) {
      const masNuevo = nombrePeriodo(`${this.anioMax}-${String(this.mesMax).padStart(2, '0')}`);
      this.error.set([`No se puede crear un período futuro. El mes más nuevo es ${masNuevo}.`]);
      return;
    }
    try {
      const { id } = await this.api.post<{ id: string }>('periodos', { mes: this.mes, anio: this.anio });
      await this.router.navigate(['/periodo', id]);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
