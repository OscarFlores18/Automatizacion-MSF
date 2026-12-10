import { DecimalPipe } from '@angular/common';
import { Component, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, explicar } from '../../core/services/api';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { Paginador } from '../../shared/components/paginador';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { MovimientoMayor, VistaMayor, nombrePeriodo } from '../../shared/models/modelos';

type Ver = 'mes' | 'amarillo' | 'en_txt' | 'neutralizadas' | 'sin_txt' | 'cargos' | 'distintas' | 'todos';

const CAMPOS = [
  { id: 'fecha', nombre: 'Fecha', obligatorio: true },
  { id: 'cargo', nombre: 'Cargo (Debe)', obligatorio: true },
  { id: 'abono', nombre: 'Abono (Haber)', obligatorio: true },
  { id: 'descripcion', nombre: 'Descripción', obligatorio: false },
  { id: 'comprobante', nombre: 'Comprobante', obligatorio: false },
  { id: 'saldo', nombre: 'Saldo', obligatorio: false },
] as const;

const TIPOS: Record<MovimientoMayor['tipo'], string> = {
  pago: 'Pago del mes anterior',
  operacion: 'Percepción o retención',
  nota: 'Nota de crédito',
  neutralizada: 'Se neutraliza',
  cargo: 'Cargo sin cruzar',
  abono: 'Abono sin cruzar',
  fuera: 'De otro mes',
};

/** Libro Mayor de ARCIBA (Excel de Xubio) contra el TXT: pago del mes anterior, a pagar del mes y cruce. */
@Component({
  imports: [Alerta, CuitPipe, DecimalPipe, Encabezado, FormsModule, Icono, Paginador, RouterLink],
  styles: `
    .lm-cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
    .lm-cifra { padding: 14px 16px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; }
    .lm-cifra span { display: block; color: var(--color-tenue); font-size: 0.78rem; font-weight: 700; }
    .lm-cifra strong { display: block; margin-top: 4px; font-size: 1.25rem; font-variant-numeric: tabular-nums; }
    .lm-cifra small { display: block; margin-top: 2px; color: var(--color-tenue); font-size: 0.76rem; }
    .lm-cifra.mal { border-color: var(--color-aviso-borde, #f0c36d); background: var(--color-aviso-suave, #fff8e6); }
    .lm-cifra.bien { border-color: var(--color-ok-borde, #9fd8b4); }
    tr.lm-ambos td { background: #fff2cc; }
    .lm-original { display: inline-block; width: 10px; height: 10px; margin-left: 4px; border: 1px solid #c9a400; border-radius: 2px; background: #ffff00; vertical-align: middle; }
    tr.lm-pago td { background: var(--color-info-suave); }
    .lm-leyenda { display: inline-flex; align-items: center; gap: 6px; font-size: 0.8rem; color: var(--color-tenue); }
    .lm-leyenda i { width: 14px; height: 14px; border: 1px solid #e6cf7a; border-radius: 3px; background: #fff2cc; }
    .lm-candidato { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--color-borde); border-radius: 8px; }
    .lm-columnas { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
  `,
  template: `
    <app-encabezado titulo="ARCIBA · Libro Mayor" [bajada]="'Mayor de Xubio contra el TXT de ' + (periodo.nombre() ?? 'el período') + '. Es un control: no cambia el TXT.'" />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (!periodo.id()) {
      <section class="mf-panel"><div class="cf-vacio"><strong>Todavía no hay períodos</strong><p>Cargá los archivos del mes en Nueva ejecución.</p><a class="mf-btn" routerLink="/nueva-ejecucion">Nueva ejecución</a></div></section>
    } @else {
      <input #entrada type="file" hidden accept=".xlsx" (change)="elegir($event)" />

      @if (datos(); as d) {
        @if (!d.cargado) {
          <section class="mf-panel">
            <div class="cf-vacio">
              <strong>Falta el Libro Mayor de {{ periodo.nombre() }}</strong>
              <p>Exportalo de Xubio en Excel (.xlsx) y cargalo acá. Se reconocen solas las columnas Fecha, Cargo/Debe, Abono/Haber, Descripción, Comprobante y Saldo; si tienen otro nombre, las elegís a mano.</p>
              <button type="button" class="mf-btn" [disabled]="subiendo()" (click)="entrada.click()"><app-icono nombre="subir" [tamano]="16" /> {{ subiendo() ? 'Cargando…' : 'Cargar el Libro Mayor' }}</button>
            </div>
          </section>
        } @else {
          <section class="mf-panel">
            <div class="flex flex-wrap items-center gap-3">
              <app-icono nombre="planilla" [tamano]="20" />
              <span class="min-w-0 flex-1"><strong>{{ d.archivo?.nombre }}</strong>
                @if (d.fila_titulos) { <span class="mf-sub"> · títulos en la fila {{ d.fila_titulos }} · {{ d.movimientos_del_mes }} movimientos del mes</span> }
              </span>
              <a class="mf-btn mf-btn-suave mf-btn-chico" [href]="'/api/periodos/' + periodo.id() + '/excel'"><app-icono nombre="descargar" [tamano]="15" /> Excel de revisión</a>
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="subiendo()" (click)="entrada.click()"><app-icono nombre="refrescar" [tamano]="15" /> Reemplazar</button>
            </div>
          </section>

          @if (d.error) {
            <section class="mf-panel">
              <app-alerta nivel="aviso" [mensajes]="[d.error, ...(d.detalles ?? [])]" />
              @if (d.titulos?.length) {
                <h2 class="m-0 mt-4 mb-3 text-base font-extrabold">¿Qué columna es cada cosa?</h2>
                <div class="lm-columnas">
                  @for (c of campos; track c.id) {
                    <label class="mf-campo"><span>{{ c.nombre }}{{ c.obligatorio ? ' *' : '' }}</span>
                      <select class="mf-select" [(ngModel)]="elegidas[c.id]">
                        <option value="">{{ c.obligatorio ? 'Elegí una columna' : 'No tiene' }}</option>
                        @for (t of d.titulos; track t) { <option [value]="t">{{ t }}</option> }
                      </select>
                    </label>
                  }
                </div>
                <p class="mf-ayuda m-0 mt-2">Queda guardado para los próximos meses.</p>
                <button type="button" class="mf-btn mt-3" (click)="guardarColumnas()">Guardar y leer de nuevo</button>
              }
            </section>
          } @else {
            <div class="lm-cifras">
              <div class="lm-cifra"><span>Saldo al cierre del mes anterior</span><strong>{{ d.saldo_anterior !== null && d.saldo_anterior !== undefined ? (d.saldo_anterior | number: '1.2-2') : '—' }}</strong><small>Según el mayor</small></div>
              <div class="lm-cifra" [class.mal]="d.pago!.elegido === null"><span>Pago del mes anterior</span>
                <strong>{{ d.pago!.importe ? (d.pago!.importe | number: '1.2-2') : '—' }}</strong>
                <small>{{ d.pago!.elegido === null ? 'Falta confirmar' : d.pago!.elegido === 0 ? 'No está en este mayor' : 'Fila ' + d.pago!.elegido }}</small></div>
              <div class="lm-cifra"><span>A pagar del mes según el TXT</span><strong>{{ d.a_pagar!.segun_txt | number: '1.2-2' }}</strong>
                <small>{{ d.a_pagar!.percepciones_y_retenciones_txt | number: '1.2-2' }} − NC {{ d.a_pagar!.notas_txt | number: '1.2-2' }}</small></div>
              <div class="lm-cifra"><span>A pagar del mes según el mayor</span><strong>{{ d.a_pagar!.segun_mayor | number: '1.2-2' }}</strong>
                <small>Abonos {{ d.a_pagar!.abonos_mayor | number: '1.2-2' }} − cargos {{ d.a_pagar!.cargos_mayor | number: '1.2-2' }}</small></div>
              <div class="lm-cifra" [class.mal]="+d.a_pagar!.diferencia !== 0" [class.bien]="+d.a_pagar!.diferencia === 0"><span>Diferencia TXT − mayor</span>
                <strong>{{ d.a_pagar!.diferencia | number: '1.2-2' }}</strong><small>{{ +d.a_pagar!.diferencia === 0 ? 'Coinciden' : 'Revisar' }}</small></div>
            </div>
            <p class="mf-ayuda m-0">Fórmula a confirmar con el estudio: abonos del mes menos cargos del mes (sin contar el pago).</p>

            <section class="mf-panel" aria-labelledby="t-pago">
              <div class="mf-panel-titulo"><h2 id="t-pago">Pago del mes anterior</h2>
                @if (d.pago!.elegido !== null) { <button type="button" class="mf-btn-link" (click)="elegirPago(null)">Cambiar</button> }
              </div>
              @if (d.pago!.elegido === null) {
                <p class="mf-sub m-0 mb-3">Son sugerencias: elegí cuál es el pago. Hasta que lo confirmes, se cuenta como un cargo más del mes.</p>
                <div class="flex flex-col gap-2">
                  @for (c of d.pago!.candidatos; track c.fila) {
                    <div class="lm-candidato">
                      <strong>Fila {{ c.fila }}</strong>
                      <span>{{ c.fecha }} · {{ c.descripcion || '(sin descripción)' }} · <b>{{ c.importe | number: '1.2-2' }}</b></span>
                      <span class="mf-sub flex-1">{{ c.motivos.join(' · ') }}</span>
                      <button type="button" class="mf-btn mf-btn-chico" (click)="elegirPago(c.fila)">Es este</button>
                    </div>
                  } @empty { <p class="mf-sub m-0">No encontré un cargo del mes que parezca el pago.</p> }
                  <button type="button" class="mf-btn mf-btn-suave mf-btn-chico self-start" (click)="elegirPago(0)">El pago no está en este mayor</button>
                </div>
              } @else if (d.pago!.elegido) {
                <p class="m-0">Fila {{ d.pago!.elegido }} · {{ d.pago!.importe | number: '1.2-2' }}
                  @if (d.pago!.diferencia_con_saldo !== null) {
                    · @if (+d.pago!.diferencia_con_saldo! === 0) { <span class="mf-badge mf-badge-ok">Igual al saldo anterior</span> }
                    @else { <span class="mf-badge mf-badge-aviso">Difiere del saldo anterior en {{ d.pago!.diferencia_con_saldo | number: '1.2-2' }}</span> }
                  }
                </p>
              } @else { <p class="m-0">Marcaste que el pago no está en este mayor.</p> }
            </section>

            <section class="mf-panel" aria-labelledby="t-movs">
              <div class="mf-panel-titulo">
                <h2 id="t-movs">Movimientos</h2>
                <span class="mf-sub">{{ d.cruce!.en_los_dos }} en el TXT y en el mayor · {{ d.cruce!.neutralizadas }} se neutralizan · {{ d.cruce!.solo_mayor }} solo en el mayor · {{ d.cruce!.solo_txt_operaciones + d.cruce!.solo_txt_notas }} solo en el TXT</span>
                <span class="lm-leyenda"><i></i> En el TXT o se neutraliza</span>
                @if (d.cruce!.marcadas_original) { <span class="lm-leyenda"><span class="lm-original"></span> Amarillo en el Excel original</span> }
              </div>
              <div class="cl-filtros" role="group" aria-label="Filtrar movimientos">
                @for (f of filtros; track f.id) {
                  @if (f.id !== 'distintas' || d.cruce!.marcadas_original) {
                  <button type="button" class="cl-filtro" [class.activo]="ver() === f.id" [attr.aria-pressed]="ver() === f.id" (click)="ver.set(f.id); cargar(1)">{{ f.texto }}@if (f.id === 'distintas') { <span class="cl-filtro-num">{{ d.cruce!.distintas_del_original }}</span> }</button>
                  }
                }
                <a class="cl-filtro" routerLink="/txt">Ver el TXT en columnas →</a>
              </div>
              @if (d.salteadas?.length) { <app-alerta nivel="info" [mensajes]="['Filas que no se tomaron como movimientos (totales o sin fecha):', ...d.salteadas!.slice(0, 5)]" /> }
              <div class="mf-scroll">
                <table class="mf-tabla">
                  <thead><tr><th>Fila</th><th>Fecha</th><th>Descripción</th><th>Comprobante</th><th class="num">Cargo</th><th class="num">Abono</th><th class="num">Saldo</th><th>Qué es</th><th>En el TXT</th><th>Se neutraliza con</th></tr></thead>
                  <tbody>
                    @for (m of d.pagina?.filas ?? []; track m.fila) {
                      <tr [class.lm-ambos]="m.amarillo" [class.lm-pago]="m.tipo === 'pago'">
                        <td class="whitespace-nowrap">{{ m.fila }}@if (m.marcado_original) { <span class="lm-original" title="Pintada de amarillo en el Excel original"></span> }</td>
                        <td class="whitespace-nowrap">{{ m.fecha }}</td>
                        <td>{{ m.descripcion }}</td>
                        <td>{{ m.comprobante }}</td>
                        <td class="num">{{ +m.cargo ? (m.cargo | number: '1.2-2') : '' }}</td>
                        <td class="num">{{ +m.abono ? (m.abono | number: '1.2-2') : '' }}</td>
                        <td class="num">{{ m.saldo !== null ? (m.saldo | number: '1.2-2') : '' }}</td>
                        <td>{{ tipos[m.tipo] }}@if (m.candidato_pago && d.pago!.elegido === null) { <span class="mf-badge mf-badge-aviso ml-1">¿Pago?</span> }</td>
                        <td class="whitespace-nowrap">
                          @if (m.txt; as t) { Línea {{ t.linea }} · {{ t.archivo === 'NC' ? 'NC ' : '' }}{{ t.comprobante }} · <span class="mono">{{ t.documento | cuit }}</span> }
                          @else if (m.del_mes && m.tipo !== 'pago') { <span class="mf-tenue">No está</span> }
                        </td>
                        <td>@if (m.neutraliza_con) { Fila {{ m.neutraliza_con }} }</td>
                      </tr>
                    } @empty { <tr><td colspan="10" class="mf-tenue">Nada que mostrar con este filtro.</td></tr> }
                  </tbody>
                </table>
              </div>
              @if (d.pagina; as p) { <app-paginador [total]="p.total" [porPagina]="p.por_pagina" [pagina]="pagina()" (cambiar)="cargar($event)" /> }
              <p class="mf-ayuda m-0 mt-2">Se cruza por importe exacto: abonos contra percepciones y retenciones, cargos contra notas de crédito. Si el número de comprobante aparece en el mayor, se prefiere ese. Un asiento que agrupa varias facturas no se va a encontrar. También van en amarillo los importes que se anulan dentro del mismo mayor (63.000 y −63.000, o un Debe y un Haber iguales).</p>
            </section>
          }
        }
      } @else { <section class="mf-panel"><p class="mf-sub m-0">Cargando…</p></section> }
    }
  `,
})
export class LibroMayor {
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);
  protected readonly periodo = inject(PeriodoActivoService);
  protected readonly campos = CAMPOS;
  protected readonly tipos = TIPOS;
  protected readonly filtros: { id: Ver; texto: string }[] = [
    { id: 'mes', texto: 'Del mes' },
    { id: 'amarillo', texto: 'En amarillo' },
    { id: 'en_txt', texto: 'En el TXT' },
    { id: 'neutralizadas', texto: 'Se neutralizan' },
    { id: 'sin_txt', texto: 'Sin explicar' },
    { id: 'cargos', texto: 'Cargos (pago y NC)' },
    { id: 'distintas', texto: 'Distinto del original' },
    { id: 'todos', texto: 'Todos los meses' },
  ];
  protected readonly datos = signal<VistaMayor | null>(null);
  protected readonly error = signal<string[]>([]);
  protected readonly ver = signal<Ver>('mes');
  protected readonly pagina = signal(1);
  protected readonly subiendo = signal(false);
  protected elegidas: Record<string, string> = {};

  constructor() {
    effect(() => {
      const id = this.periodo.id();
      if (id) untracked(() => void this.cargar(1));
    });
  }

  async cargar(pagina: number) {
    const id = this.periodo.id();
    if (!id) return;
    try {
      const d = await this.api.get<VistaMayor>(`periodos/${id}/mayor`, { pagina, ver: this.ver() });
      this.datos.set(d);
      this.pagina.set(pagina);
      if (d.error) for (const c of CAMPOS) this.elegidas[c.id] ??= '';
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected async elegir(evento: Event) {
    const control = evento.target as HTMLInputElement;
    const archivo = control.files?.[0];
    control.value = '';
    const id = this.periodo.id();
    if (!archivo || !id) return;
    if (!/\.xlsx$/i.test(archivo.name)) {
      this.toast.error('Tiene que ser un Excel .xlsx', `«${archivo.name}» no sirve para el Libro Mayor.`);
      return;
    }
    this.subiendo.set(true);
    try {
      const r = await this.api.put<{ columnas_reconocidas: boolean; lineas: number }>(`periodos/${id}/archivos/LM`, archivo, { nombre: archivo.name });
      this.toast.info('Libro Mayor cargado', r.columnas_reconocidas ? `${r.lineas} movimientos de ${nombrePeriodo(id)}.` : 'Falta elegir qué columna es cada cosa.');
      this.ver.set('mes');
      await this.cargar(1);
      void this.periodo.refrescar();
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.subiendo.set(false);
    }
  }

  protected async guardarColumnas() {
    const faltan = CAMPOS.filter((c) => c.obligatorio && !this.elegidas[c.id]).map((c) => c.nombre);
    if (faltan.length) {
      this.error.set([`Falta elegir: ${faltan.join(', ')}.`]);
      return;
    }
    try {
      const cuerpo = Object.fromEntries(Object.entries(this.elegidas).filter(([, v]) => v));
      await this.api.put('mayor/columnas', cuerpo);
      this.error.set([]);
      await this.cargar(1);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected async elegirPago(fila: number | null) {
    const id = this.periodo.id();
    if (!id) return;
    try {
      await this.api.put(`periodos/${id}/mayor/pago`, { fila });
      await this.cargar(this.pagina());
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
