import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { Api, Contribuyente, Pagina, explicar, paginaVacia } from './api';
import { Paginador } from './paginador';

@Component({
  imports: [DatePipe, FormsModule, Paginador],
  template: `
    <h1>Contribuyentes</h1>
    <p class="mb-4 text-tenue">
      Verificá cada CUIT en AGIP y guardalo acá. Lo guardado se usa en todos los períodos y reemplaza lo que diga el TXT.
    </p>

    <form class="mb-4 flex flex-wrap items-end gap-3" (ngSubmit)="cargar(1)">
      <label class="grid gap-1">Buscar
        <input class="campo w-72" name="buscar" placeholder="CUIT o razón social" [(ngModel)]="buscar" />
      </label>
      <label class="grid gap-1">Mostrar
        <select class="campo" name="filtro" [(ngModel)]="filtro" (ngModelChange)="cargar(1)">
          <option value="todos">Todos</option>
          <option value="incompletos">Con datos faltantes</option>
          <option value="sin_verificar">Sin verificar</option>
        </select>
      </label>
      <button class="btn">Buscar</button>
    </form>

    @if (error().length) { <p class="mensaje error mb-4" role="alert">{{ error()[0] }}</p> }

    <div class="panel overflow-x-auto">
      <table class="tabla">
        <thead><tr><th>CUIT</th><th>Razón social</th><th>Situación IB</th><th>N.º de inscripción</th><th>Verificado</th><th></th></tr></thead>
        <tbody>
          @for (c of datos().filas; track c.documento) {
            <tr>
              <td class="font-mono">{{ c.documento }}</td>
              <td>{{ c.razon_social }}</td>
              @if (editando() === c.documento) {
                <td>
                  <select class="campo" aria-label="Situación IB" [(ngModel)]="situacion">
                    @for (s of situaciones; track s.codigo) { <option [value]="s.codigo">{{ s.codigo }} · {{ s.nombre }}</option> }
                  </select>
                </td>
                <td>
                  @if (situacion === '1') {
                    <input class="campo w-40 font-mono" aria-label="Número de inscripción" placeholder="10 dígitos" [(ngModel)]="inscripcion" (keydown.enter)="guardar(c)" />
                  } @else {
                    <span class="text-tenue">{{ situacion === '4' ? 'Va en ceros' : 'Va el CUIT' }}</span>
                  }
                </td>
                <td></td>
                <td class="whitespace-nowrap">
                  <button class="btn btn-principal" (click)="guardar(c)">Guardar</button>
                  <button class="btn ml-2" (click)="editando.set(null)">Cancelar</button>
                </td>
              } @else {
                <td>
                  @if (c.situacion) { {{ c.situacion }} · {{ nombreSituacion(c.situacion) }} }
                  @else { <span class="etiqueta error">Falta</span> }
                </td>
                <td class="font-mono">
                  @if (c.inscripcion) { {{ c.inscripcion }} } @else { <span class="etiqueta error font-sans">Falta</span> }
                </td>
                <td>
                  @if (c.verificado) { {{ c.verificado | date: 'dd/MM/yyyy' }} } @else { <span class="etiqueta aviso">No</span> }
                </td>
                <td><button class="link" (click)="editar(c)">{{ c.verificado ? 'Cambiar' : 'Verificar' }}</button></td>
              }
            </tr>
          } @empty {
            <tr><td colspan="6" class="text-tenue">No hay contribuyentes para mostrar. Aparecen solos al cargar el TXT de percepciones y retenciones.</td></tr>
          }
        </tbody>
      </table>
      <app-paginador [total]="datos().total" [porPagina]="datos().por_pagina" [pagina]="pagina()" (cambiar)="cargar($event)" />
    </div>
  `,
})
export class Contribuyentes {
  private api = inject(Api);
  situaciones = [
    { codigo: '1', nombre: 'Local' },
    { codigo: '2', nombre: 'Convenio Multilateral' },
    { codigo: '4', nombre: 'No inscripto' },
  ];
  datos = signal<Pagina<Contribuyente>>(paginaVacia);
  pagina = signal(1);
  editando = signal<string | null>(null);
  error = signal<string[]>([]);
  buscar = '';
  filtro = inject(ActivatedRoute).snapshot.queryParamMap.get('filtro') ?? 'todos';
  situacion = '';
  inscripcion = '';

  constructor() {
    this.cargar(1);
  }

  nombreSituacion(codigo: string) {
    return this.situaciones.find((s) => s.codigo === codigo)?.nombre ?? 'Régimen Simplificado (hasta 2019)';
  }

  async cargar(pagina: number) {
    try {
      this.datos.set(await this.api.get('contribuyentes', { pagina, filtro: this.filtro, buscar: this.buscar }));
      this.pagina.set(pagina);
      this.editando.set(null);
      this.error.set([]);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  editar(c: Contribuyente) {
    this.situacion = c.situacion && c.situacion !== '5' ? c.situacion : '1';
    this.inscripcion = c.situacion === '1' ? (c.inscripcion ?? '') : '';
    this.error.set([]);
    this.editando.set(c.documento);
  }

  async guardar(c: Contribuyente) {
    try {
      const guardado = await this.api.put<Contribuyente>(`contribuyentes/${c.documento}`, {
        situacion: this.situacion,
        inscripcion: this.inscripcion || null,
      });
      // Se actualiza la fila sin recargar, para no perder el lugar en la lista.
      this.datos.update((d) => ({ ...d, filas: d.filas.map((x) => (x.documento === c.documento ? guardado : x)) }));
      this.editando.set(null);
      this.error.set([]);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
