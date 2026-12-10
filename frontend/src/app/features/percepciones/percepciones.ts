import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import Swal from 'sweetalert2';
import { Api, explicar } from '../../core/services/api';
import { ConfiguracionService } from '../../core/services/arciba.service';
import { ProcesoService } from '../../core/services/proceso.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { Plegable } from '../../shared/components/plegable';
import { nombresMeses } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';

/** Una línea del lote tal como viene del backend. */
interface FilaApi {
  linea: number | null;
  cuit: string;
  fecha: string;
  tipo: string;
  letra: string;
  sucursal: string;
  emision: string;
  monto: string;
  importe: string;
  fecha_emision: string;
  operacion: string;
  alicuota_txt?: string | null;
  alicuota_sap?: string | null;
  en_excel?: boolean | null;
}

interface Revision {
  periodo: string | null;
  lineas: number;
  largo: number;
  avisos: string[];
  filas: FilaApi[];
  observaciones: string[][];
}

interface Generado {
  periodo: string;
  periodo_nombre: string;
  carpeta: string;
  archivos: string[];
}

interface Hecho {
  periodo: string;
  periodo_nombre: string;
  carpeta: string;
  txt: string;
  zip: string;
  zip_sin_hash: string;
  md5: string;
  avisos: string[];
}

/** Una línea en la página: se puede editar, sacar o agregar. */
interface Fila {
  id: number;
  linea: number | null;
  cuit: string;
  fecha: string;
  tipo: string;
  letra: string;
  sucursal: string;
  emision: string;
  monto: number;
  importe: number;
  fecha_emision: string;
  operacion: string;
  /** La alícuota que va en el TXT de 82 posiciones (corregida con el Excel); '' en el de 71. */
  alicuota_txt: string;
  /** La que vino en el TXT, antes de corregirla. */
  alicuota_sap: string;
  /** null: no se cargó Excel. */
  en_excel: boolean | null;
}

/** Lo que se escribe en la fila que se edita (todo texto; las fechas aaaa-mm-dd). */
type Borrador = Omit<Fila, 'id' | 'linea' | 'monto' | 'importe' | 'alicuota_sap' | 'en_excel'> & { monto: string; importe: string };

const TIPOS: Record<string, string> = {
  F: 'Factura',
  R: 'Recibo',
  C: 'Nota de crédito',
  D: 'Nota de débito',
  V: 'Nota de venta',
  E: 'Factura de crédito electrónica',
  H: 'Nota de crédito electrónica',
  I: 'Nota de débito electrónica',
};
const MAXIMO_VISIBLE = 500;

/**
 * Percepciones de ARBA (actividad 7). Lee el lote que exporta SAP, controla cada línea con el
 * diseño de registro de ARBA, muestra las alícuotas que salen de importe ÷ monto y deja
 * corregir a mano las que ARBA no acepta (p. ej. 0,75 → 0,70: nunca se cambian solas).
 * Genera el TXT, el ZIP con el hash en el nombre (lo que hace GenHash), el ZIP sin hash y el
 * Excel. Con el TXT de SAP (82 posiciones) se carga además el Excel: su columna G es la alícuota
 * correcta y reemplaza la del TXT, comprobante por comprobante (sucursal + emisión).
 * Las percepciones son por mes (período AAAAMM0), no por quincena.
 * «Subir a ARBA» abre el recorrido hasta año y mes y frena: no sube nada.
 */
@Component({
  imports: [Alerta, CuitPipe, DecimalPipe, Encabezado, FormsModule, Icono, Plegable, RouterLink],
  styles: `
    .pc-grilla { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 18px; align-items: start; }
    @media (max-width: 1100px) { .pc-grilla { grid-template-columns: minmax(0, 1fr); } }
    .pc-paso { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; font-size: 1rem; font-weight: 800; }
    .pc-num { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--color-marino); color: #fff; font-size: 0.78rem; }
    .pc-zona { display: flex; min-height: 140px; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 16px; border: 2px dashed #c6d2e1; border-radius: 10px; background: #fafbfd; text-align: center; cursor: pointer; }
    .pc-zona:hover, .pc-zona.encima { border-color: var(--color-acento); background: var(--color-info-suave); }
    .pc-zona:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
    .pc-zona p { margin: 0; color: var(--color-tenue); font-size: 0.8rem; }
    .pc-zona .ic { color: var(--color-acento); }
    .pc-dos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 760px) { .pc-dos { grid-template-columns: minmax(0, 1fr); } }
    .pc-cargado { display: flex; min-height: 64px; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--color-borde, #dbe3ee); border-radius: 10px; background: #fff; }
    .pc-excel { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--color-borde, #dbe3ee); border-radius: 10px; background: #fafbfd; }
    .pc-registro { margin: 0; padding: 0; list-style: none; font-size: 0.8rem; display: flex; flex-direction: column; gap: 3px; }
    .pc-registro li.ok { color: var(--color-ok-texto, #11683a); }
    .pc-registro li.aviso { color: var(--color-aviso-texto); font-weight: 600; }
    .pc-registro li.error { color: var(--color-error-texto); font-weight: 600; }
    .pc-cifras { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
    @media (max-width: 700px) { .pc-cifras { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .pc-cifra { padding: 10px 12px; border: 1px solid var(--color-borde); border-radius: 8px; background: var(--color-panel-alt); }
    .pc-cifra span { display: block; color: var(--color-tenue); font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; }
    .pc-cifra b { font-size: 1.05rem; }
    .pc-cifra.mal b { color: var(--color-aviso-texto); }
    .pc-aviso { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 10px 14px; border: 1px solid var(--color-aviso-borde, #f0d9a8); border-left-width: 4px; border-radius: 8px; background: var(--color-aviso-suave, #fff8e6); color: var(--color-aviso-texto); font-size: 0.88rem; }
    .pc-aviso p { flex: 1 1 260px; margin: 0; }
    .pc-tabla td { vertical-align: middle; }
    .pc-tabla tr.obs td { background: #fff4e5; }
    .pc-tabla tr.rechazo td { background: #fdecec; }
    .pc-tabla tr.fuera td:not(.pc-acciones) { color: var(--color-tenue); text-decoration: line-through; }
    .pc-tabla input, .pc-tabla select { width: 100%; min-width: 0; min-height: 34px; padding: 4px 6px; font-size: 0.84rem; }
    .pc-tabla input.num { text-align: right; }
    .pc-acciones { width: 1%; white-space: nowrap; text-align: right; }
    .pc-icono { display: inline-grid; place-items: center; width: 32px; height: 32px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--color-tenue); cursor: pointer; }
    .pc-icono:hover:not(:disabled) { border-color: var(--color-borde); background: var(--color-panel-alt); }
    .pc-icono.peligro:hover { color: var(--color-error-texto); }
    .pc-icono.ok { color: var(--color-ok-texto); }
    .pc-obs { color: var(--color-aviso-texto); font-size: 0.78rem; line-height: 1.3; }
    .pc-etiqueta { display: inline-block; margin-left: 6px; padding: 1px 7px; border-radius: 999px; background: var(--color-aviso-suave, #fff3d6); color: var(--color-aviso-texto); font-size: 0.7rem; font-weight: 700; text-decoration: none; white-space: nowrap; }
    .pc-etiqueta.rojo { background: #fde2e2; color: var(--color-error-texto); }
    .pc-nombre { padding: 8px 10px; border-radius: 6px; background: var(--color-panel-alt); font-size: 0.8rem; word-break: break-all; }
    .pc-archivos { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
    .pc-archivos a { display: flex; align-items: flex-start; gap: 8px; font-size: 0.86rem; word-break: break-all; }
    .pc-archivos small { display: block; color: var(--color-tenue); }
    .pc-chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .pc-chip { padding: 4px 12px; border-radius: 999px; background: #eef2f7; font-size: 0.85rem; }
    .pc-chip b { font-size: 1rem; margin-right: 2px; }
    .pc-chip.ok { background: var(--color-ok-suave, #e3f5ea); color: var(--color-ok-texto, #11683a); }
    .pc-chip.aviso { background: var(--color-aviso-suave, #fff3d6); color: var(--color-aviso-texto); }
    .pc-reemplazo s { color: var(--color-tenue); }
    .pc-reemplazo .pc-flecha { margin: 0 4px; color: var(--color-tenue); }
    .pc-reemplazo .pc-nueva { padding: 1px 6px; border-radius: 4px; background: var(--color-ok-suave, #e3f5ea); color: var(--color-ok-texto, #11683a); }
    .pc-reemplazo tr.sin td { background: #fffaf0; }
    .pc-falta { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px; border-radius: 8px; background: var(--color-aviso-suave, #fff3d6); }
    .pc-falta p { margin: 0; flex: 1; min-width: 16rem; }
    .pc-notas { font-size: 0.85rem; color: var(--color-tenue); }
    .pc-notas summary { cursor: pointer; font-weight: 600; }
    .pc-notas ul { margin: 6px 0 0; padding-left: 18px; }
    .pc-alic { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .pc-alic select { width: 7rem; }
  `,
  template: `
    <app-encabezado
      titulo="ARBA Percepciones"
      bajada="Actividad 7. Cargá el TXT de SAP y el Excel: la alícuota de la columna G reemplaza la del TXT. Salen el TXT y el ZIP con el nombre de ARBA y el ZIP con el hash (lo que hace GenHash)."
    />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <div class="pc-grilla">
      <div class="flex min-w-0 flex-col gap-4">
        <section class="mf-panel" aria-labelledby="p-txt">
          <h2 id="p-txt" class="pc-paso"><span class="pc-num">1</span> TXT y Excel de percepciones</h2>
          <div class="pc-dos">
            @if (archivo(); as f) {
              <div class="pc-cargado">
                <app-icono nombre="archivo" [tamano]="22" />
                <span class="min-w-0 flex-1"><small class="mf-sub block">TXT de SAP</small><strong class="block truncate" [title]="f.name">{{ f.name }}</strong></span>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="entrada.click()" aria-label="Reemplazar el TXT"><app-icono nombre="refrescar" [tamano]="15" /></button>
                <button type="button" class="mf-x" (click)="quitarTxt()" aria-label="Quitar el TXT" title="Quitar">×</button>
              </div>
            } @else {
              <div class="pc-zona" [class.encima]="encima()" role="button" tabindex="0" aria-label="Cargar el TXT de percepciones"
                (click)="entrada.click()" (keydown.enter)="entrada.click()" (keydown.space)="$event.preventDefault(); entrada.click()"
                (dragover)="$event.preventDefault(); encima.set(true)" (dragleave)="encima.set(false)" (drop)="soltar($event)">
                <app-icono class="ic" nombre="subir" [tamano]="28" [trazo]="1.75" />
                <strong>TXT de percepciones (el que exporta SAP) <span class="text-[var(--color-error)]" title="Obligatorio">*</span></strong>
                <p>El de SAP (82 posiciones, con alícuota) o el diseño de ARBA de 71.</p>
                <p><span class="font-semibold text-[var(--color-acento-texto)]">Arrastralo acá</span> o hacé clic</p>
              </div>
            }
            @if (excel(); as x) {
              <div class="pc-cargado">
                <app-icono nombre="planilla" [tamano]="22" />
                <span class="min-w-0 flex-1"><small class="mf-sub block">Excel con las alícuotas (columna G)</small><strong class="block truncate" [title]="x.name">{{ x.name }}</strong></span>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="entradaExcel.click()" aria-label="Reemplazar el Excel"><app-icono nombre="refrescar" [tamano]="15" /></button>
                <button type="button" class="mf-x" (click)="quitarExcel()" aria-label="Quitar el Excel" title="Quitar">×</button>
              </div>
            } @else {
              <div class="pc-zona" [class.encima]="encimaExcel()" role="button" tabindex="0" aria-label="Cargar el Excel con las alícuotas"
                (click)="entradaExcel.click()" (keydown.enter)="entradaExcel.click()" (keydown.space)="$event.preventDefault(); entradaExcel.click()"
                (dragover)="$event.preventDefault(); encimaExcel.set(true)" (dragleave)="encimaExcel.set(false)" (drop)="soltarExcel($event)">
                <app-icono class="ic" nombre="planilla" [tamano]="28" [trazo]="1.75" />
                <strong>Excel con las alícuotas <span class="text-[var(--color-error)]" title="Obligatorio">*</span></strong>
                <p>El que acompaña al TXT: la columna G va en lugar de la alícuota del TXT.</p>
                <p><span class="font-semibold text-[var(--color-acento-texto)]">Arrastralo acá</span> o hacé clic</p>
              </div>
            }
          </div>
          <input #entrada type="file" hidden accept=".txt,text/plain" (change)="elegir($event)" />
          <input #entradaExcel type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" (change)="elegirExcel($event)" />

          @if (revision(); as r) {
            <div class="pc-cifras mt-4">
              <div class="pc-cifra"><span>Líneas</span><b>{{ activas().length | number }}</b></div>
              <div class="pc-cifra"><span>Monto imponible</span><b>{{ totalMonto() | number: '1.2-2' }}</b></div>
              <div class="pc-cifra"><span>Percepción</span><b>{{ totalImporte() | number: '1.2-2' }}</b></div>
              <div class="pc-cifra" [class.mal]="conObservaciones()"><span>Con observaciones</span><b>{{ conObservaciones() | number }}</b></div>
            </div>
            @if (sacadas().length; as n) {
              <div class="pc-aviso mt-3" role="status">
                <p>{{ n === 1 ? 'Se sacó 1 línea' : 'Se sacaron ' + n + ' líneas' }} con fecha fuera de {{ nombrePeriodo() }}: {{ detalle(sacadas()) }}. Se genera igual, sin {{ n === 1 ? 'ella' : 'ellas' }}.</p>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" (click)="incluirFuera(true)">{{ n === 1 ? 'Traerla igual' : 'Traerlas igual' }}</button>
              </div>
            }
            @if (fueraIncluidas().length; as n) {
              <div class="pc-aviso mt-3" role="status">
                <p>{{ n === 1 ? 'Va 1 línea' : 'Van ' + n + ' líneas' }} con fecha fuera de {{ nombrePeriodo() }}: {{ detalle(fueraIncluidas()) }}. ARBA la va a rechazar si no corresponde al período.</p>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" (click)="incluirFuera(false)">{{ n === 1 ? 'Sacarla' : 'Sacarlas' }}</button>
              </div>
            }
            @if (!sap() && r.avisos.length) {
              <details class="pc-notas mt-3"><summary>{{ r.avisos.length === 1 ? '1 nota de la lectura' : r.avisos.length + ' notas de la lectura' }}</summary>
                <ul>@for (a of r.avisos; track a) { <li>{{ a }}</li> }</ul></details>
            }
          }
        </section>

        @if (revision() && sap()) {
          <app-plegable titulo="Reemplazo de alícuotas" clave="perc-reemplazo" [resumen]="resumenReemplazo()"
            sub="La alícuota del TXT se cambia por la de la columna G del Excel, comprobante por comprobante.">
            @if (!excel()) {
              <div class="pc-falta">
                <p><b>Todavía no se reemplazó nada.</b> El TXT trae la alícuota de SAP ({{ alicuotasSap() }}). Cargá el Excel y su columna G va en lugar de esa.</p>
                <button type="button" class="mf-btn mf-btn-chico" (click)="entradaExcel.click()"><app-icono nombre="subir" [tamano]="15" /> Cargar Excel</button>
              </div>
            } @else {
              <div class="pc-chips">
                <span class="pc-chip ok"><b>{{ reemplazadas().length }}</b> reemplazadas</span>
                <span class="pc-chip"><b>{{ iguales().length }}</b> ya estaban bien</span>
                @if (sinExcel().length) { <span class="pc-chip aviso"><b>{{ sinExcel().length }}</b> no están en el Excel (quedan como vinieron)</span> }
              </div>
              <div class="mf-scroll mt-3">
                <table class="mf-tabla pc-reemplazo">
                  <thead><tr><th>#</th><th>Comprobante</th><th>Alícuota: TXT → Excel</th><th>CUIT</th><th class="num">Monto</th><th class="num">Percepción</th></tr></thead>
                  <tbody>
                    @for (f of filasReemplazo(); track f.id) {
                      <tr [class.sin]="f.en_excel === false">
                        <td class="mf-tenue">{{ f.linea ?? 'nueva' }}</td>
                        <td class="mono whitespace-nowrap">{{ f.sucursal }}-{{ f.emision }}</td>
                        <td class="mono whitespace-nowrap">
                          @if (f.en_excel === false) { {{ f.alicuota_txt }} <span class="pc-etiqueta">No está en el Excel</span> }
                          @else if (f.alicuota_sap !== f.alicuota_txt) { <s>{{ f.alicuota_sap }}</s> <span class="pc-flecha" aria-label="se cambia por">→</span> <b class="pc-nueva">{{ f.alicuota_txt }}</b> }
                          @else { {{ f.alicuota_txt }} <span class="mf-tenue">· igual</span> }
                        </td>
                        <td class="mono whitespace-nowrap">{{ f.cuit }}</td>
                        <td class="num">{{ f.monto | number: '1.2-2' }}</td>
                        <td class="num">{{ f.importe | number: '1.2-2' }}</td>
                      </tr>
                    } @empty {
                      <tr><td colspan="6" class="mf-tenue">Ninguna alícuota cambió: las del TXT ya coincidían con el Excel.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
              <div class="mt-2 flex flex-wrap items-center gap-3 text-sm">
                <label class="flex items-center gap-1"><input type="checkbox" [ngModel]="verTodas()" (ngModelChange)="verTodas.set($event)" /> Mostrar también las que no cambiaron</label>
              </div>
              @if (revision()!.avisos.length) {
                <details class="pc-notas mt-3"><summary>Detalle del cruce ({{ revision()!.avisos.length }})</summary>
                  <ul>@for (a of revision()!.avisos; track a) { <li>{{ a }}</li> }</ul></details>
              }
            }
          </app-plegable>
        }

        @if (revision()) {
          <app-plegable titulo="Alícuotas por grupo" clave="perc-alicuotas" [cerradoAlEmpezar]="true" [resumen]="resumenGrupos()"
            sub="Salen de percepción ÷ monto. Las que ARBA no acepta se cambian a mano: nunca se redondean solas.">
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead><tr><th class="num">Alícuota</th><th class="num">Líneas</th><th class="num">Monto imponible</th><th class="num">Percepción</th><th>Estado</th><th><span class="sr-only">Corregir</span></th></tr></thead>
                <tbody>
                  @for (g of grupos(); track g.clave) {
                    <tr [class.mf-fila-activa]="!g.permitida">
                      <td class="num font-semibold">{{ g.alicuota === null ? '—' : (g.alicuota | number: '1.2-2') }}</td>
                      <td class="num">{{ g.lineas | number }}</td>
                      <td class="num">{{ g.monto | number: '1.2-2' }}</td>
                      <td class="num">{{ g.importe | number: '1.2-2' }}</td>
                      <td>
                        @if (g.permitida) { <span class="mf-badge mf-badge-ok">La acepta ARBA</span> }
                        @else { <span class="mf-badge mf-badge-aviso">No está en la lista</span> }
                      </td>
                      <td class="pc-acciones">
                        @if (!g.permitida && g.alicuota !== null) {
                          <span class="pc-alic">
                            <label class="sr-only" [for]="'cambiar-' + g.clave">Cambiar {{ g.clave }} por</label>
                            <select class="mf-select" [id]="'cambiar-' + g.clave" #nueva>
                              <option value="">Cambiar por…</option>
                              @for (p of permitidas(); track p) { <option [value]="p">{{ p | number: '1.2-2' }}</option> }
                            </select>
                            <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" [disabled]="editando() !== null" (click)="cambiarAlicuota(g.clave, nueva.value)">Aplicar</button>
                          </span>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <details class="mt-3">
              <summary class="cursor-pointer text-sm font-semibold">Alícuotas que acepta ARBA ({{ permitidas().length }})</summary>
              <div class="mt-2 flex flex-wrap items-end gap-2">
                <label class="mf-campo min-w-0 flex-1"><span>Separadas por espacio</span>
                  <input class="mf-input mono" [(ngModel)]="textoPermitidas" />
                </label>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="guardarPermitidas()">Guardar</button>
              </div>
              <p class="mf-sub mt-1 mb-0">La lista inicial es una base: agregá o sacá según lo que ARBA acepte (por ejemplo, 0,75 fue rechazada).</p>
            </details>
          </app-plegable>

          <app-plegable titulo="Todas las líneas" clave="perc-lineas" [cerradoAlEmpezar]="true"
            [resumen]="activas().length + ' líneas' + (conObservaciones() ? ' · ' + conObservaciones() + ' con observaciones' : '')"
            sub="Podés editar, agregar o sacar líneas antes de generar">
            <ng-container acciones>
              <label class="flex items-center gap-1 text-sm"><input type="checkbox" [ngModel]="soloObs()" (ngModelChange)="soloObs.set($event)" /> Solo con observaciones</label>
              <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" [disabled]="editando() !== null" (click)="agregar()"><app-icono nombre="mas" [tamano]="15" /> Agregar línea</button>
            </ng-container>
            <div class="mf-scroll">
              <table class="mf-tabla pc-tabla">
                <thead><tr>
                  <th>#</th><th>CUIT</th><th>Fecha</th><th>Tipo</th><th>Letra</th><th>Suc.</th><th>Emisión</th>
                  <th class="num">Monto imponible</th><th class="num">Percepción</th><th class="num">Alíc.</th><th>F. emisión</th><th>Op.</th>
                  <th><span class="sr-only">Acciones</span></th>
                </tr></thead>
                <tbody>
                  @for (f of visibles(); track f.id) {
                    @if (editando() === f.id) {
                      <tr class="mf-fila-activa" (keydown.enter)="$event.preventDefault(); guardarFila()" (keydown.escape)="cancelarFila()">
                        <td class="mf-tenue">{{ f.linea ?? 'nueva' }}</td>
                        <td><input class="mf-input mono" aria-label="CUIT" placeholder="30-12345678-9" [(ngModel)]="borrador.cuit" /></td>
                        <td><input class="mf-input" type="date" aria-label="Fecha de percepción" [(ngModel)]="borrador.fecha" /></td>
                        <td><select class="mf-select" aria-label="Tipo de comprobante" [(ngModel)]="borrador.tipo">
                          @for (t of tipos; track t[0]) { <option [value]="t[0]">{{ t[0] }} · {{ t[1] }}</option> }
                        </select></td>
                        <td><select class="mf-select" aria-label="Letra" [(ngModel)]="borrador.letra">
                          <option value="A">A</option><option value="B">B</option><option value="C">C</option><option value=" ">—</option>
                        </select></td>
                        <td><input class="mf-input mono" aria-label="Sucursal" inputmode="numeric" [(ngModel)]="borrador.sucursal" /></td>
                        <td><input class="mf-input mono" aria-label="Número de emisión" inputmode="numeric" [(ngModel)]="borrador.emision" /></td>
                        <td><input class="mf-input num" aria-label="Monto imponible" inputmode="decimal" [(ngModel)]="borrador.monto" /></td>
                        <td><input class="mf-input num" aria-label="Percepción" inputmode="decimal" [(ngModel)]="borrador.importe" /></td>
                        <td class="num">
                          @if (sap()) { <input class="mf-input num mono w-[5.5rem]" aria-label="Alícuota del TXT" placeholder="02.50" [(ngModel)]="borrador.alicuota_txt" /> }
                          @else { {{ alicuotaBorrador() }} }
                        </td>
                        <td><input class="mf-input" type="date" aria-label="Fecha de emisión" [(ngModel)]="borrador.fecha_emision" /></td>
                        <td><select class="mf-select" aria-label="Tipo de operación" [(ngModel)]="borrador.operacion">
                          <option value="A">A · Alta</option><option value="B">B · Baja</option><option value="M">M · Modificación</option>
                        </select></td>
                        <td class="pc-acciones">
                          <button type="button" class="pc-icono ok" title="Guardar la línea" aria-label="Guardar la línea" (click)="guardarFila()"><app-icono nombre="ok" [tamano]="17" /></button>
                          <button type="button" class="pc-icono" title="Cancelar" aria-label="Cancelar" (click)="cancelarFila()"><app-icono nombre="cerrar" [tamano]="17" /></button>
                        </td>
                      </tr>
                    } @else {
                      <tr [class.fuera]="!incluida(f)" [class.obs]="incluida(f) && observaciones().get(f.id)?.length" [class.rechazo]="rechazadas().has(f.linea ?? -1)">
                        <td class="mf-tenue">{{ f.linea ?? 'nueva' }}</td>
                        <td class="mono whitespace-nowrap">{{ f.cuit }}</td>
                        <td class="whitespace-nowrap">{{ f.fecha }} @if (fuera(f)) { <span class="pc-etiqueta">Fuera del período</span> }</td>
                        <td [title]="tipoNombre(f.tipo)">{{ f.tipo }}</td>
                        <td>{{ f.letra.trim() || '—' }}</td>
                        <td class="mono">{{ f.sucursal }}</td>
                        <td class="mono">{{ f.emision }}</td>
                        <td class="num">{{ f.monto | number: '1.2-2' }}</td>
                        <td class="num">{{ f.importe | number: '1.2-2' }}</td>
                        <td class="num whitespace-nowrap">
                          @if (f.alicuota_txt) {
                            @if (f.alicuota_sap && f.alicuota_sap !== f.alicuota_txt) { <s class="mf-tenue">{{ f.alicuota_sap }}</s> → <b>{{ f.alicuota_txt }}</b> }
                            @else { {{ f.alicuota_txt }} }
                            @if (f.en_excel === false) { <span class="pc-etiqueta" title="No está en el Excel: queda la alícuota del TXT">Sin Excel</span> }
                          } @else { {{ alicuota(f) === null ? '—' : (alicuota(f) | number: '1.2-2') }} }
                        </td>
                        <td class="whitespace-nowrap">{{ f.fecha_emision || '—' }}</td>
                        <td>{{ f.operacion }}</td>
                        <td class="pc-acciones">
                          @if (fuera(f)) {
                            <button type="button" class="mf-btn mf-btn-suave mf-btn-mini mr-1" (click)="alternarFuera(f)">{{ incluida(f) ? 'Sacar' : 'Traer igual' }}</button>
                          }
                          <button type="button" class="pc-icono" title="Editar" aria-label="Editar la línea" [disabled]="editando() !== null" (click)="editar(f)"><app-icono nombre="editar" [tamano]="16" /></button>
                          <button type="button" class="pc-icono peligro" title="Borrar" aria-label="Borrar la línea" [disabled]="editando() !== null" (click)="borrar(f)"><app-icono nombre="basura" [tamano]="16" /></button>
                        </td>
                      </tr>
                      @if (incluida(f) && (observaciones().get(f.id)?.length || rechazadas().has(f.linea ?? -1))) {
                        <tr [class.obs]="true">
                          <td></td>
                          <td colspan="12" class="pc-obs">
                            @if (rechazadas().has(f.linea ?? -1)) { <span class="pc-etiqueta rojo">Rechazada por ARBA</span> }
                            {{ (observaciones().get(f.id) ?? []).join(' ') }}
                          </td>
                        </tr>
                      }
                    }
                  }
                  @if (filtradas().length > visibles().length) {
                    <tr><td colspan="13" class="mf-tenue">Se muestran {{ visibles().length }} de {{ filtradas().length }} líneas. Tildá «Solo con observaciones» para ver las que hay que corregir.</td></tr>
                  }
                  <tr class="font-bold"><td colspan="7">Totales</td><td class="num">{{ totalMonto() | number: '1.2-2' }}</td><td class="num">{{ totalImporte() | number: '1.2-2' }}</td><td colspan="4"></td></tr>
                </tbody>
              </table>
            </div>
          </app-plegable>

          <app-plegable titulo="Rechazos de ARBA" clave="perc-rechazos" [cerradoAlEmpezar]="true" [resumen]="rechazadas().size ? rechazadas().size + ' marcadas' : ''"
            sub="Si ARBA rechazó el lote, pegá acá lo que muestra: se marcan las líneas que nombra.">
            <textarea class="mf-input mono w-full" rows="4" aria-label="Texto de los rechazos de ARBA" placeholder="Línea 12: la alícuota no corresponde…"
              [ngModel]="textoRechazos()" (ngModelChange)="textoRechazos.set($event)"></textarea>
            @if (textoRechazos().trim()) {
              <p class="mf-sub mt-2 mb-0">
                @if (rechazadas().size) { Se marcaron en rojo {{ rechazadas().size }} líneas: {{ [...rechazadas()].slice(0, 20).join(', ') }}. }
                @else { No encontré números de línea en el texto («línea 12», «registro 12» o un número al principio del renglón). }
              </p>
            }
          </app-plegable>
        }
      </div>

      <aside class="flex flex-col gap-4">
        <form class="mf-panel flex flex-col gap-3" aria-labelledby="p-gen" (ngSubmit)="generar()">
          <h2 id="p-gen" class="pc-paso m-0"><span class="pc-num">2</span> Período y lote</h2>
          <div class="grid grid-cols-[1fr_5.5rem] gap-3">
            <label class="mf-campo"><span>Mes</span>
              <select class="mf-select" name="mes" [ngModel]="mes()" (ngModelChange)="mes.set(+$event)">
                @for (m of meses; track m) { <option [ngValue]="$index + 1">{{ m }}</option> }
              </select>
            </label>
            <label class="mf-campo"><span>Año</span><input class="mf-input" type="number" name="anio" min="2020" max="2100" [ngModel]="anio()" (ngModelChange)="anio.set(+$event)" /></label>
          </div>
          <p class="mf-sub m-0">Presentación mensual: van todas las percepciones del mes.</p>
          <div class="grid grid-cols-[1fr_5.5rem] gap-3">
            <label class="mf-campo"><span>Actividad</span>
              <select class="mf-select" name="act" [ngModel]="actividad()" (ngModelChange)="actividad.set($event)">
                <option value="P7">P7 · método percibido</option>
                <option value="D7">D7 · método devengado</option>
              </select>
            </label>
            <label class="mf-campo"><span>Lote</span><input class="mf-input" type="number" name="lote" min="1" max="99" [ngModel]="lote()" (ngModelChange)="lote.set(+$event)" /></label>
          </div>
          <p class="mf-sub m-0">CUIT del agente: <b class="mono">{{ cuitAgente() | cuit }}</b></p>
          <div class="pc-nombre mono" title="Nombre del TXT; el ZIP lleva además el hash">{{ nombreArba() }}_‹hash›.zip</div>
          @if (conObservaciones()) {
            <p class="mf-sub m-0 text-[var(--color-aviso-texto)]">Hay {{ conObservaciones() }} líneas con observaciones: se genera igual y quedan en naranja en el Excel.</p>
          }
          @if (archivo() && sap() && !excel()) {
            <p class="mf-sub m-0 text-[var(--color-aviso-texto)]">Falta el Excel con las alícuotas.</p>
          }
          <button class="mf-btn w-full" [disabled]="!archivo() || (sap() && !excel()) || generando() || editando() !== null || !activas().length"
            [title]="editando() !== null ? 'Guardá o cancelá la línea que estás editando' : ''">
            <app-icono nombre="planilla" [tamano]="16" /> {{ generando() ? 'Generando…' : 'Generar TXT, ZIP y Excel' }}
          </button>
        </form>

        @if (hecho(); as h) {
          <section class="mf-panel flex flex-col gap-3" aria-labelledby="p-listo">
            <h2 id="p-listo" class="pc-paso m-0"><span class="pc-num">3</span> Listo · {{ h.periodo_nombre }}</h2>
            <ul class="pc-archivos">
              <li><a [href]="enlace(h.periodo, h.carpeta, h.zip)" [download]="h.zip"><app-icono nombre="descargar" [tamano]="15" />
                <span><b>ZIP para cargar en ARBA</b><small>{{ h.zip }}</small></span></a></li>
              <li><a [href]="enlace(h.periodo, h.carpeta, h.zip_sin_hash)" [download]="h.zip_sin_hash"><app-icono nombre="descargar" [tamano]="15" />
                <span>ZIP sin hash<small>Por si ARBA no toma el hash de acá: pasalo por GenHash.</small></span></a></li>
              <li><a [href]="enlace(h.periodo, h.carpeta, h.txt)" [download]="h.txt"><app-icono nombre="descargar" [tamano]="15" /> <span>TXT · {{ h.txt }}</span></a></li>
              <li><a [href]="enlace(h.periodo, h.carpeta, 'Percepciones ' + h.periodo + '.xlsx')" [download]="'Percepciones ' + h.periodo + '.xlsx'"><app-icono nombre="descargar" [tamano]="15" /> <span>Excel de revisión</span></a></li>
            </ul>
            <p class="mf-sub m-0">Hash (MD5 del ZIP): <span class="mono break-all">{{ h.md5 }}</span></p>
            @for (a of h.avisos; track a) { <app-alerta nivel="aviso" [mensajes]="[a]" /> }
            <p class="mf-sub m-0">El bot inicia sesión en ARBA, llega a la actividad 7 con el año y el mes, queda quieto 5 segundos y <b>frena</b>: lo que sigue ya genera la percepción y lo hacés vos.</p>
            <button type="button" class="mf-btn w-full" [disabled]="proceso.corriendo()" (click)="subirArba(h.periodo, h.periodo_nombre)">
              <app-icono nombre="navegador" [tamano]="16" /> Subir a ARBA
            </button>
          </section>
        }

        @if (procesoArba(); as p) {
          <section class="mf-panel flex flex-col gap-2" aria-labelledby="p-bot" aria-live="polite">
            <div class="flex items-center justify-between gap-2">
              <h2 id="p-bot" class="m-0 text-base font-bold">Bot de ARBA</h2>
              @switch (p.estado) {
                @case ('corriendo') { <span class="mf-badge mf-badge-acento">{{ p.paso || 'Corriendo' }}</span> }
                @case ('terminado') { <span class="mf-badge mf-badge-ok">Frenó en el formulario</span> }
                @case ('error') { <span class="mf-badge mf-badge-error">Frenó</span> }
                @default { <span class="mf-badge mf-badge-tenue">{{ p.estado }}</span> }
              }
            </div>
            <ul class="pc-registro">
              @for (l of p.registro.slice(-8); track $index) { <li [class]="l.nivel">{{ l.texto }}</li> }
            </ul>
            @if (p.estado === 'corriendo') {
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico self-start" (click)="proceso.cancelar()">Cancelar</button>
            }
            <a class="text-sm" routerLink="/automatizacion">Ver capturas y registro completo</a>
          </section>
        }
      </aside>
    </div>

    <section class="mf-panel mt-4" aria-labelledby="p-hist">
      <div class="mf-panel-titulo"><h2 id="p-hist">Historial</h2><span class="mf-sub">Lo generado, para volver a descargarlo.</span></div>
      @if (!generados().length) {
        <p class="mf-vacio m-0">Todavía no generaste ningún lote de percepciones.</p>
      } @else {
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>Período</th><th>Generado</th><th>Archivos</th></tr></thead>
            <tbody>
              @for (g of generados(); track g.carpeta) {
                <tr [class.mf-fila-activa]="hecho()?.carpeta === g.carpeta">
                  <td class="font-semibold whitespace-nowrap">{{ g.periodo_nombre }}</td>
                  <td class="whitespace-nowrap">{{ fechaCarpeta(g.carpeta) }}</td>
                  <td><span class="flex flex-wrap gap-x-3 gap-y-1">
                    @for (a of g.archivos; track a) { <a [href]="enlace(g.periodo, g.carpeta, a)" [download]="a">{{ a }}</a> }
                  </span></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class Percepciones {
  private readonly api = inject(Api);
  private readonly config = inject(ConfiguracionService);
  private readonly toast = inject(ToastService);
  protected readonly proceso = inject(ProcesoService);
  protected readonly meses = nombresMeses;
  protected readonly tipos = Object.entries(TIPOS);
  protected readonly error = signal<string[]>([]);
  protected readonly archivo = signal<File | null>(null);
  protected readonly excel = signal<File | null>(null);
  /** El TXT es el de SAP (82 posiciones, con alícuota). */
  protected readonly sap = computed(() => this.revision()?.largo === 82);
  protected readonly procesoArba = computed(() => {
    const p = this.proceso.actual();
    return p && p.titulo.startsWith('Recorrido en ARBA · percepciones') ? p : null;
  });
  protected readonly revision = signal<Revision | null>(null);
  protected readonly hecho = signal<Hecho | null>(null);
  protected readonly generados = signal<Generado[]>([]);
  protected readonly generando = signal(false);
  protected readonly encima = signal(false);
  protected readonly encimaExcel = signal(false);
  protected readonly cuitAgente = signal('');
  protected readonly permitidas = signal<number[]>([]);
  protected textoPermitidas = '';
  protected readonly soloObs = signal(false);
  protected readonly textoRechazos = signal('');

  private readonly hoy = new Date();
  protected readonly mes = signal(this.hoy.getMonth() || 12);
  protected readonly anio = signal(this.hoy.getMonth() ? this.hoy.getFullYear() : this.hoy.getFullYear() - 1);
  protected readonly actividad = signal<'P7' | 'D7'>('P7');
  protected readonly lote = signal(1);

  protected readonly filas = signal<Fila[]>([]);
  private readonly traidas = signal<ReadonlySet<number>>(new Set());
  /** Las observaciones del diseño de ARBA, por id de fila (las calcula el backend). */
  protected readonly observaciones = signal<Map<number, string[]>>(new Map());
  protected readonly editando = signal<number | null>(null);
  protected borrador: Borrador = this.vacio();
  private siguienteId = 1;
  private demora: ReturnType<typeof setTimeout> | undefined;
  private pedido = 0;

  /** Siempre mensual: AAAAMM0. */
  protected readonly periodo = computed(() => `${this.anio()}${String(this.mes()).padStart(2, '0')}0`);
  protected readonly nombrePeriodo = computed(() => `${this.meses[this.mes() - 1].toLowerCase()} ${this.anio()}`);
  protected readonly activas = computed(() => this.filas().filter((f) => this.incluida(f)));
  protected readonly sacadas = computed(() => this.filas().filter((f) => !this.incluida(f)));
  protected readonly fueraIncluidas = computed(() => this.activas().filter((f) => this.fuera(f)));
  protected readonly totalMonto = computed(() => this.activas().reduce((t, f) => t + f.monto, 0));
  protected readonly totalImporte = computed(() => this.activas().reduce((t, f) => t + f.importe, 0));
  protected readonly conObservaciones = computed(() => this.activas().filter((f) => this.observaciones().get(f.id)?.length).length);
  protected readonly filtradas = computed(() =>
    this.soloObs()
      ? this.filas().filter((f) => this.observaciones().get(f.id)?.length || this.rechazadas().has(f.linea ?? -1) || f.id === this.editando())
      : this.filas(),
  );
  protected readonly visibles = computed(() => this.filtradas().slice(0, MAXIMO_VISIBLE));

  /** Las líneas que nombra el texto de rechazos que pegó el usuario. */
  protected readonly rechazadas = computed(() => {
    const numeros = new Set<number>();
    for (const renglon of this.textoRechazos().split('\n')) {
      for (const m of renglon.matchAll(/(?:l[ií]nea|registro|fila|renglón|renglon|nro\.?)\s*:?\s*(\d+)/gi)) numeros.add(+m[1]);
      const inicio = renglon.match(/^\s*(\d{1,6})\s*[-:;|)]/);
      if (inicio) numeros.add(+inicio[1]);
    }
    return numeros;
  });

  /** Las alícuotas que aparecen, con cuántas líneas y si ARBA las acepta. */
  protected readonly verTodas = signal(false);
  protected readonly reemplazadas = computed(() => this.filas().filter((f) => f.en_excel && f.alicuota_sap && f.alicuota_sap !== f.alicuota_txt));
  protected readonly iguales = computed(() => this.filas().filter((f) => f.en_excel && f.alicuota_sap === f.alicuota_txt));
  protected readonly sinExcel = computed(() => this.filas().filter((f) => f.en_excel === false));
  /** Primero las que cambiaron, después las que no están en el Excel; con «ver todas», también las iguales. */
  protected readonly filasReemplazo = computed(() => [...this.reemplazadas(), ...this.sinExcel(), ...(this.verTodas() ? this.iguales() : [])]);
  protected readonly alicuotasSap = computed(() => [...new Set(this.filas().map((f) => f.alicuota_txt).filter(Boolean))].slice(0, 5).join(', '));
  protected readonly resumenReemplazo = computed(() => {
    if (!this.excel()) return 'Falta el Excel';
    const n = this.reemplazadas().length;
    return `${n === 1 ? '1 reemplazada' : n + ' reemplazadas'}${this.sinExcel().length ? ' · ' + this.sinExcel().length + ' sin Excel' : ''}`;
  });
  protected readonly resumenGrupos = computed(() => {
    const mal = this.grupos().filter((g) => !g.permitida).length;
    return `${this.grupos().length} alícuotas${mal ? ' · ' + mal + ' que ARBA no acepta' : ''}`;
  });
  protected readonly grupos = computed(() => {
    const mapa = new Map<string, { clave: string; alicuota: number | null; lineas: number; monto: number; importe: number; permitida: boolean }>();
    for (const f of this.activas()) {
      const a = this.alicuota(f);
      const clave = a === null ? 'sin' : a.toFixed(2);
      const g = mapa.get(clave) ?? { clave, alicuota: a, lineas: 0, monto: 0, importe: 0, permitida: true };
      g.lineas++;
      g.monto += f.monto;
      g.importe += f.importe;
      g.permitida &&= this.alicuotaPermitida(f);
      mapa.set(clave, g);
    }
    return [...mapa.values()].sort((x, y) => Number(x.permitida) - Number(y.permitida) || (x.alicuota ?? -1) - (y.alicuota ?? -1));
  });

  constructor() {
    void this.cargarAjustes();
    void this.listar();
    // Cada vez que cambian las líneas o el período, el backend vuelve a controlarlas.
    effect(() => {
      const filas = this.filas();
      const periodo = this.periodo();
      this.permitidas();
      untracked(() => this.validarLuego(filas, periodo));
    });
  }

  private async cargarAjustes(): Promise<void> {
    try {
      const a = await this.config.ajustes();
      this.cuitAgente.set(a.cuit_agente_arba);
      this.ponerPermitidas(a.alicuotas_percepcion_arba);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  private ponerPermitidas(texto: string): void {
    this.textoPermitidas = texto;
    this.permitidas.set(texto.split(/\s+/).filter(Boolean).map((t) => leerNumero(t) ?? NaN).filter((n) => !isNaN(n)));
  }

  protected async guardarPermitidas(): Promise<void> {
    try {
      const a = await this.config.guardarAjustes({ alicuotas_percepcion_arba: this.textoPermitidas });
      this.ponerPermitidas(a.alicuotas_percepcion_arba);
      this.toast.ok('Alícuotas guardadas', `${this.permitidas().length} alícuotas`);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected nombreArba(): string {
    return `AR-${this.cuitAgente() || 'CUIT'}-${this.periodo()}-${this.actividad()}-LOTE${this.lote() || 1}`;
  }

  // --- Archivo -------------------------------------------------------------------------------

  protected soltar(evento: DragEvent): void {
    evento.preventDefault();
    this.encima.set(false);
    const f = evento.dataTransfer?.files[0];
    if (f) void this.cargar(f);
  }

  protected elegir(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const f = entrada.files?.[0];
    entrada.value = '';
    if (f) void this.cargar(f);
  }

  protected soltarExcel(evento: DragEvent): void {
    evento.preventDefault();
    this.encimaExcel.set(false);
    const x = evento.dataTransfer?.files[0];
    if (x) this.ponerExcel(x);
  }

  protected elegirExcel(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const x = entrada.files?.[0] ?? null;
    entrada.value = '';
    if (x) this.ponerExcel(x);
  }

  private ponerExcel(x: File): void {
    if (!/\.xlsx$/i.test(x.name)) {
      this.error.set([`«${x.name}» no es un Excel .xlsx.`]);
      return;
    }
    this.excel.set(x);
    const f = this.archivo();
    if (f) void this.cargar(f);
  }

  /** Saca el TXT y todo lo que se armó con él (el Excel queda). */
  protected quitarTxt(): void {
    this.archivo.set(null);
    this.revision.set(null);
    this.hecho.set(null);
    this.filas.set([]);
    this.traidas.set(new Set());
    this.observaciones.set(new Map());
    this.editando.set(null);
    this.textoRechazos.set('');
    this.error.set([]);
  }

  protected quitarExcel(): void {
    this.excel.set(null);
    const f = this.archivo();
    if (f) void this.cargar(f);
  }

  /** El TXT tal cual o, con Excel, {original, excel en base64}. */
  private async cuerpo(f: File): Promise<File | { original: string; excel: string }> {
    const x = this.excel();
    return x ? { original: await f.text(), excel: await base64(x) } : f;
  }

  private async cargar(f: File): Promise<void> {
    this.error.set([]);
    this.hecho.set(null);
    this.revision.set(null);
    this.filas.set([]);
    this.traidas.set(new Set());
    this.editando.set(null);
    this.textoRechazos.set('');
    this.archivo.set(f);
    try {
      const r = await this.api.post<Revision>('percepciones/revisar', await this.cuerpo(f));
      const filas = r.filas.map((x) => this.desdeApi(x));
      this.ponerPeriodo(r.periodo);
      this.observaciones.set(new Map(filas.map((x, i) => [x.id, r.observaciones[i] ?? []])));
      this.filas.set(filas);
      this.revision.set(r);
    } catch (e) {
      if (this.excel()) this.excel.set(null); // el TXT puede estar bien: el problema era el Excel
      else this.archivo.set(null);
      this.error.set(explicar(e));
    }
  }

  private desdeApi(x: FilaApi): Fila {
    return {
      ...x,
      id: this.siguienteId++,
      monto: +x.monto,
      importe: +x.importe,
      alicuota_txt: x.alicuota_txt ?? '',
      alicuota_sap: x.alicuota_sap ?? '',
      en_excel: x.en_excel ?? null,
    };
  }

  private ponerPeriodo(periodo: string | null): void {
    const m = periodo?.match(/^(\d{4})(\d{2})\d$/);
    if (!m) return;
    this.anio.set(+m[1]);
    this.mes.set(+m[2]);
  }

  private validarLuego(filas: Fila[], periodo: string): void {
    clearTimeout(this.demora);
    if (!filas.length) return;
    this.demora = setTimeout(async () => {
      const numero = ++this.pedido;
      try {
        const r = await this.api.post<{ observaciones: string[][] }>('percepciones/validar', { filas: filas.map((f) => this.paraApi(f)), periodo });
        if (numero !== this.pedido) return; // llegó tarde: ya hay otro pedido más nuevo
        this.observaciones.set(new Map(filas.map((f, i) => [f.id, r.observaciones[i] ?? []])));
      } catch {
        /* se vuelve a controlar al generar */
      }
    }, 300);
  }

  private paraApi(f: Fila) {
    return {
      linea: f.linea,
      cuit: f.cuit,
      fecha: f.fecha,
      tipo: f.tipo,
      letra: f.letra,
      sucursal: f.sucursal,
      emision: f.emision,
      monto: f.monto.toFixed(2),
      importe: f.importe.toFixed(2),
      fecha_emision: f.fecha_emision,
      operacion: f.operacion,
      alicuota_txt: f.alicuota_txt || null,
      alicuota_sap: f.alicuota_sap || null,
    };
  }

  // --- Período y alícuotas -------------------------------------------------------------------

  protected fuera(f: Fila): boolean {
    const m = f.fecha.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return true;
    const p = this.periodo();
    return `${m[3]}${m[2]}` !== p.slice(0, 6);
  }

  protected incluida(f: Fila): boolean {
    return !this.fuera(f) || this.traidas().has(f.id);
  }

  protected detalle(filas: Fila[]): string {
    const texto = filas.slice(0, 5).map((f) => `${f.linea ? 'línea ' + f.linea : 'línea agregada'} (${f.fecha})`).join(', ');
    return filas.length > 5 ? `${texto} y ${filas.length - 5} más` : texto;
  }

  protected incluirFuera(si: boolean): void {
    this.traidas.set(si ? new Set(this.filas().filter((f) => this.fuera(f)).map((f) => f.id)) : new Set());
  }

  protected alternarFuera(f: Fila): void {
    const s = new Set(this.traidas());
    if (s.has(f.id)) s.delete(f.id);
    else s.add(f.id);
    this.traidas.set(s);
  }

  protected alicuota(f: Fila): number | null {
    return f.monto ? Math.round((f.importe / f.monto) * 10000) / 100 : null;
  }

  /** Como en el backend: el importe sale del monto con alguna permitida (un centavo de margen). */
  private alicuotaPermitida(f: Fila): boolean {
    if (!f.monto) return !f.importe;
    return this.permitidas().some((p) => Math.abs(redondear((f.monto * p) / 100) - f.importe) <= 0.0100001);
  }

  protected async cambiarAlicuota(clave: string, nuevaTexto: string): Promise<void> {
    const nueva = Number(nuevaTexto);
    if (!nuevaTexto || isNaN(nueva)) {
      void Swal.fire({ icon: 'info', title: 'Elegí la alícuota nueva', text: 'Elegí en la lista por cuál alícuota cambiarla.', confirmButtonColor: '#1b2f57' });
      return;
    }
    const afectadas = this.activas().filter((f) => (this.alicuota(f)?.toFixed(2) ?? 'sin') === clave);
    const antes = afectadas.reduce((t, f) => t + f.importe, 0);
    const despues = afectadas.reduce((t, f) => t + redondear((f.monto * nueva) / 100), 0);
    const r = await Swal.fire({
      icon: 'question',
      title: `Cambiar ${coma(+clave)} por ${coma(nueva)}`,
      html:
        `Se recalcula la percepción de <b>${afectadas.length}</b> líneas: monto × ${coma(nueva)} ÷ 100.` +
        `<br>Percepción: ${coma(antes)} → <b>${coma(despues)}</b> (diferencia ${coma(despues - antes)}).`,
      showCancelButton: true,
      confirmButtonText: 'Cambiar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#1b2f57',
    });
    if (!r.isConfirmed) return;
    const ids = new Set(afectadas.map((f) => f.id));
    this.filas.update((l) => l.map((f) => (ids.has(f.id) ? { ...f, importe: redondear((f.monto * nueva) / 100) } : f)));
    this.toast.ok('Alícuota cambiada', `${afectadas.length} líneas a ${coma(nueva)}`);
  }

  protected tipoNombre(t: string): string {
    return TIPOS[t] ?? 'Tipo desconocido';
  }

  // --- Edición -------------------------------------------------------------------------------

  private vacio(): Borrador {
    return { cuit: '', fecha: '', tipo: 'F', letra: 'A', sucursal: '', emision: '', monto: '', importe: '', fecha_emision: '', operacion: 'A', alicuota_txt: '' };
  }

  protected editar(f: Fila): void {
    this.borrador = {
      cuit: f.cuit,
      fecha: aIso(f.fecha),
      tipo: f.tipo,
      letra: f.letra || ' ',
      sucursal: f.sucursal,
      emision: f.emision,
      monto: decimalComa(f.monto),
      importe: decimalComa(f.importe),
      fecha_emision: aIso(f.fecha_emision),
      operacion: f.operacion || 'A',
      alicuota_txt: f.alicuota_txt,
    };
    this.editando.set(f.id);
  }

  protected agregar(): void {
    const modelo = this.activas().at(-1);
    const nueva: Fila = {
      id: this.siguienteId++,
      linea: null,
      cuit: '',
      fecha: modelo?.fecha ?? '',
      tipo: 'F',
      letra: modelo?.letra ?? 'A',
      sucursal: modelo?.sucursal ?? '',
      emision: '',
      monto: 0,
      importe: 0,
      fecha_emision: (this.revision()?.largo ?? 71) !== 61 ? (modelo?.fecha ?? '') : '',
      operacion: 'A',
      alicuota_txt: '',
      alicuota_sap: '',
      en_excel: null,
    };
    this.soloObs.set(false);
    this.filas.update((l) => [...l, nueva]);
    this.editar(nueva);
    this.borrador.monto = this.borrador.importe = '';
    this.traidas.update((s) => new Set(s).add(nueva.id));
    setTimeout(() => document.querySelector<HTMLInputElement>('.pc-tabla tr.mf-fila-activa input')?.focus());
  }

  protected alicuotaBorrador(): string {
    const m = leerNumero(this.borrador.monto);
    const i = leerNumero(this.borrador.importe);
    return m && i !== null ? coma((i / m) * 100) : '—';
  }

  protected guardarFila(): void {
    const id = this.editando();
    if (id === null) return;
    const b = this.borrador;
    const monto = leerNumero(b.monto);
    const importe = leerNumero(b.importe);
    const cifras = this.sap() ? 5 : 4;
    const alicuotaTxt = b.alicuota_txt.trim().replace(/^(\d)([.,])/, '0$1$2');
    const faltan = [
      !b.cuit.trim() && 'el CUIT',
      !aDma(b.fecha) && 'la fecha de percepción',
      !new RegExp(`^\\d{1,${cifras}}$`).test(b.sucursal.trim()) && `la sucursal (hasta ${cifras} números)`,
      this.sap() && alicuotaTxt && !/^\d{2}[.,]\d{2}$/.test(alicuotaTxt) && 'la alícuota del TXT (como 02.50)',
      !/^\d{1,8}$/.test(b.emision.trim()) && 'el número de emisión (hasta 8 números)',
      monto === null && 'el monto imponible (un número, p. ej. 10000,00)',
      importe === null && 'la percepción (un número, p. ej. 70,00)',
    ].filter(Boolean);
    if (faltan.length) {
      void Swal.fire({ icon: 'warning', title: 'Revisá la línea', text: `Falta o no es válido: ${faltan.join(', ')}.`, confirmButtonColor: '#1b2f57' });
      return;
    }
    this.filas.update((l) =>
      l.map((f) =>
        f.id === id
          ? {
              ...f,
              cuit: formatoCuit(b.cuit),
              fecha: aDma(b.fecha),
              tipo: b.tipo,
              letra: b.letra,
              sucursal: b.sucursal.trim().padStart(cifras, '0'),
              alicuota_txt: this.sap() ? alicuotaTxt : '',
              emision: b.emision.trim().padStart(8, '0'),
              monto: monto!,
              importe: importe!,
              fecha_emision: aDma(b.fecha_emision),
              operacion: b.operacion,
            }
          : f,
      ),
    );
    this.editando.set(null);
  }

  protected cancelarFila(): void {
    const id = this.editando();
    this.editando.set(null);
    const f = this.filas().find((x) => x.id === id);
    if (f && f.linea === null && !f.cuit) this.filas.update((l) => l.filter((x) => x.id !== id));
  }

  protected async borrar(f: Fila): Promise<void> {
    const r = await Swal.fire({
      icon: 'question',
      title: 'Borrar la línea',
      html: `${f.linea ? 'Línea ' + f.linea : 'Línea agregada'}: <b>${escapar(f.cuit)}</b> · ${escapar(f.fecha)} · ${coma(f.importe)}<br>No va a ir en el TXT, el ZIP ni el Excel.`,
      showCancelButton: true,
      confirmButtonText: 'Borrar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#b42318',
    });
    if (r.isConfirmed) this.filas.update((l) => l.filter((x) => x.id !== f.id));
  }

  // --- Generar -------------------------------------------------------------------------------

  protected async generar(): Promise<void> {
    const f = this.archivo();
    if (!f) return;
    this.generando.set(true);
    this.error.set([]);
    try {
      const q = new URLSearchParams({ nombre: f.name, periodo: this.periodo(), actividad: this.actividad(), lote: String(this.lote() || 1) });
      const x = this.excel();
      const h = await this.api.post<Hecho>(`percepciones?${q}`, {
        original: await f.text(),
        filas: this.activas().map((y) => this.paraApi(y)),
        ...(x ? { excel: await base64(x) } : {}),
      });
      this.hecho.set(h);
      this.toast.ok('TXT, ZIP y Excel generados', h.zip);
      void this.listar();
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.generando.set(false);
    }
  }

  protected async subirArba(periodo: string, nombre: string): Promise<void> {
    const r = await Swal.fire({
      icon: 'info',
      title: 'Subir a ARBA',
      html:
        `El bot abre Chrome, inicia sesión en ARBA y hace el recorrido hasta la actividad 7 de <b>${escapar(nombre)}</b> (año y mes).` +
        '<br><br><b>Ahí queda quieto 5 segundos y frena:</b> lo que sigue ya genera la percepción en ARBA y lo hacés vos.',
      showCancelButton: true,
      confirmButtonText: 'Empezar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#1b2f57',
    });
    if (!r.isConfirmed) return;
    try {
      await this.proceso.recorrerArbaPercepciones(periodo);
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo empezar', text: explicar(e).join(' '), confirmButtonColor: '#1b2f57' });
    }
  }

  private async listar(): Promise<void> {
    try {
      this.generados.set(await this.api.get<Generado[]>('percepciones'));
    } catch {
      /* el error de conexión ya lo muestra la página */
    }
  }

  protected enlace(periodo: string, carpeta: string, archivo: string): string {
    return `/api/percepciones/${periodo}/${carpeta}/${encodeURIComponent(archivo)}`;
  }

  protected fechaCarpeta(c: string): string {
    const m = c.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : c;
  }
}

/** «0,90», «2.330.240,00» o «2330240.00» -> número; null si no es un número. */
function leerNumero(texto: string): number | null {
  let t = String(texto ?? '').replace(/\s/g, '');
  if (t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (t.includes(',')) t = t.replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(t) ? +t : null;
}

function redondear(n: number): number {
  return Math.round((n + Number.EPSILON * Math.sign(n)) * 100) / 100;
}

function decimalComa(n: number): string {
  return n.toFixed(2).replace('.', ',');
}

function coma(n: number): string {
  return n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** dd/mm/aaaa -> aaaa-mm-dd (para el selector de fecha). */
function aIso(f: string): string {
  const m = f.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

/** aaaa-mm-dd -> dd/mm/aaaa; '' si no hay fecha. */
function aDma(f: string): string {
  const m = f.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** «30709250538» -> «30-70925053-8» (si no son 11 números, queda como está y lo marca el control). */
function formatoCuit(t: string): string {
  const d = t.replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : t.trim();
}

/** El archivo en base64 (sin el «data:…;base64,»). */
function base64(f: File): Promise<string> {
  return new Promise((resolver, fallar) => {
    const lector = new FileReader();
    lector.onload = () => resolver(String(lector.result).split(',', 2)[1] ?? '');
    lector.onerror = () => fallar(lector.error);
    lector.readAsDataURL(f);
  });
}

function escapar(t: string): string {
  return t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
