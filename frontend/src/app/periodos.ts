import { CurrencyPipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Api, Resumen, explicar, nombrePeriodo, nombresMeses } from './api';

@Component({
  imports: [CurrencyPipe, FormsModule, RouterLink],
  template: `
    <h1 class="mb-4">Períodos</h1>

    <form class="panel mb-5 flex flex-wrap items-end gap-3" (ngSubmit)="crear()">
      <label class="grid gap-1">Mes
        <select class="campo" name="mes" [(ngModel)]="mes">
          @for (m of meses; track m) { <option [ngValue]="$index + 1">{{ m }}</option> }
        </select>
      </label>
      <label class="grid gap-1">Año
        <input class="campo w-28" type="number" name="anio" min="2022" max="2100" [(ngModel)]="anio" />
      </label>
      <button class="btn btn-principal">Crear período</button>
    </form>

    @if (error().length) { <p class="mensaje error mb-5" role="alert">{{ error()[0] }}</p> }

    @if (lista(); as periodos) {
      @if (periodos.length) {
        <div class="panel overflow-x-auto">
          <table class="tabla">
            <thead>
              <tr><th>Período</th><th class="num">Operaciones</th><th class="num">Notas de crédito</th><th class="num">Estimado</th><th>Estado</th></tr>
            </thead>
            <tbody>
              @for (p of periodos; track p.id) {
                <tr>
                  <td><a class="link" [routerLink]="['/periodo', p.id]">{{ nombre(p.id) }}</a></td>
                  <td class="num">{{ p.operaciones }}</td>
                  <td class="num">{{ p.notas }}</td>
                  <td class="num">{{ p.totales.estimado | currency: 'ARS' : '$ ' }}</td>
                  <td>
                    @if (p.impedimento) { <span class="etiqueta aviso">{{ p.impedimento }}</span> }
                    @else { <span class="etiqueta ok">Listo para generar</span> }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <p class="text-tenue">Todavía no hay períodos. Creá el primero arriba para cargar los TXT.</p>
      }
    } @else if (!error().length) {
      <p class="text-tenue">Cargando…</p>
    }
  `,
})
export class Periodos {
  private api = inject(Api);
  private router = inject(Router);
  meses = nombresMeses;
  nombre = nombrePeriodo;
  lista = signal<Resumen[] | null>(null);
  error = signal<string[]>([]);
  // Se liquida el mes que ya cerró.
  private cerrado = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1);
  mes = this.cerrado.getMonth() + 1;
  anio = this.cerrado.getFullYear();

  constructor() {
    this.api.get<Resumen[]>('periodos').then((p) => this.lista.set(p), (e) => this.error.set(explicar(e)));
  }

  async crear() {
    try {
      const { id } = await this.api.post<{ id: string }>('periodos', { mes: this.mes, anio: this.anio });
      await this.router.navigate(['/periodo', id]);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
