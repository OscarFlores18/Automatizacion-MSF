import { DecimalPipe } from '@angular/common';
import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, explicar } from '../../core/services/api';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { Paginador } from '../../shared/components/paginador';
import { FilaTxt, Pagina, paginaVacia } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';

type Archivo = 'RP' | 'NC';
type Cruce = 'todos' | 'en_mayor' | 'sin_mayor';

const SITUACIONES: Record<string, string> = { '1': 'Local', '2': 'Convenio', '4': 'No inscripto', '5': 'Reg. Simplificado' };

/** «0000000001234,56» del diseño de AGIP -> número. */
function importe(texto: string | undefined): number | null {
  if (!texto || !/^[0-9]+,[0-9]{2}$/.test(texto)) return null;
  return Number(texto.replace(',', '.'));
}

/** El TXT de ARCIBA separado en columnas, ya corregido, con la marca de si está en el Libro Mayor. */
@Component({
  imports: [Alerta, CuitPipe, DecimalPipe, Encabezado, FormsModule, Icono, Paginador, RouterLink],
  styles: `
    tr.tx-ambos td { background: #fff2cc; }
    .tx-leyenda { display: inline-flex; align-items: center; gap: 6px; font-size: 0.8rem; color: var(--color-tenue); }
    .tx-leyenda i { width: 14px; height: 14px; border: 1px solid #e6cf7a; border-radius: 3px; background: #fff2cc; }
    .mf-tabla td, .mf-tabla th { white-space: nowrap; }
  `,
  template: `
    <app-encabezado titulo="ARCIBA · TXT en columnas" [bajada]="'Cada línea del TXT de ' + (periodo.nombre() ?? 'el período') + ' separada en sus campos, como va a quedar (ya corregida).'" />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (!periodo.id()) {
      <section class="mf-panel"><div class="cf-vacio"><strong>Todavía no hay períodos</strong><p>Cargá los archivos del mes en Nueva ejecución.</p><a class="mf-btn" routerLink="/nueva-ejecucion">Nueva ejecución</a></div></section>
    } @else {
      <section class="mf-panel" aria-labelledby="t-txt">
        <div class="mf-panel-titulo">
          <h2 id="t-txt">{{ archivo() === 'RP' ? 'Percepciones y retenciones' : 'Notas de crédito' }}</h2>
          <span class="mf-sub">{{ datos().total }} {{ datos().total === 1 ? 'línea' : 'líneas' }}</span>
          @if (hayMayor()) { <span class="tx-leyenda"><i></i> También está en el Libro Mayor</span> }
          <form class="mf-filtros !gap-2" role="search" (ngSubmit)="cargar(1)">
            <input class="mf-input !w-64" type="search" name="buscar" placeholder="Buscar CUIT, comprobante, razón social…" aria-label="Buscar en el TXT" [(ngModel)]="buscar" />
            <button class="mf-btn mf-btn-suave">Buscar</button>
          </form>
          <a class="mf-btn mf-btn-suave mf-btn-chico" [href]="'/api/periodos/' + periodo.id() + '/excel'"><app-icono nombre="descargar" [tamano]="15" /> Excel</a>
        </div>
        <div class="cl-filtros" role="group" aria-label="Qué mostrar">
          <button type="button" class="cl-filtro" [class.activo]="archivo() === 'RP'" [attr.aria-pressed]="archivo() === 'RP'" (click)="archivo.set('RP'); cargar(1)">Percepciones y retenciones</button>
          <button type="button" class="cl-filtro" [class.activo]="archivo() === 'NC'" [attr.aria-pressed]="archivo() === 'NC'" (click)="archivo.set('NC'); cargar(1)">Notas de crédito</button>
          @if (hayMayor()) {
            <span class="mx-1 self-center text-[var(--color-borde)]">|</span>
            @for (c of cruces; track c.id) {
              <button type="button" class="cl-filtro" [class.activo]="cruce() === c.id" [attr.aria-pressed]="cruce() === c.id" (click)="cruce.set(c.id); cargar(1)">{{ c.texto }}</button>
            }
          } @else {
            <a class="cl-filtro" routerLink="/libro-mayor">Cargar el Libro Mayor para cruzar →</a>
          }
        </div>
        <div class="mf-scroll">
          <table class="mf-tabla">
            @if (archivo() === 'RP') {
              <thead><tr>
                <th>Línea</th><th>Operación</th><th>Norma</th><th>Fecha</th><th>Comprobante</th><th>Fecha comp.</th>
                <th class="num">Monto comp.</th><th>CUIT</th><th>Razón social</th><th>Situación IB</th><th>Inscripción</th>
                <th class="num">IVA</th><th class="num">Monto sujeto</th><th class="num">Alícuota</th><th class="num">Importe</th>
                @if (hayMayor()) { <th>En el mayor</th> }
              </tr></thead>
              <tbody>
                @for (f of datos().filas; track f.linea) {
                  <tr [class.tx-ambos]="f.en_mayor">
                    <td>{{ f.linea }}</td>
                    <td>{{ f.registro['tipo_operacion'] === '1' ? 'Retención' : 'Percepción' }}</td>
                    <td>{{ f.registro['norma'] }}</td>
                    <td>{{ f.registro['fecha'] }}</td>
                    <td class="mono">{{ f.registro['tipo_comprobante'] }} {{ f.registro['letra'] }} {{ sinCeros(f.registro['nro_comprobante']) }}</td>
                    <td>{{ f.registro['fecha_comprobante'] }}</td>
                    <td class="num">{{ importe(f.registro['monto_comprobante']) | number: '1.2-2' }}</td>
                    <td class="mono">{{ f.registro['documento'] | cuit }}</td>
                    <td>{{ f.registro['razon_social'].trim() }}</td>
                    <td>{{ f.registro['situacion_ib'] }} · {{ situaciones[f.registro['situacion_ib']] ?? '?' }}</td>
                    <td class="mono">{{ f.registro['inscripcion_ib'] }}</td>
                    <td class="num">{{ importe(f.registro['iva']) | number: '1.2-2' }}</td>
                    <td class="num">{{ importe(f.registro['monto_sujeto']) | number: '1.2-2' }}</td>
                    <td class="num">{{ importe(f.registro['alicuota']) | number: '1.2-2' }}</td>
                    <td class="num font-bold">{{ importe(f.registro['total']) | number: '1.2-2' }}</td>
                    @if (hayMayor()) { <td>{{ f.en_mayor ? 'Sí' : 'No' }}</td> }
                  </tr>
                } @empty { <tr><td colspan="16" class="mf-tenue">{{ cargando() ? 'Cargando…' : 'Nada que mostrar.' }}</td></tr> }
              </tbody>
            } @else {
              <thead><tr>
                <th>Línea</th><th>N.º NC</th><th>Fecha NC</th><th class="num">Monto NC</th><th>Comprobante que anula</th>
                <th>CUIT</th><th>Fecha percepción</th><th class="num">Alícuota</th><th class="num">A deducir</th><th>Decisión</th>
                @if (hayMayor()) { <th>En el mayor</th> }
              </tr></thead>
              <tbody>
                @for (f of datos().filas; track f.linea) {
                  <tr [class.tx-ambos]="f.en_mayor">
                    <td>{{ f.linea }}</td>
                    <td class="mono">{{ sinCeros(f.registro['nro_nc']) }}</td>
                    <td>{{ f.registro['fecha_nc'] }}</td>
                    <td class="num">{{ importe(f.registro['monto_nc']) | number: '1.2-2' }}</td>
                    <td class="mono">{{ f.registro['tipo_comprobante'] }} {{ f.registro['letra'] }} {{ sinCeros(f.registro['nro_comprobante']) }}</td>
                    <td class="mono">{{ f.registro['documento'] | cuit }}</td>
                    <td>{{ f.registro['fecha'] }}</td>
                    <td class="num">{{ importe(f.registro['alicuota']) | number: '1.2-2' }}</td>
                    <td class="num font-bold">{{ importe(f.registro['a_deducir']) | number: '1.2-2' }}</td>
                    <td>{{ f.incluida === true ? 'Incluida' : f.incluida === false ? 'Excluida' : 'Pendiente' }}</td>
                    @if (hayMayor()) { <td>{{ f.en_mayor ? 'Sí' : 'No' }}</td> }
                  </tr>
                } @empty { <tr><td colspan="11" class="mf-tenue">{{ cargando() ? 'Cargando…' : 'Nada que mostrar.' }}</td></tr> }
              </tbody>
            }
          </table>
        </div>
        <app-paginador [total]="datos().total" [porPagina]="datos().por_pagina" [pagina]="pagina()" (cambiar)="cargar($event)" />
      </section>
    }
  `,
})
export class Txt {
  private readonly api = inject(Api);
  protected readonly periodo = inject(PeriodoActivoService);
  protected readonly situaciones = SITUACIONES;
  protected readonly importe = importe;
  protected readonly cruces: { id: Cruce; texto: string }[] = [
    { id: 'todos', texto: 'Todas' },
    { id: 'en_mayor', texto: 'En el mayor' },
    { id: 'sin_mayor', texto: 'No están en el mayor' },
  ];
  protected readonly datos = signal<Pagina<FilaTxt>>(paginaVacia);
  protected readonly hayMayor = signal(false);
  protected readonly archivo = signal<Archivo>('RP');
  protected readonly cruce = signal<Cruce>('todos');
  protected readonly pagina = signal(1);
  protected readonly cargando = signal(true);
  protected readonly error = signal<string[]>([]);
  protected buscar = '';

  constructor() {
    effect(() => {
      const id = this.periodo.id();
      if (id) untracked(() => void this.cargar(1));
    });
  }

  protected sinCeros(texto: string | undefined) {
    return (texto ?? '').replace(/^0+(?=\d)/, '');
  }

  async cargar(pagina: number) {
    const id = this.periodo.id();
    if (!id) return;
    try {
      const r = await this.api.get<Pagina<FilaTxt> & { hay_mayor: boolean }>(`periodos/${id}/txt`, {
        pagina, archivo: this.archivo(), cruce: this.cruce(), buscar: this.buscar,
      });
      this.datos.set(r);
      this.hayMayor.set(r.hay_mayor);
      this.pagina.set(pagina);
      this.error.set([]);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.cargando.set(false);
    }
  }
}
