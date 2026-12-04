import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, Nota, Pagina, Problema, Resumen, Salida, TipoArchivo, explicar, nombrePeriodo, paginaVacia } from './api';
import { Paginador } from './paginador';

@Component({
  imports: [CurrencyPipe, DatePipe, FormsModule, Paginador, RouterLink],
  template: `
    <h1 class="mb-4">{{ nombre(id()) }}</h1>

    @if (error().length) {
      <div class="mensaje error mb-5" role="alert">
        <p class="font-medium">{{ error()[0] }}</p>
        @for (d of error().slice(1); track $index) { <p class="text-sm">{{ d }}</p> }
      </div>
    }

    @if (resumen(); as r) {
      <section class="mb-5 grid gap-5 md:grid-cols-2">
        @for (a of archivos; track a.tipo) {
          <div class="panel">
            <h2>{{ a.titulo }}</h2>
            <p class="mb-3 text-tenue">
              @if (r.archivos[a.tipo]; as cargado) {
                {{ cargado.nombre }}, {{ a.tipo === 'RP' ? r.operaciones : r.notas }} líneas, cargado el {{ cargado.cargado | date: 'dd/MM HH:mm' }}
              } @else {
                TXT en formato AGIP, {{ a.largo }} caracteres por línea
              }
            </p>
            <label class="btn" [class.opacity-50]="ocupado()">
              {{ r.archivos[a.tipo] ? 'Reemplazar TXT' : 'Cargar TXT' }}
              <input type="file" accept=".txt" class="sr-only" [disabled]="ocupado()" (change)="subir(a.tipo, $event)" />
            </label>
            @if (a.tipo === 'NC' && r.archivos.NC) {
              <span class="ml-3 text-sm text-tenue">Al reemplazarlo se pierden las decisiones tomadas.</span>
            }
          </div>
        }
      </section>

      @if (r.operaciones || r.notas) {
        <section class="panel mb-5">
          <dl class="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-5">
            <div><dt class="text-tenue">Percepciones</dt><dd class="text-lg tabular-nums">{{ r.totales.percepciones | currency: 'ARS' : '$ ' }}</dd></div>
            <div><dt class="text-tenue">Retenciones</dt><dd class="text-lg tabular-nums">{{ r.totales.retenciones | currency: 'ARS' : '$ ' }}</dd></div>
            <div><dt class="text-tenue">NC incluidas</dt><dd class="text-lg tabular-nums">− {{ r.totales.notas_incluidas | currency: 'ARS' : '$ ' }}</dd></div>
            <div><dt class="text-tenue">Estimado a pagar</dt><dd class="text-lg font-semibold tabular-nums">{{ r.totales.estimado | currency: 'ARS' : '$ ' }}</dd></div>
            <div>
              <dt class="text-tenue">{{ nombre(r.anterior.id) }}</dt>
              <dd class="text-lg tabular-nums">
                @if (r.anterior.estimado !== null) { {{ r.anterior.estimado | currency: 'ARS' : '$ ' }} } @else { <span class="text-tenue">Sin cargar</span> }
              </dd>
            </div>
          </dl>
          <p class="mt-3 text-sm text-tenue">El estimado es percepciones + retenciones − NC incluidas. Falta confirmar esta cuenta con quien liquida.</p>
        </section>

        <section class="panel mb-5">
          <h2 class="mb-2">Controles</h2>
          <ul class="grid gap-2">
            <li>
              <span class="etiqueta mr-2" [class]="r.contribuyentes_incompletos ? 'error' : 'ok'">{{ r.contribuyentes_incompletos }}</span>
              contribuyentes con datos faltantes, de {{ r.contribuyentes }}.
              @if (r.contribuyentes_incompletos) { <a class="link" routerLink="/contribuyentes" [queryParams]="{ filtro: 'incompletos' }">Completar</a> }
            </li>
            <li>
              <span class="etiqueta mr-2" [class]="r.contribuyentes_sin_verificar ? 'aviso' : 'ok'">{{ r.contribuyentes_sin_verificar }}</span>
              contribuyentes sin verificar en AGIP. No impide generar.
              @if (r.contribuyentes_sin_verificar) { <a class="link" routerLink="/contribuyentes" [queryParams]="{ filtro: 'sin_verificar' }">Ver</a> }
            </li>
            <li>
              <span class="etiqueta mr-2" [class]="r.notas_pendientes ? 'error' : 'ok'">{{ r.notas_pendientes }}</span>
              notas de crédito por decidir.
            </li>
            <li>
              <span class="etiqueta mr-2" [class]="r.errores ? 'error' : 'ok'">{{ r.errores }}</span> errores y
              <span class="etiqueta mx-1" [class]="r.avisos ? 'aviso' : 'ok'">{{ r.avisos }}</span> avisos.
            </li>
            <li><span class="etiqueta ok mr-2">{{ r.reemplazos }}</span> identificaciones reemplazadas respecto del TXT original.</li>
          </ul>
        </section>

        @if (r.notas) {
          <section class="panel mb-5 overflow-x-auto">
            <div class="mb-3 flex flex-wrap items-center gap-3">
              <h2 class="mr-auto">Notas de crédito</h2>
              <select class="campo" aria-label="Filtrar notas de crédito" [(ngModel)]="filtro" (ngModelChange)="verNotas(1)">
                <option value="todas">Todas</option>
                <option value="pendientes">Por decidir</option>
                <option value="no_encontradas">No encontradas o con diferencias</option>
              </select>
            </div>
            <p class="mb-3">
              No encontradas o con diferencias: <strong>{{ r.notas - (r.notas_por_estado['encontrada'] ?? 0) }}</strong>,
              por {{ r.totales.notas_no_encontradas | currency: 'ARS' : '$ ' }}.
            </p>
            @if (elegidas().size) {
              <div class="mensaje mb-3 flex flex-wrap items-center gap-3 bg-fondo">
                <span>{{ elegidas().size }} elegida(s)</span>
                <input class="campo grow" aria-label="Motivo" placeholder="Motivo (opcional)" maxlength="300" [(ngModel)]="motivo" />
                <button class="btn" [disabled]="ocupado()" (click)="decidir('incluir')">Incluir en el TXT</button>
                <button class="btn" [disabled]="ocupado()" (click)="decidir('excluir')">Excluir</button>
                <button class="btn" [disabled]="ocupado()" (click)="decidir(null)">Quitar decisión</button>
              </div>
            }
            <table class="tabla">
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Elegir toda la página" [checked]="todasElegidas()" (change)="elegirPagina()" /></th>
                  <th>NC</th><th>Fecha</th><th>CUIT</th><th>Comprobante original</th><th class="num">A deducir</th><th>Búsqueda</th><th>En el TXT</th>
                </tr>
              </thead>
              <tbody>
                @for (n of notas().filas; track n.id) {
                  <tr>
                    <td><input type="checkbox" [attr.aria-label]="'Elegir NC ' + corto(n.nro_nc)" [checked]="elegidas().has(n.id)" (change)="elegir(n.id)" /></td>
                    <td class="font-mono">{{ corto(n.nro_nc) }}</td>
                    <td>{{ n.fecha_nc }}</td>
                    <td class="font-mono">{{ n.documento }}</td>
                    <td><span class="font-mono">{{ n.letra }} {{ corto(n.nro_comprobante) }}</span> del {{ n.fecha }}</td>
                    <td class="num">{{ n.a_deducir | currency: 'ARS' : '$ ' }}</td>
                    <td>
                      <span class="etiqueta" [class]="n.estado === 'encontrada' ? 'ok' : 'aviso'">{{ estados[n.estado] }}</span>
                      @if (n.detalle) { <p class="mt-1 text-tenue">{{ n.detalle }}</p> }
                    </td>
                    <td>
                      <span class="etiqueta" [class]="n.incluida === null ? 'error' : n.incluida ? 'ok' : 'aviso'">
                        {{ n.incluida === null ? 'Por decidir' : n.incluida ? 'Incluida' : 'Excluida' }}
                      </span>
                      @if (n.nota) { <p class="mt-1 text-tenue">{{ n.nota }}</p> }
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="8" class="text-tenue">Ninguna nota de crédito con este filtro.</td></tr>
                }
              </tbody>
            </table>
            <app-paginador [total]="notas().total" [porPagina]="notas().por_pagina" [pagina]="paginaNotas()" (cambiar)="verNotas($event)" />
          </section>
        }

        @if (problemas().total) {
          <section class="panel mb-5 overflow-x-auto">
            <h2>Errores y avisos</h2>
            <p class="mb-3 text-tenue">Los datos del contribuyente se completan en la página. Lo demás se corrige en el TXT y se vuelve a cargar.</p>
            <table class="tabla">
              <thead><tr><th></th><th>Archivo</th><th class="num">Línea</th><th>CUIT</th><th>Problema</th></tr></thead>
              <tbody>
                @for (p of problemas().filas; track $index) {
                  <tr>
                    <td><span class="etiqueta" [class]="p.nivel">{{ p.nivel === 'error' ? 'Error' : 'Aviso' }}</span></td>
                    <td>{{ p.archivo === 'RP' ? 'Percepciones/retenciones' : 'Notas de crédito' }}</td>
                    <td class="num">{{ p.linea }}</td>
                    <td class="font-mono">{{ p.documento }}</td>
                    <td>{{ p.mensaje }}</td>
                  </tr>
                }
              </tbody>
            </table>
            <app-paginador [total]="problemas().total" [porPagina]="problemas().por_pagina" [pagina]="paginaProblemas()" (cambiar)="verProblemas($event)" />
          </section>
        }

        <section class="panel">
          <h2 class="mb-3">Generar</h2>
          <div class="flex flex-wrap items-center gap-3">
            <button class="btn btn-principal" [disabled]="ocupado() || !!r.impedimento" (click)="generar()">Generar TXT para AGIP</button>
            <a class="btn" [href]="'/api/periodos/' + id() + '/excel'">Descargar Excel de revisión</a>
            @if (ocupado()) { <span class="text-tenue" role="status">Procesando… con archivos grandes puede tardar unos minutos.</span> }
            @else if (r.impedimento) { <span class="text-tenue">{{ r.impedimento }}</span> }
          </div>
          @for (s of salidas(); track s.carpeta) {
            <div class="mt-4 border-t border-borde pt-3">
              <p class="font-medium">{{ fechaSalida(s.carpeta) }}</p>
              @for (a of s.archivos; track a) {
                <a class="link mr-5" [href]="'/api/periodos/' + id() + '/salidas/' + s.carpeta + '/' + a">{{ a }}</a>
              }
            </div>
          }
        </section>
      }
    } @else if (!error().length) {
      <p class="text-tenue">Cargando…</p>
    }
  `,
})
export class PeriodoDetalle {
  private api = inject(Api);
  id = input.required<string>();

  archivos: { tipo: TipoArchivo; titulo: string; largo: number }[] = [
    { tipo: 'RP', titulo: 'Percepciones y retenciones', largo: 226 },
    { tipo: 'NC', titulo: 'Notas de crédito', largo: 119 },
  ];
  estados = { encontrada: 'Encontrada', con_diferencias: 'Con diferencias', no_encontrada: 'No encontrada' };
  nombre = nombrePeriodo;

  resumen = signal<Resumen | null>(null);
  notas = signal<Pagina<Nota>>(paginaVacia);
  problemas = signal<Pagina<Problema>>(paginaVacia);
  salidas = signal<Salida[]>([]);
  paginaNotas = signal(1);
  paginaProblemas = signal(1);
  elegidas = signal<ReadonlySet<number>>(new Set());
  ocupado = signal(false);
  error = signal<string[]>([]);
  filtro = 'todas';
  motivo = '';

  constructor() {
    effect(() => {
      this.id();
      this.hacer(() => this.refrescar());
    });
  }

  corto(numero: string) {
    return numero.replace(/^0+(?=.)/, '');
  }

  /** «2026-12-04_153000» -> «04/12/2026 15:30:00» */
  fechaSalida(carpeta: string) {
    const [, a, m, d, hh, mm, ss] = /(\d+)-(\d+)-(\d+)_(\d\d)(\d\d)(\d\d)/.exec(carpeta) ?? [];
    return a ? `${d}/${m}/${a} ${hh}:${mm}:${ss}` : carpeta;
  }

  todasElegidas() {
    const filas = this.notas().filas;
    return filas.length > 0 && filas.every((n) => this.elegidas().has(n.id));
  }

  elegir(id: number) {
    const nuevas = new Set(this.elegidas());
    if (!nuevas.delete(id)) nuevas.add(id);
    this.elegidas.set(nuevas);
  }

  elegirPagina() {
    this.elegidas.set(this.todasElegidas() ? new Set() : new Set(this.notas().filas.map((n) => n.id)));
  }

  subir(tipo: TipoArchivo, evento: Event) {
    const control = evento.target as HTMLInputElement;
    const archivo = control.files?.[0];
    if (!archivo) return;
    this.hacer(async () => {
      await this.api.put(`periodos/${this.id()}/archivos/${tipo}`, archivo, { nombre: archivo.name });
      await this.refrescar();
    }).finally(() => (control.value = '')); // permite volver a elegir el mismo archivo
  }

  decidir(decision: 'incluir' | 'excluir' | null) {
    this.hacer(async () => {
      await this.api.post(`periodos/${this.id()}/notas/decision`, { ids: [...this.elegidas()], decision, nota: this.motivo });
      this.motivo = '';
      await this.refrescar();
    });
  }

  generar() {
    this.hacer(async () => {
      await this.api.post(`periodos/${this.id()}/generar`);
      this.salidas.set(await this.api.get(`periodos/${this.id()}/salidas`));
    });
  }

  verNotas(pagina: number) {
    this.hacer(() => this.cargarNotas(pagina));
  }

  verProblemas(pagina: number) {
    this.hacer(() => this.cargarProblemas(pagina));
  }

  private async cargarNotas(pagina: number) {
    this.notas.set(await this.api.get(`periodos/${this.id()}/notas`, { pagina, filtro: this.filtro }));
    this.paginaNotas.set(pagina);
    this.elegidas.set(new Set());
  }

  private async cargarProblemas(pagina: number) {
    this.problemas.set(await this.api.get(`periodos/${this.id()}/problemas`, { pagina }));
    this.paginaProblemas.set(pagina);
  }

  private async refrescar() {
    this.resumen.set(await this.api.get<Resumen>(`periodos/${this.id()}`));
    await Promise.all([
      this.cargarNotas(1),
      this.cargarProblemas(1),
      this.api.get<Salida[]>(`periodos/${this.id()}/salidas`).then((s) => this.salidas.set(s)),
    ]);
  }

  private async hacer(accion: () => Promise<void>) {
    this.ocupado.set(true);
    this.error.set([]);
    try {
      await accion();
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
