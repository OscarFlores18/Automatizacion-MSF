import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, EnEarciba, Nota, Pagina, Problema, Proceso, Resumen, Salida, TipoArchivo, explicar, nombrePeriodo, paginaVacia } from './api';
import { ProcesoService } from './proceso.service';
import { Alerta } from './alerta';
import { Ayuda } from './ayuda';
import { CargaArchivo } from './carga-archivo';
import { ConfirmModal } from './confirm-modal';
import { CuitPipe } from './cuit.pipe';
import { Encabezado } from './encabezado';
import { Paginador } from './paginador';
import { ToastService } from './toast';

type FiltroNotas = 'todas' | 'pendientes' | 'no_encontradas';

@Component({
  imports: [Alerta, Ayuda, CargaArchivo, ConfirmModal, CuitPipe, CurrencyPipe, DatePipe, Encabezado, FormsModule, Paginador, RouterLink],
  template: `
    <app-encabezado [titulo]="nombre(id())" bajada="Cargá los archivos del mes, revisá lo que falta y generá los archivos para e-ARCIBA.">
      <a class="mf-btn mf-btn-suave" routerLink="/">← Períodos</a>
    </app-encabezado>

    @if (error().length) {
      <app-alerta nivel="error" [titulo]="error()[0]" [mensajes]="error().slice(1)" [descartable]="true" (cerrado)="error.set([])" />
    }

    @if (resumen(); as r) {
      <div class="fx-grilla fx-tres" data-tour="cargar">
        @for (a of archivos; track a.tipo) {
          <app-carga-archivo
            [titulo]="a.titulo"
            [bajada]="a.bajada"
            [ayuda]="a.ayuda"
            [largo]="a.largo"
            [excel]="a.tipo !== 'NC'"
            [plantilla]="a.tipo !== 'NC' ? '/api/plantillas/' + a.tipo : undefined"
            [nombre]="r.archivos[a.tipo]?.nombre"
            [cargado]="r.archivos[a.tipo]?.cargado"
            [lineas]="a.tipo === 'P' ? r.percepciones : a.tipo === 'R' ? r.retenciones : r.notas"
            [ocupado]="ocupado()"
            [subiendo]="subiendo() === a.tipo"
            (archivo)="recibir(a.tipo, $event)"
          />
        }
      </div>

      @if (r.operaciones || r.notas) {
        <section class="mf-cards" aria-label="Totales del período">
          <div class="mf-card"><span class="mf-card-etiq">Percepciones</span><span class="mf-card-num">{{ r.totales.percepciones | currency: 'ARS' : '$ ' }}</span></div>
          <div class="mf-card"><span class="mf-card-etiq">Retenciones</span><span class="mf-card-num">{{ r.totales.retenciones | currency: 'ARS' : '$ ' }}</span></div>
          <div class="mf-card"><span class="mf-card-etiq">NC incluidas</span><span class="mf-card-num">− {{ r.totales.notas_incluidas | currency: 'ARS' : '$ ' }}</span></div>
          <div class="mf-card mf-card-acento">
            <span class="mf-card-etiq">Estimado a pagar<app-ayuda texto="Percepciones + retenciones − notas de crédito incluidas. Falta confirmar esta cuenta con quien liquida." /></span>
            <span class="mf-card-num">{{ r.totales.estimado | currency: 'ARS' : '$ ' }}</span>
          </div>
          <div class="mf-card">
            <span class="mf-card-etiq">{{ nombre(r.anterior.id) }}</span>
            @if (r.anterior.estimado !== null) { <span class="mf-card-num">{{ r.anterior.estimado | currency: 'ARS' : '$ ' }}</span> }
            @else { <span class="mf-tenue my-auto">Sin cargar</span> }
          </div>
        </section>

        <div class="fx-grilla">
          <section class="mf-panel" aria-labelledby="t-revisar" data-tour="revisar">
            <div>
              <h2 id="t-revisar" class="m-0 text-lg font-bold">Revisá</h2>
              <p class="mf-sub m-0 mt-1">Lo rojo impide generar. Lo amarillo es para mirar.</p>
            </div>
            <div class="fx-cuerpo">
              <ul class="ar-controles">
                <li>
                  <span class="mf-badge" [class]="r.contribuyentes_incompletos ? 'mf-badge-error' : 'mf-badge-ok'">{{ r.contribuyentes_incompletos }}</span>
                  <span class="flex-1">Contribuyentes con datos faltantes, de {{ r.contribuyentes }}</span>
                  @if (r.contribuyentes_incompletos) { <a class="mf-btn mf-btn-chico" routerLink="/contribuyentes" [queryParams]="{ filtro: 'incompletos' }">Completar</a> }
                </li>
                <li>
                  <span class="mf-badge" [class]="r.notas_pendientes ? 'mf-badge-error' : 'mf-badge-ok'">{{ r.notas_pendientes }}</span>
                  <span class="flex-1">Notas de crédito por decidir</span>
                  @if (r.notas_pendientes) { <button type="button" class="mf-btn mf-btn-chico" (click)="filtrar('pendientes'); irA('notas')">Decidir</button> }
                </li>
                <li>
                  <span class="mf-badge" [class]="r.errores ? 'mf-badge-error' : 'mf-badge-ok'">{{ r.errores }}</span>
                  <span class="flex-1">Errores en los datos</span>
                  @if (r.errores) { <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="irA('problemas')">Ver</button> }
                </li>
                <li>
                  <span class="mf-badge" [class]="r.avisos ? 'mf-badge-aviso' : 'mf-badge-ok'">{{ r.avisos }}</span>
                  <span class="flex-1">Avisos</span>
                  @if (r.avisos) { <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="irA('problemas')">Ver</button> }
                </li>
                <li>
                  <span class="mf-badge" [class]="r.contribuyentes_sin_verificar ? 'mf-badge-aviso' : 'mf-badge-ok'">{{ r.contribuyentes_sin_verificar }}</span>
                  <span class="flex-1">Contribuyentes sin verificar en AGIP</span>
                  @if (r.contribuyentes_sin_verificar) { <a class="mf-btn mf-btn-suave mf-btn-chico" routerLink="/contribuyentes" [queryParams]="{ filtro: 'sin_verificar' }">Ver</a> }
                </li>
                <li>
                  <span class="mf-badge" [class]="r.clientes_a_corregir ? 'mf-badge-aviso' : 'mf-badge-ok'">{{ r.clientes_a_corregir }}</span>
                  <span class="flex-1">
                    Clientes mal cargados en SAP
                    <app-ayuda texto="CUIT cuya situación o número de inscripción viene mal desde SAP. Acá se corrigen solo para el TXT: los datos maestros no se tocan. Bajá el listado y mandáselo al sector que los carga en San Fernando." />
                  </span>
                  @if (r.clientes_a_corregir) {
                    <a class="mf-btn mf-btn-suave mf-btn-chico" [href]="'/api/periodos/' + id() + '/clientes-a-corregir'" (click)="avisarListado()">Bajar listado</a>
                  }
                </li>
              </ul>
            </div>
          </section>

          <section class="mf-panel" aria-labelledby="t-generar" data-tour="generar">
            <div>
              <h2 id="t-generar" class="m-0 text-lg font-bold">Procesá el período</h2>
              <p class="mf-sub m-0 mt-1">Revisa los archivos, completa los CUIT y, si no falta nada, genera el Excel y el TXT.</p>
            </div>
            <div class="fx-cuerpo gap-3">
              @if (miProceso(); as p) {
                @if (p.estado === 'corriendo') {
                  <div class="pr-barra" role="progressbar" aria-label="Avance del proceso" [attr.aria-valuenow]="p.actual" aria-valuemin="0" [attr.aria-valuemax]="p.total">
                    <span [style.width.%]="p.total ? (p.actual / p.total) * 100 : 4"></span>
                  </div>
                  <p class="m-0 text-sm" role="status"><strong>{{ p.paso || 'Empezando…' }}</strong> · paso {{ p.actual }} de {{ p.total }}</p>
                } @else {
                  <p class="m-0 flex flex-wrap items-center gap-2 text-sm">
                    <span class="mf-badge" [class]="'mf-badge ' + claseEstado[p.estado]">{{ textoEstado[p.estado] }}</span>
                    <span class="mf-tenue">{{ p.fin ?? p.inicio | date: 'dd/MM/yyyy HH:mm' }}</span>
                  </p>
                }
                <ol class="pr-registro" aria-label="Registro del proceso" aria-live="polite">
                  @for (l of ultimas(p); track $index) {
                    <li [attr.data-nivel]="l.nivel"><time>{{ l.hora | date: 'HH:mm:ss' }}</time> {{ l.texto }}</li>
                  }
                </ol>
              } @else if (r.impedimento) {
                <app-alerta nivel="aviso" [mensajes]="[r.impedimento]" />
              } @else {
                <app-alerta nivel="ok" [mensajes]="['Todo listo: al procesar se generan el Excel y el TXT.']" />
              }
              @if (proceso.corriendo() && miProceso()?.estado !== 'corriendo') {
                <p class="mf-ayuda m-0">Hay otro proceso corriendo ({{ nombre(proceso.actual()!.periodo) }}). Se procesa de a uno.</p>
              }
              <div class="flex flex-wrap items-center gap-2">
                @if (miProceso()?.estado === 'corriendo') {
                  <button type="button" class="mf-btn mf-btn-peligro" [disabled]="miProceso()!.cancelar_pedido" (click)="cancelar()">
                    {{ miProceso()!.cancelar_pedido ? 'Cancelando…' : 'Cancelar' }}
                  </button>
                } @else {
                  <button type="button" class="mf-btn" [disabled]="ocupado() || proceso.corriendo() || vacio(r)" (click)="procesar()">Procesar</button>
                }
                <a class="mf-btn mf-btn-suave" [href]="'/api/periodos/' + id() + '/excel'" (click)="avisarExcel()">Descargar Excel de revisión</a>
              </div>
              @for (s of salidas(); track s.carpeta; let ultima = $first) {
                <div class="border-t border-borde pt-3">
                  <p class="m-0 mb-2 text-sm font-semibold">
                    Generado el {{ fechaSalida(s.carpeta) }}
                    @if (ultima) { <span class="mf-badge mf-badge-acento ml-1">Último</span> }
                  </p>
                  <div class="mf-chips">
                    @for (a of s.archivos; track a) {
                      <a class="mf-btn mf-btn-suave mf-btn-mini" [href]="'/api/periodos/' + id() + '/salidas/' + s.carpeta + '/' + a">{{ a }}</a>
                    }
                  </div>
                </div>
              }
              @if (historial().length > 1) {
                <details class="pr-historial border-t border-borde pt-3">
                  <summary>Procesos anteriores ({{ historial().length - 1 }})</summary>
                  <ul>
                    @for (h of historial().slice(1); track h.id) {
                      <li>
                        <details>
                          <summary>
                            {{ h.inicio | date: 'dd/MM/yyyy HH:mm' }}
                            <span [class]="'mf-badge ' + claseEstado[h.estado]">{{ textoEstado[h.estado] }}</span>
                          </summary>
                          <ol class="pr-registro">
                            @for (l of h.registro; track $index) {
                              <li [attr.data-nivel]="l.nivel"><time>{{ l.hora | date: 'HH:mm:ss' }}</time> {{ l.texto }}</li>
                            }
                          </ol>
                        </details>
                      </li>
                    }
                  </ul>
                </details>
              }
            </div>
          </section>
        </div>

        <section class="mf-panel" aria-labelledby="t-earciba">
          <div class="mf-panel-titulo">
            <h2 id="t-earciba">En e-ARCIBA</h2>
            <span class="mf-sub">
              @if (earciba()?.consultado; as c) { Consultado el {{ c | date: 'dd/MM/yyyy HH:mm' }} · } Lo lee el bot desde <a routerLink="/configuracion/agip">Configuración › AGIP y bots</a>; no cambia nada en AGIP.
            </span>
          </div>
          @if (earciba(); as e) {
            @if (!e.consultado) {
              <p class="mf-vacio">Todavía no se consultó e-ARCIBA.</p>
            } @else if (!e.ddjj) {
              <p class="mf-vacio">No hay ninguna DDJJ de este período en e-ARCIBA.</p>
            } @else {
              @let d = e.ddjj;
              <p class="m-0 mb-3 flex flex-wrap items-center gap-2 text-sm">
                <span class="mf-badge" [class]="d.presentada ? 'mf-badge-ok' : 'mf-badge-aviso'">{{ d.estado }}</span>
                @if (d.fecha_presentacion) { <span>el {{ d.fecha_presentacion }}</span> }
                @if (d.tipo) { <span class="mf-tenue">· {{ d.tipo }}</span> }
                @if (d.importada) { <span class="mf-tenue">· cargada por importación</span> }
                @if (d.vencimiento) { <span class="mf-tenue">· vence {{ d.vencimiento }}</span> }
              </p>
              <div class="overflow-x-auto">
                <table class="mf-tabla">
                  <thead><tr><th></th><th class="text-right">e-ARCIBA</th><th class="text-right">Esta página</th><th class="text-right">Diferencia</th></tr></thead>
                  <tbody>
                    @for (f of comparacion(); track f.etiqueta) {
                      <tr>
                        <td>{{ f.etiqueta }}</td>
                        <td class="text-right">{{ f.importe ? (f.suyo | currency: 'ARS' : '$ ') : f.suyo }}</td>
                        <td class="text-right">{{ f.importe ? (f.nuestro | currency: 'ARS' : '$ ') : f.nuestro }}</td>
                        <td class="text-right" [class.font-bold]="f.dif !== 0">
                          @if (f.suyo === null) { — } @else if (f.dif === 0) { <span class="mf-badge mf-badge-ok">Igual</span> }
                          @else { {{ f.importe ? (f.dif | currency: 'ARS' : '$ ') : f.dif }} }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          }
        </section>

        @if (r.notas) {
          <section class="mf-panel" id="notas" aria-labelledby="t-notas" data-tour="notas">
            <div class="mf-panel-titulo">
              <h2 id="t-notas">Notas de crédito</h2>
              <span class="mf-sub">
                No encontradas o con diferencias: {{ r.totales.notas_no_encontradas | currency: 'ARS' : '$ ' }}
                <app-ayuda texto="Se busca el mismo comprobante, CUIT, norma y fecha en todos los períodos cargados. Nunca se cruza por importe." />
              </span>
            </div>
            <div class="cl-filtros" role="group" aria-label="Filtrar notas de crédito">
              @for (f of filtros(r); track f.id) {
                <button type="button" class="cl-filtro" [class.activo]="filtro() === f.id" [class.cl-filtro-alerta]="f.alerta && f.cantidad > 0" [attr.aria-pressed]="filtro() === f.id" (click)="filtrar(f.id)">
                  {{ f.texto }} <span class="cl-filtro-num">{{ f.cantidad }}</span>
                </button>
              }
            </div>
            @if (elegidas().size) {
              <div class="mf-aviso mb-3 flex flex-wrap items-center gap-2">
                <strong>{{ elegidas().size }} {{ elegidas().size === 1 ? 'elegida' : 'elegidas' }}</strong>
                <input class="mf-input !w-auto min-w-48 flex-1" aria-label="Motivo" placeholder="Motivo (opcional)" maxlength="300" [(ngModel)]="motivo" />
                <button type="button" class="mf-btn mf-btn-chico" [disabled]="ocupado()" (click)="decidir('incluir')">Incluir en el TXT</button>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="ocupado()" (click)="decidir('excluir')">Excluir</button>
                <button type="button" class="mf-btn-link" [disabled]="ocupado()" (click)="decidir(null)">Quitar decisión</button>
              </div>
            }
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead>
                  <tr>
                    <th><input type="checkbox" aria-label="Elegir toda la página" [checked]="todasElegidas()" (change)="elegirPagina()" /></th>
                    <th>NC</th><th>Fecha</th><th>CUIT</th><th>Comprobante original</th><th class="num">A deducir</th><th>Búsqueda</th><th>En el TXT</th>
                  </tr>
                </thead>
                <tbody>
                  @for (n of notas().filas; track n.id) {
                    <tr class="mf-fila" [class.mf-fila-activa]="elegidas().has(n.id)" (click)="elegir(n.id)">
                      <td><input type="checkbox" [attr.aria-label]="'Elegir NC ' + corto(n.nro_nc)" [checked]="elegidas().has(n.id)" (click)="$event.stopPropagation()" (change)="elegir(n.id)" /></td>
                      <td class="mono font-semibold">{{ corto(n.nro_nc) }}</td>
                      <td>{{ n.fecha_nc }}</td>
                      <td class="mono">{{ n.documento | cuit }}</td>
                      <td><span class="mono">{{ n.letra }} {{ corto(n.nro_comprobante) }}</span>&ngsp;<span class="mf-tenue">del {{ n.fecha }}</span>
                        @if (deOtroMes(n)) { <span class="mf-badge mf-badge-aviso ml-1" title="El comprobante original es de otro mes. Cómo tratarlas está por definirse: revisalas antes de incluirlas.">Otro mes</span> }
                      </td>
                      <td class="num">{{ n.a_deducir | currency: 'ARS' : '$ ' }}</td>
                      <td class="ar-detalle">
                        <span class="mf-badge" [class]="n.estado === 'encontrada' ? 'mf-badge-ok' : 'mf-badge-aviso'">{{ estados[n.estado] }}</span>
                        @if (n.detalle) { <p>{{ n.detalle }}</p> }
                      </td>
                      <td>
                        <span class="mf-badge" [class]="n.incluida === null ? 'mf-badge-error' : n.incluida ? 'mf-badge-acento' : ''">
                          {{ n.incluida === null ? 'Por decidir' : n.incluida ? 'Incluida' : 'Excluida' }}
                        </span>
                        @if (n.nota) { <p class="mf-ayuda m-0 mt-1 max-w-56 truncate" [title]="n.nota">{{ n.nota }}</p> }
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="8" class="mf-tenue">Ninguna nota de crédito con este filtro.</td></tr>
                  }
                </tbody>
              </table>
            </div>
            <app-paginador [total]="notas().total" [porPagina]="notas().por_pagina" [pagina]="paginaNotas()" (cambiar)="verNotas($event)" />
          </section>
        }

        @if (problemas().total) {
          <section class="mf-panel" id="problemas" aria-labelledby="t-problemas">
            <div class="mf-panel-titulo">
              <h2 id="t-problemas">Errores y avisos</h2>
              <span class="mf-sub">Los datos del contribuyente se completan en la página. Lo demás se corrige en el archivo y se vuelve a cargar.</span>
            </div>
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead><tr><th>Nivel</th><th>Archivo</th><th class="num">Línea o fila</th><th>CUIT</th><th>Problema</th></tr></thead>
                <tbody>
                  @for (p of problemas().filas; track $index) {
                    <tr>
                      <td><span class="mf-badge" [class]="p.nivel === 'error' ? 'mf-badge-error' : 'mf-badge-aviso'">{{ p.nivel === 'error' ? 'Error' : 'Aviso' }}</span></td>
                      <td>{{ nombres[p.archivo] }}</td>
                      <td class="num">{{ p.linea }}</td>
                      <td class="mono">{{ p.documento | cuit }}</td>
                      <td class="ar-detalle w-full">{{ p.mensaje }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <app-paginador [total]="problemas().total" [porPagina]="problemas().por_pagina" [pagina]="paginaProblemas()" (cambiar)="verProblemas($event)" />
          </section>
        }
      }
    } @else if (!error().length) {
      <p class="mf-vacio">Cargando…</p>
    }

    <app-confirm-modal
      [(abierto)]="confirmarNC"
      titulo="¿Reemplazar las notas de crédito?"
      textoConfirmar="Reemplazar"
      [peligro]="true"
      (confirmado)="confirmarReemplazoNC()"
    >
      Se guarda el TXT nuevo y se pierden las decisiones tomadas sobre las notas de crédito de este período. Esta acción no se puede deshacer.
    </app-confirm-modal>
`,
})
export class PeriodoDetalle {
  private api = inject(Api);
  private toast = inject(ToastService);
  id = input.required<string>();

  archivos: { tipo: TipoArchivo; titulo: string; bajada: string; ayuda: string; largo: number }[] = [
    {
      tipo: 'P',
      titulo: 'Percepciones',
      bajada: 'Las percepciones del mes.',
      ayuda:
        'El Excel de percepciones: una fila por operación, con los títulos de las columnas en la primera fila (bajá la plantilla para verlos). También sirve el TXT de AGIP: se toman solo sus percepciones.',
      largo: 226,
    },
    {
      tipo: 'R',
      titulo: 'Retenciones',
      bajada: 'Las retenciones del mes.',
      ayuda:
        'El Excel de retenciones: una fila por operación, con los títulos de las columnas en la primera fila (bajá la plantilla para verlos). También sirve el TXT de AGIP: se toman solo sus retenciones.',
      largo: 226,
    },
    {
      tipo: 'NC',
      titulo: 'Notas de crédito',
      bajada: 'Se cruzan con los comprobantes de todos los períodos cargados.',
      ayuda: 'El TXT con el diseño de registro de notas de crédito de e-ARCIBA. Si lo reemplazás, se pierden las decisiones tomadas.',
      largo: 119,
    },
  ];
  nombres: Record<TipoArchivo, string> = { P: 'Percepciones', R: 'Retenciones', NC: 'Notas de crédito' };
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
  historial = signal<Proceso[]>([]);
  earciba = signal<EnEarciba | null>(null);
  /** e-ARCIBA contra esta página, fila por fila (la diferencia es esta página − e-ARCIBA). */
  comparacion = computed(() => {
    const e = this.earciba();
    if (!e?.ddjj) return [];
    const d = e.ddjj, n = e.nuestro;
    const fila = (etiqueta: string, suyo: number | null, nuestro: number | string, importe: boolean) => {
      const nuestroN = Number(nuestro);
      return { etiqueta, suyo, nuestro: nuestroN, importe, dif: suyo === null ? 0 : Math.round((nuestroN - suyo) * 100) / 100 };
    };
    return [
      fila('Operaciones', d.operaciones, n.operaciones, false),
      fila('Importe de las operaciones', d.importe_operaciones, n.importe_operaciones, true),
      fila('Notas de crédito', d.notas, n.notas, false),
      fila('Importe de las notas de crédito', d.importe_notas, n.importe_notas, true),
      fila('A pagar', d.a_pagar, n.a_pagar, true),
    ];
  });
  protected readonly proceso = inject(ProcesoService);
  /** El proceso de este período: el que corre ahora o el último guardado. */
  miProceso = computed(() => {
    const p = this.proceso.actual();
    return p?.periodo === this.id() ? p : (this.historial()[0] ?? null);
  });
  readonly textoEstado: Record<Proceso['estado'], string> = {
    corriendo: 'Corriendo', terminado: 'Terminado', con_pendientes: 'Con pendientes',
    error: 'Con error', cancelado: 'Cancelado', cortado: 'Cortado',
  };
  readonly claseEstado: Record<Proceso['estado'], string> = {
    corriendo: 'mf-badge-acento', terminado: 'mf-badge-ok', con_pendientes: 'mf-badge-aviso',
    error: 'mf-badge-error', cancelado: 'mf-badge-tenue', cortado: 'mf-badge-aviso',
  };
  /** Qué panel está subiendo (muestra el spinner). */
  subiendo = signal<TipoArchivo | null>(null);
  /** Confirmación antes de pisar las NC ya decididas. */
  confirmarNC = signal(false);
  private pendiente: { tipo: TipoArchivo; archivo: File } | null = null;
  error = signal<string[]>([]);
  filtro = signal<FiltroNotas>('todas');
  motivo = '';

  private readonly titulo = inject(Title);

  constructor() {
    const dejar = this.proceso.escuchar((p) => void this.alTerminar(p));
    inject(DestroyRef).onDestroy(dejar);
    effect(() => this.titulo.setTitle(`${nombrePeriodo(this.id())} · ARCIBA`));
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

  filtros(r: Resumen): { id: FiltroNotas; texto: string; cantidad: number; alerta: boolean }[] {
    return [
      { id: 'todas', texto: 'Todas', cantidad: r.notas, alerta: false },
      { id: 'pendientes', texto: 'Por decidir', cantidad: r.notas_pendientes, alerta: true },
      { id: 'no_encontradas', texto: 'No encontradas o con diferencias', cantidad: r.notas - (r.notas_por_estado['encontrada'] ?? 0), alerta: false },
    ];
  }

  filtrar(filtro: FiltroNotas) {
    this.filtro.set(filtro);
    this.verNotas(1);
  }

  irA(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** El cuadro ya controló la extensión y que tenga contenido. Si pisa NC decididas, confirma antes. */
  recibir(tipo: TipoArchivo, archivo: File) {
    if (tipo === 'NC' && this.resumen()?.archivos.NC) {
      this.pendiente = { tipo, archivo };
      this.confirmarNC.set(true);
      return;
    }
    void this.subir(tipo, archivo);
  }

  confirmarReemplazoNC() {
    const pendiente = this.pendiente;
    this.pendiente = null;
    if (pendiente) void this.subir(pendiente.tipo, pendiente.archivo);
  }

  private async subir(tipo: TipoArchivo, archivo: File) {
    this.subiendo.set(tipo);
    try {
      await this.hacer(async () => {
        const ruta = `periodos/${this.id()}/archivos/${tipo}`;
        const { lineas, ignoradas } = await this.api.put<{ lineas: number; ignoradas: number }>(ruta, archivo, { nombre: archivo.name });
        await this.refrescar();
        void this.api.contarIncompletos();
        const unidad = /\.xlsx$/i.test(archivo.name) ? (lineas === 1 ? 'fila' : 'filas') : lineas === 1 ? 'línea' : 'líneas';
        this.toast.ok(`${this.nombres[tipo]} cargadas`, `${archivo.name}: ${lineas} ${unidad}.`);
        if (ignoradas) {
          const otras = tipo === 'P' ? 'retenciones' : 'percepciones';
          this.toast.aviso(`El TXT también trae ${otras}`, `Se dejaron de lado ${ignoradas}. Cargá el mismo TXT en el cuadro de ${otras}.`);
        }
      });
    } finally {
      this.subiendo.set(null);
    }
  }

  decidir(decision: 'incluir' | 'excluir' | null) {
    const cantidad = this.elegidas().size;
    this.hacer(async () => {
      await this.api.post(`periodos/${this.id()}/notas/decision`, { ids: [...this.elegidas()], decision, nota: this.motivo });
      this.motivo = '';
      await this.refrescar();
      this.toast.ok('Decisión guardada', `${cantidad} ${cantidad === 1 ? 'nota de crédito' : 'notas de crédito'}.`);
    });
  }

  procesar() {
    void this.hacer(async () => {
      await this.proceso.iniciar(this.id());
      this.toast.info('Procesando', 'Podés ir a otra pantalla: el avance se ve arriba.');
    });
  }

  cancelar() {
    void this.hacer(() => this.proceso.cancelar());
  }

  vacio(r: Resumen) {
    return !r.operaciones && !r.notas;
  }

  /** Las últimas líneas del registro, que es lo que interesa mientras corre. */
  ultimas(p: Proceso) {
    return p.registro.slice(-8);
  }

  private async alTerminar(p: Proceso) {
    if (p.periodo !== this.id()) return;
    await this.refrescar();
    if (p.estado === 'terminado') this.toast.ok('Período procesado', p.resultado.carpeta ? `Archivos en la carpeta ${p.resultado.carpeta}.` : '');
    else if (p.estado === 'con_pendientes') this.toast.aviso('Procesado con pendientes', 'Mirá el registro: no se generaron los archivos.');
    else if (p.estado === 'error') this.toast.error('El proceso falló', p.registro.at(-1)?.texto ?? '');
  }

  avisarListado() {
    this.toast.info('Bajando el listado para SAP', 'Mandáselo al sector que carga los datos maestros en San Fernando.');
  }

  /** El comprobante original es de un mes distinto al período (dd/mm/aaaa). */
  deOtroMes(n: Nota) {
    return /^\d{2}\/\d{2}\/\d{4}$/.test(n.fecha) && `${n.fecha.slice(6)}-${n.fecha.slice(3, 5)}` !== this.id();
  }

  avisarExcel() {
    this.toast.info('Bajando el Excel de revisión', 'Se guarda en la carpeta de descargas del navegador.');
  }

  verNotas(pagina: number) {
    this.hacer(() => this.cargarNotas(pagina));
  }

  verProblemas(pagina: number) {
    this.hacer(() => this.cargarProblemas(pagina));
  }

  private async cargarNotas(pagina: number) {
    this.notas.set(await this.api.get(`periodos/${this.id()}/notas`, { pagina, filtro: this.filtro() }));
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
      this.api.get<Proceso[]>(`periodos/${this.id()}/procesos`).then((h) => this.historial.set(h)),
      this.api.get<EnEarciba>(`periodos/${this.id()}/earciba`).then((e) => this.earciba.set(e), () => this.earciba.set(null)),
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
