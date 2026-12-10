import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, explicar } from '../../core/services/api';
import { ConfiguracionService } from '../../core/services/arciba.service';
import { ProcesoService } from '../../core/services/proceso.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { Plegable } from '../../shared/components/plegable';
import { GeneradoRetenciones, RevisionRetenciones, nombresMeses } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import Swal from 'sweetalert2';

/** Lo que hace falta para retomar una quincena ya generada. */
interface Hecho {
  periodo: string;
  periodo_nombre: string;
  carpeta: string;
  txt: string;
  zip: string;
}

interface Generado {
  periodo: string;
  periodo_nombre: string;
  carpeta: string;
  archivos: string[];
  zip: string | null;
}

interface Recorrido {
  id: string;
  periodo: string;
  periodo_nombre: string;
  estado: string;
  inicio: string;
  fin: string | null;
  llego: boolean;
  ultimo: string;
}

/** Una línea del TXT como está en la página: se puede editar, sacar o agregar. */
interface Fila {
  id: number;
  /** El renglón del archivo; null si se agregó en la página. */
  linea: number | null;
  comprobante: string;
  codigo: string;
  /** dd/mm/aaaa */
  fecha: string;
  alicuota: number;
  importe: number;
}

/** Lo que se está escribiendo en la fila que se edita. */
interface Borrador {
  comprobante: string;
  codigo: string;
  /** aaaa-mm-dd, para el selector de fecha */
  fecha: string;
  alicuota: string;
  importe: string;
}

/** El texto con el que el bot avisa que llegó al formulario (backend: arba.LLEGO). */
const LLEGO = 'El bot llegó al formulario y frenó';

/**
 * Retenciones de ARBA (régimen general, actividad 6), por quincena: del 1 al 15 y del 16 a
 * fin de mes. Del TXT salen el Excel de revisión, el TXT con el nombre de ARBA y el ZIP.
 * «Ver recorrido en ARBA»: el bot inicia sesión, navega hasta el formulario de la quincena y
 * frena. No crea, no sube ni modifica nada en ARBA. Abajo queda el historial para retomar.
 */
@Component({
  imports: [Alerta, CuitPipe, DatePipe, DecimalPipe, Encabezado, FormsModule, Icono, Plegable, RouterLink],
  styles: `
    .rt-grilla { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 18px; align-items: start; }
    @media (max-width: 1100px) { .rt-grilla { grid-template-columns: minmax(0, 1fr); } }
    .rt-paso { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; font-size: 1rem; font-weight: 800; }
    .rt-num { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--color-marino); color: #fff; font-size: 0.78rem; }
    .rt-zona { display: flex; min-height: 140px; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 16px; border: 2px dashed #c6d2e1; border-radius: 10px; background: #fafbfd; text-align: center; cursor: pointer; }
    .rt-zona:hover, .rt-zona.encima { border-color: var(--color-acento); background: var(--color-info-suave); }
    .rt-zona:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
    .rt-zona p { margin: 0; color: var(--color-tenue); font-size: 0.8rem; }
    .rt-zona .ic { color: var(--color-acento); }
    .rt-cifras { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
    .rt-cifra { padding: 10px 12px; border: 1px solid var(--color-borde); border-radius: 8px; background: var(--color-panel-alt); }
    .rt-cifra span { display: block; color: var(--color-tenue); font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; }
    .rt-cifra b { font-size: 1.05rem; }
    .rt-aviso { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 10px 14px; border: 1px solid var(--color-aviso-borde, #f0d9a8); border-left-width: 4px; border-radius: 8px; background: var(--color-aviso-suave, #fff8e6); color: var(--color-aviso-texto); font-size: 0.88rem; }
    .rt-aviso p { flex: 1 1 260px; margin: 0; }
    .rt-cambios s { color: var(--color-tenue); }
    .rt-cambios .rt-flecha { color: var(--color-tenue); text-align: center; width: 1.5rem; padding-inline: 0; }
    .rt-cambios .rt-nueva { padding: 1px 6px; border-radius: 4px; background: var(--color-ok-suave, #e3f5ea); color: var(--color-ok-texto, #11683a); }
    .rt-notas { font-size: 0.85rem; color: var(--color-tenue); }
    .rt-notas summary { cursor: pointer; font-weight: 600; }
    .rt-notas ul { margin: 6px 0 0; padding-left: 18px; }
    .rt-tabla td { vertical-align: middle; }
    .rt-tabla tr.fuera td:not(.rt-acciones) { color: var(--color-tenue); text-decoration: line-through; }
    .rt-tabla tr.fuera-incluida td:first-child { box-shadow: inset 3px 0 0 var(--color-aviso-texto); }
    .rt-tabla input { width: 100%; min-width: 0; min-height: 34px; padding: 4px 8px; font-size: 0.86rem; }
    .rt-tabla input.num { text-align: right; }
    .rt-acciones { width: 1%; white-space: nowrap; text-align: right; }
    .rt-icono { display: inline-grid; place-items: center; width: 32px; height: 32px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--color-tenue); cursor: pointer; }
    .rt-icono:hover { border-color: var(--color-borde); background: var(--color-panel-alt); color: var(--color-texto, inherit); }
    .rt-icono.peligro:hover { color: var(--color-error-texto); }
    .rt-icono.ok { color: var(--color-ok-texto); }
    .rt-etiqueta { display: inline-block; margin-left: 6px; padding: 1px 7px; border-radius: 999px; background: var(--color-aviso-suave, #fff3d6); color: var(--color-aviso-texto); font-size: 0.7rem; font-weight: 700; text-decoration: none; white-space: nowrap; }
    .rt-nombre { padding: 8px 10px; border-radius: 6px; background: var(--color-panel-alt); font-size: 0.82rem; word-break: break-all; }
    .rt-archivos { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
    .rt-archivos a { display: flex; align-items: center; gap: 8px; font-size: 0.86rem; }
    .rt-registro { display: flex; flex-direction: column; gap: 4px; max-height: 220px; margin: 0; padding: 0; overflow-y: auto; list-style: none; font-size: 0.8rem; }
    .rt-registro .aviso { color: var(--color-aviso-texto); font-weight: 700; }
    .rt-registro .error { color: var(--color-error-texto); font-weight: 700; }
    .rt-registro .ok { color: var(--color-ok-texto); }
  `,
  template: `
    <app-encabezado titulo="ARBA Retenciones" bajada="Por quincena: del 1 al 15 y del 16 a fin de mes. Del TXT salen el Excel, el TXT con el nombre de ARBA y el ZIP para cargar por lote." />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <div class="rt-grilla">
      <div class="flex min-w-0 flex-col gap-4">
        <section class="mf-panel" aria-labelledby="t-txt" data-tour="ret-txt">
          <h2 id="t-txt" class="rt-paso"><span class="rt-num">1</span> TXT de retenciones</h2>
          @if (archivo(); as f) {
            <div class="flex flex-wrap items-center gap-3">
              <app-icono nombre="archivo" [tamano]="22" />
              <strong class="min-w-0 flex-1 truncate" [title]="f.name">{{ f.name }}</strong>
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="entrada.click()"><app-icono nombre="refrescar" [tamano]="15" /> Reemplazar</button>
              <button type="button" class="mf-x" (click)="quitarTxt()" aria-label="Quitar el TXT" title="Quitar">×</button>
            </div>
          } @else {
            <div class="rt-zona" [class.encima]="encima()" role="button" tabindex="0" aria-label="Cargar el TXT de retenciones"
              (click)="entrada.click()" (keydown.enter)="entrada.click()" (keydown.space)="$event.preventDefault(); entrada.click()"
              (dragover)="$event.preventDefault(); encima.set(true)" (dragleave)="encima.set(false)" (drop)="soltar($event)">
              <app-icono class="ic" nombre="subir" [tamano]="28" [trazo]="1.75" />
              <strong>TXT de retenciones</strong>
              <p>Comprobante; código; fecha; alícuota; importe — separado por «;».</p>
              <p><span class="font-semibold text-[var(--color-acento-texto)]">Arrastralo acá</span> o hacé clic para elegirlo</p>
            </div>
          }
          <input #entrada type="file" hidden accept=".txt,text/plain" (change)="elegir($event)" />

          @if (revision(); as r) {
            <div class="rt-cifras mt-4">
              <div class="rt-cifra"><span>Líneas</span><b>{{ activas().length | number }}</b></div>
              <div class="rt-cifra"><span>Total importe (E)</span><b>{{ totalImporte() | number: '1.2-2' }}</b></div>
              <div class="rt-cifra"><span>Total retención (F)</span><b>{{ totalRetencion() | number: '1.2-2' }}</b></div>
            </div>
            @if (sacadas().length; as n) {
              <div class="rt-aviso mt-3" role="status">
                <p>
                  {{ n === 1 ? 'Se sacó 1 línea' : 'Se sacaron ' + n + ' líneas' }} con fecha fuera de la {{ nombreQuincena() }}:
                  {{ detalle(sacadas()) }}. Se genera igual, sin {{ n === 1 ? 'ella' : 'ellas' }}.
                </p>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" (click)="incluirFuera(true)">{{ n === 1 ? 'Traerla igual' : 'Traerlas igual' }}</button>
              </div>
            }
            @if (fueraIncluidas().length; as n) {
              <div class="rt-aviso mt-3" role="status">
                <p>
                  {{ n === 1 ? 'Va 1 línea' : 'Van ' + n + ' líneas' }} con fecha fuera de la {{ nombreQuincena() }}: {{ detalle(fueraIncluidas()) }}.
                  Se genera igual, revisalo antes de cargarlo.
                </p>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" (click)="incluirFuera(false)">{{ n === 1 ? 'Sacarla' : 'Sacarlas' }}</button>
              </div>
            }
            @if (r.avisos.length) {
              <details class="rt-notas mt-3"><summary>{{ r.avisos.length === 1 ? '1 nota de la lectura' : r.avisos.length + ' notas de la lectura' }}</summary>
                <ul>@for (a of r.avisos; track a) { <li>{{ a }}</li> }</ul></details>
            }
          }
        </section>

        @if (revision()) {
          <app-plegable titulo="Qué se cambia al generar" clave="ret-cambios" [resumen]="resumenCambios()"
            sub="Todas las líneas van con la fecha de cierre de la quincena. Lo demás queda como vino.">
            @if (cambiosFecha().length) {
              <div class="mf-scroll">
                <table class="mf-tabla rt-cambios">
                  <thead><tr><th class="num">Líneas</th><th>Fecha en el TXT</th><th></th><th>Fecha que va</th></tr></thead>
                  <tbody>
                    @for (c of cambiosFecha(); track c.fecha) {
                      <tr><td class="num">{{ c.lineas | number }}</td><td><s>{{ c.fecha }}</s></td><td class="rt-flecha" aria-label="se cambia por">→</td><td><b class="rt-nueva">{{ fechaCierre() }}</b></td></tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <p class="m-0 text-sm">No hay nada que cambiar: todas las líneas ya tienen el {{ fechaCierre() }}.</p>
            }
          </app-plegable>

          <app-plegable titulo="Todas las líneas" clave="ret-lineas" [cerradoAlEmpezar]="true"
            [resumen]="activas().length + ' líneas · retención ' + (totalRetencion() | number: '1.2-2')"
            sub="F = D × E ÷ 100 · podés editar, agregar o sacar líneas antes de generar">
            <button acciones type="button" class="mf-btn mf-btn-suave mf-btn-mini" [disabled]="editando() !== null" (click)="agregar()">
              <app-icono nombre="mas" [tamano]="15" /> Agregar línea
            </button>
            <div class="mf-scroll">
              <table class="mf-tabla rt-tabla">
                <thead><tr><th>A · Comprobante</th><th>B · Código</th><th>C · Fecha</th><th class="num">D · Alícuota</th><th class="num">E · Importe</th><th class="num">F · Retención</th><th><span class="sr-only">Acciones</span></th></tr></thead>
                <tbody>
                  @for (f of filas(); track f.id) {
                    @if (editando() === f.id) {
                      <tr class="mf-fila-activa" (keydown.enter)="$event.preventDefault(); guardarFila()" (keydown.escape)="cancelarFila()">
                        <td><input class="mf-input mono" aria-label="Comprobante" [(ngModel)]="borrador.comprobante" /></td>
                        <td><input class="mf-input mono" aria-label="Código" [(ngModel)]="borrador.codigo" /></td>
                        <td><input class="mf-input" type="date" aria-label="Fecha" [(ngModel)]="borrador.fecha" /></td>
                        <td><input class="mf-input num" inputmode="decimal" aria-label="Alícuota" [(ngModel)]="borrador.alicuota" /></td>
                        <td><input class="mf-input num" inputmode="decimal" aria-label="Importe" [(ngModel)]="borrador.importe" /></td>
                        <td class="num">{{ retencionBorrador() | number: '1.2-2' }}</td>
                        <td class="rt-acciones">
                          <button type="button" class="rt-icono ok" title="Guardar la línea" aria-label="Guardar la línea" (click)="guardarFila()"><app-icono nombre="ok" [tamano]="17" /></button>
                          <button type="button" class="rt-icono" title="Cancelar" aria-label="Cancelar" (click)="cancelarFila()"><app-icono nombre="cerrar" [tamano]="17" /></button>
                        </td>
                      </tr>
                    } @else {
                      <tr [class.fuera]="!incluida(f)" [class.fuera-incluida]="fuera(f) && incluida(f)">
                        <td class="mono">{{ f.comprobante }}</td>
                        <td class="mono">{{ f.codigo }}</td>
                        <td>{{ f.fecha }} @if (fuera(f)) { <span class="rt-etiqueta" title="La fecha no es de la quincena elegida">Fuera de quincena</span> }</td>
                        <td class="num">{{ f.alicuota | number: '1.2-2' }}</td>
                        <td class="num">{{ f.importe | number: '1.2-2' }}</td>
                        <td class="num">{{ (f.alicuota * f.importe) / 100 | number: '1.2-2' }}</td>
                        <td class="rt-acciones">
                          @if (fuera(f)) {
                            <button type="button" class="mf-btn mf-btn-suave mf-btn-mini mr-1" (click)="alternarFuera(f)">{{ incluida(f) ? 'Sacar' : 'Traer igual' }}</button>
                          }
                          <button type="button" class="rt-icono" title="Editar" aria-label="Editar la línea" [disabled]="editando() !== null" (click)="editar(f)"><app-icono nombre="editar" [tamano]="16" /></button>
                          <button type="button" class="rt-icono peligro" title="Borrar" aria-label="Borrar la línea" [disabled]="editando() !== null" (click)="borrar(f)"><app-icono nombre="basura" [tamano]="16" /></button>
                        </td>
                      </tr>
                    }
                  }
                  <tr class="font-bold"><td colspan="4">Totales</td><td class="num">{{ totalImporte() | number: '1.2-2' }}</td><td class="num">{{ totalRetencion() | number: '1.2-2' }}</td><td></td></tr>
                </tbody>
              </table>
            </div>
          </app-plegable>
        }

      </div>

      <aside class="flex flex-col gap-4">
        <form class="mf-panel flex flex-col gap-3" aria-labelledby="t-gen" data-tour="ret-generar" (ngSubmit)="generar()">
          <h2 id="t-gen" class="rt-paso m-0"><span class="rt-num">2</span> Quincena y lote</h2>
          <div class="grid grid-cols-[1fr_5.5rem] gap-3">
            <label class="mf-campo"><span>Mes</span>
              <select class="mf-select" name="mes" [ngModel]="mes()" (ngModelChange)="mes.set(+$event)">
                @for (m of meses; track m) { <option [ngValue]="$index + 1">{{ m }}</option> }
              </select>
            </label>
            <label class="mf-campo"><span>Año</span><input class="mf-input" type="number" name="anio" min="2020" max="2100" [ngModel]="anio()" (ngModelChange)="anio.set(+$event)" /></label>
          </div>
          <div class="grid grid-cols-[1fr_5.5rem] gap-3">
            <label class="mf-campo"><span>Quincena</span>
              <select class="mf-select" name="q" [ngModel]="quincena()" (ngModelChange)="quincena.set(+$event)">
                <option [ngValue]="1">1.ª · del 1 al 15</option>
                <option [ngValue]="2">2.ª · del 16 a fin de mes</option>
              </select>
            </label>
            <label class="mf-campo"><span>Lote</span><input class="mf-input" type="number" name="lote" min="1" max="99" [ngModel]="lote()" (ngModelChange)="lote.set(+$event)" /></label>
          </div>
          <p class="mf-sub m-0" title="Todas las líneas del lote van con el último día de la quincena">Fecha de las líneas: <b>{{ fechaCierre() }}</b> (cierre de la quincena)</p>
          <p class="mf-sub m-0">CUIT del agente: <b class="mono">{{ cuitAgente() | cuit }}</b></p>
          <div class="rt-nombre mono" title="Nombre del TXT y del ZIP">{{ nombreArba() }}.zip</div>
          <button class="mf-btn w-full" [disabled]="!archivo() || generando() || editando() !== null || !activas().length"
            [title]="editando() !== null ? 'Guardá o cancelá la línea que estás editando' : ''">
            <app-icono nombre="planilla" [tamano]="16" /> {{ generando() ? 'Generando…' : 'Generar Excel, TXT y ZIP' }}
          </button>
        </form>

        @if (hecho(); as h) {
          <section class="mf-panel flex flex-col gap-3" aria-labelledby="t-listo" data-tour="ret-arba">
            <h2 id="t-listo" class="rt-paso m-0"><span class="rt-num">3</span> Listo · {{ h.periodo_nombre }}</h2>
            <ul class="rt-archivos">
              @for (a of archivosDe(h); track a.nombre) {
                <li><a [href]="enlace(h.periodo, h.carpeta, a.nombre)" [download]="a.nombre"><app-icono nombre="descargar" [tamano]="15" /> {{ a.titulo }}</a></li>
              }
            </ul>
            <hr class="mf-sep" />
            <p class="mf-sub m-0">El bot inicia sesión en ARBA, hace el recorrido hasta el formulario de la quincena (agente, actividad 6, año, mes y quincena) y <b>frena</b>. No crea, no sube ni modifica nada.</p>
            <button type="button" class="mf-btn w-full" [disabled]="proceso.corriendo()" (click)="recorrer(h.periodo, h.periodo_nombre)">
              <app-icono nombre="navegador" [tamano]="16" /> Ver recorrido en ARBA
            </button>
          </section>
        }

        @if (procesoArba(); as p) {
          <section class="mf-panel flex flex-col gap-2" aria-labelledby="t-bot" aria-live="polite">
            <div class="flex items-center justify-between gap-2">
              <h2 id="t-bot" class="m-0 text-base font-bold">Bot de ARBA</h2>
              @switch (p.estado) {
                @case ('corriendo') { <span class="mf-badge mf-badge-acento">{{ p.paso || 'Corriendo' }}</span> }
                @case ('terminado') { <span class="mf-badge mf-badge-ok">Terminado</span> }
                @case ('error') { <span class="mf-badge mf-badge-error">Frenó</span> }
                @default { <span class="mf-badge mf-badge-tenue">{{ p.estado }}</span> }
              }
            </div>
            <ul class="rt-registro">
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

    <section class="mf-panel mt-4" aria-labelledby="t-hist" data-tour="ret-historial">
      <div class="mf-panel-titulo"><h2 id="t-hist">Historial</h2><span class="mf-sub">Para retomar una quincena: sus archivos y los recorridos del bot.</span></div>
      @if (!generados().length && !recorridos().length) {
        <p class="mf-vacio m-0">Todavía no generaste ninguna quincena.</p>
      }
      @if (generados().length) {
        <h3 class="mt-1 mb-2 text-sm font-bold">Archivos generados</h3>
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>Quincena</th><th>Generado</th><th>Archivos</th><th>Último recorrido</th><th><span class="sr-only">Acciones</span></th></tr></thead>
            <tbody>
              @for (g of generados(); track g.carpeta) {
                <tr [class.mf-fila-activa]="hecho()?.carpeta === g.carpeta">
                  <td class="font-semibold">{{ g.periodo_nombre }}</td>
                  <td>{{ fechaCarpeta(g.carpeta) }}</td>
                  <td><span class="flex flex-wrap gap-x-3 gap-y-1">
                    @for (a of g.archivos; track a) { <a [href]="enlace(g.periodo, g.carpeta, a)" [download]="a">{{ a }}</a> }
                  </span></td>
                  <td>
                    @if (ultimoRecorrido(g.periodo); as r) {
                      @if (r.llego) { <span class="mf-badge mf-badge-ok">Llegó al formulario</span> }
                      @else if (r.estado === 'corriendo') { <span class="mf-badge mf-badge-acento">Corriendo</span> }
                      @else { <span class="mf-badge mf-badge-error" [title]="r.ultimo">Frenó antes</span> }
                    } @else { <span class="mf-tenue">—</span> }
                  </td>
                  <td class="num whitespace-nowrap">
                    <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="retomar(g)" [disabled]="!g.zip">Retomar</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      @if (recorridos().length) {
        <h3 class="mt-4 mb-2 text-sm font-bold">Recorridos del bot en ARBA</h3>
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>Quincena</th><th>Inicio</th><th>Resultado</th><th>Detalle</th><th><span class="sr-only">Acciones</span></th></tr></thead>
            <tbody>
              @for (r of recorridos(); track r.id) {
                <tr>
                  <td class="font-semibold">{{ r.periodo_nombre }}</td>
                  <td>{{ r.inicio | date: 'dd/MM/yyyy HH:mm' }}</td>
                  <td>
                    @if (r.llego) { <span class="mf-badge mf-badge-ok">Llegó al formulario</span> }
                    @else if (r.estado === 'corriendo') { <span class="mf-badge mf-badge-acento">Corriendo</span> }
                    @else if (r.estado === 'cancelado') { <span class="mf-badge mf-badge-tenue">Cancelado</span> }
                    @else { <span class="mf-badge mf-badge-error">Frenó antes</span> }
                  </td>
                  <td class="ar-detalle text-sm">{{ r.ultimo }}</td>
                  <td class="num whitespace-nowrap">
                    <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="proceso.corriendo()" (click)="recorrer(r.periodo, r.periodo_nombre)">Recorrer de nuevo</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class Retenciones {
  private readonly api = inject(Api);
  private readonly config = inject(ConfiguracionService);
  private readonly toast = inject(ToastService);
  protected readonly proceso = inject(ProcesoService);
  protected readonly meses = nombresMeses;
  protected readonly error = signal<string[]>([]);
  protected readonly archivo = signal<File | null>(null);
  protected readonly revision = signal<RevisionRetenciones | null>(null);
  protected readonly hecho = signal<Hecho | null>(null);
  protected readonly generados = signal<Generado[]>([]);
  protected readonly recorridos = signal<Recorrido[]>([]);
  /** Los recorridos cuyo aviso final ya se mostró (para no repetirlo). */
  private readonly avisados = new Set<string>();
  protected readonly generando = signal(false);
  protected readonly encima = signal(false);
  protected readonly cuitAgente = signal('');
  protected readonly procesoArba = computed(() => {
    const p = this.proceso.actual();
    return p && p.titulo.startsWith('Recorrido en ARBA') ? p : null;
  });
  private readonly hoy = new Date();
  protected readonly mes = signal(this.hoy.getDate() > 15 ? this.hoy.getMonth() + 1 : this.hoy.getMonth() || 12);
  protected readonly anio = signal(this.hoy.getDate() > 15 || this.hoy.getMonth() ? this.hoy.getFullYear() : this.hoy.getFullYear() - 1);
  protected readonly quincena = signal(this.hoy.getDate() > 15 ? 1 : 2);
  protected readonly lote = signal(1);

  /** Las líneas como están en la página. */
  protected readonly filas = signal<Fila[]>([]);
  /** Las líneas fuera de la quincena que el usuario quiso traer igual. */
  private readonly traidas = signal<ReadonlySet<number>>(new Set());
  protected readonly editando = signal<number | null>(null);
  protected borrador: Borrador = { comprobante: '', codigo: '', fecha: '', alicuota: '', importe: '' };
  private siguienteId = 1;

  protected readonly periodo = computed(() => `${this.anio()}${String(this.mes()).padStart(2, '0')}${this.quincena()}`);
  /** Todas las líneas salen con esta fecha: el 15 en la 1.ª quincena y fin de mes en la 2.ª. */
  protected readonly fechaCierre = computed(() => {
    const dia = this.quincena() === 1 ? 15 : new Date(this.anio(), this.mes(), 0).getDate();
    return `${String(dia).padStart(2, '0')}/${String(this.mes()).padStart(2, '0')}/${this.anio()}`;
  });
  protected readonly nombreQuincena = computed(() => `${this.quincena()}.ª quincena de ${this.meses[this.mes() - 1].toLowerCase()} ${this.anio()}`);
  protected readonly activas = computed(() => this.filas().filter((f) => this.incluida(f)));
  /** Las fechas que se pasan al cierre de la quincena, con cuántas líneas tiene cada una. */
  protected readonly cambiosFecha = computed(() => {
    const cierre = this.fechaCierre();
    const cuenta = new Map<string, number>();
    for (const f of this.activas()) if (f.fecha !== cierre) cuenta.set(f.fecha, (cuenta.get(f.fecha) ?? 0) + 1);
    return [...cuenta].map(([fecha, lineas]) => ({ fecha, lineas })).sort((a, b) => aOrden(a.fecha).localeCompare(aOrden(b.fecha)));
  });
  protected readonly resumenCambios = computed(() => {
    const n = this.cambiosFecha().reduce((t, c) => t + c.lineas, 0);
    return n ? `${n === 1 ? '1 línea pasa' : n + ' líneas pasan'} al ${this.fechaCierre()}` : 'Nada que cambiar';
  });
  protected readonly sacadas = computed(() => this.filas().filter((f) => !this.incluida(f)));
  protected readonly fueraIncluidas = computed(() => this.activas().filter((f) => this.fuera(f)));
  protected readonly totalImporte = computed(() => this.activas().reduce((t, f) => t + f.importe, 0));
  protected readonly totalRetencion = computed(() => this.activas().reduce((t, f) => t + (f.alicuota * f.importe) / 100, 0));

  constructor() {
    this.config.ajustes().then((a) => this.cuitAgente.set(a.cuit_agente_arba), (e) => this.error.set(explicar(e)));
    void this.listar();
    // Cuando el bot llega al formulario y frena: el aviso para revisar el archivo.
    effect(() => {
      const p = this.procesoArba();
      if (!p || this.avisados.has(p.id) || !p.registro.some((l) => l.texto.startsWith(LLEGO))) return;
      this.avisados.add(p.id);
      untracked(() => {
        void this.listar();
        void Swal.fire({
          icon: 'warning',
          title: 'Revisá el archivo',
          html:
            'El bot llegó al formulario de ARBA y <b>frenó</b>.<br>Agente, actividad 6, año, mes y quincena quedaron elegidos.' +
            '<br><br>Antes de seguir, revisá el Excel y el TXT. <b>El bot no inició, no subió ni modificó nada en ARBA.</b>',
          confirmButtonText: 'Entendido',
          confirmButtonColor: '#1b2f57',
        });
      });
    });
    this.proceso.escuchar(() => void this.listar());
  }

  protected nombreArba(): string {
    return `ER-${this.cuitAgente() || 'CUIT'}-${this.periodo()}-6-LOTE${this.lote() || 1}`;
  }

  // --- Líneas -----------------------------------------------------------------------------

  /** La fecha no es de la quincena elegida. */
  protected fuera(f: Fila): boolean {
    const m = f.fecha.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return !m || `${m[3]}${m[2]}${+m[1] <= 15 ? 1 : 2}` !== this.periodo();
  }

  /** Va en lo que se genera: es de la quincena, o es de otra y el usuario la quiso traer igual. */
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

  protected editar(f: Fila): void {
    const [d, m, a] = f.fecha.split('/');
    this.borrador = {
      comprobante: f.comprobante,
      codigo: f.codigo,
      fecha: a && m && d ? `${a}-${m}-${d}` : '',
      alicuota: decimalComa(f.alicuota),
      importe: decimalComa(f.importe),
    };
    this.editando.set(f.id);
  }

  protected agregar(): void {
    const ultima = this.filas().filter((f) => !this.fuera(f)).at(-1) ?? this.filas().at(-1);
    const nueva: Fila = { id: this.siguienteId++, linea: null, comprobante: '', codigo: ultima?.codigo ?? '', fecha: ultima?.fecha ?? '', alicuota: 0, importe: 0 };
    this.filas.update((l) => [...l, nueva]);
    this.editar(nueva);
    this.borrador.alicuota = this.borrador.importe = '';
    // Que la fila nueva cuente aunque su fecha sea de otra quincena: el usuario la agregó a propósito.
    this.traidas.update((s) => new Set(s).add(nueva.id));
    setTimeout(() => document.querySelector<HTMLInputElement>('.rt-tabla tr.mf-fila-activa input')?.focus());
  }

  protected retencionBorrador(): number {
    const a = leerNumero(this.borrador.alicuota);
    const i = leerNumero(this.borrador.importe);
    return a === null || i === null ? 0 : (a * i) / 100;
  }

  protected guardarFila(): void {
    const id = this.editando();
    if (id === null) return;
    const b = this.borrador;
    const fecha = b.fecha.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const alicuota = leerNumero(b.alicuota);
    const importe = leerNumero(b.importe);
    const faltan = [
      !b.comprobante.trim() && 'el comprobante',
      !b.codigo.trim() && 'el código',
      !fecha && 'la fecha',
      alicuota === null && 'la alícuota (un número, p. ej. 0,90)',
      importe === null && 'el importe (un número, p. ej. 2330240,00)',
    ].filter(Boolean);
    if ([b.comprobante, b.codigo].some((t) => t.includes(';'))) faltan.push('sin «;» en el comprobante ni en el código');
    if (faltan.length) {
      void Swal.fire({ icon: 'warning', title: 'Revisá la línea', text: `Falta o no es válido: ${faltan.join(', ')}.`, confirmButtonColor: '#1b2f57' });
      return;
    }
    this.filas.update((l) =>
      l.map((f) =>
        f.id === id
          ? { ...f, comprobante: b.comprobante.trim(), codigo: b.codigo.trim(), fecha: `${fecha![3]}/${fecha![2]}/${fecha![1]}`, alicuota: alicuota!, importe: importe! }
          : f,
      ),
    );
    this.editando.set(null);
  }

  protected cancelarFila(): void {
    const id = this.editando();
    this.editando.set(null);
    // Una línea recién agregada que nunca se guardó se descarta.
    const f = this.filas().find((x) => x.id === id);
    if (f && f.linea === null && !f.comprobante) this.filas.update((l) => l.filter((x) => x.id !== id));
  }

  protected async borrar(f: Fila): Promise<void> {
    const r = await Swal.fire({
      icon: 'question',
      title: 'Borrar la línea',
      html: `${f.linea ? 'Línea ' + f.linea : 'Línea agregada'}: <b>${escapar(f.comprobante)}</b> · ${f.fecha} · ${decimalComa(f.importe)}<br>No va a ir en el Excel, el TXT ni el ZIP.`,
      showCancelButton: true,
      confirmButtonText: 'Borrar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#b42318',
    });
    if (r.isConfirmed) this.filas.update((l) => l.filter((x) => x.id !== f.id));
  }

  protected soltar(evento: DragEvent): void {
    evento.preventDefault();
    this.encima.set(false);
    const f = evento.dataTransfer?.files[0];
    if (f) void this.cargar(f);
  }

  /** Saca el TXT y todo lo que se armó con él. */
  protected quitarTxt(): void {
    this.archivo.set(null);
    this.revision.set(null);
    this.hecho.set(null);
    this.filas.set([]);
    this.traidas.set(new Set());
    this.editando.set(null);
    this.error.set([]);
  }

  protected elegir(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const f = entrada.files?.[0];
    entrada.value = '';
    if (f) void this.cargar(f);
  }

  private async cargar(f: File): Promise<void> {
    this.error.set([]);
    this.hecho.set(null);
    this.revision.set(null);
    this.filas.set([]);
    this.traidas.set(new Set());
    this.editando.set(null);
    this.archivo.set(f);
    try {
      const r = await this.api.post<RevisionRetenciones>('retenciones/revisar', f);
      this.revision.set(r);
      this.filas.set(
        r.filas.map((x) => ({ id: this.siguienteId++, linea: x.linea, comprobante: x.comprobante, codigo: x.codigo, fecha: x.fecha, alicuota: +x.alicuota, importe: +x.importe })),
      );
      this.ponerPeriodo(r.periodo ?? masComun(r.filas.map((x) => x.fecha)));
    } catch (e) {
      this.archivo.set(null);
      this.error.set(explicar(e));
    }
  }

  protected async generar(): Promise<void> {
    const f = this.archivo();
    if (!f) return;
    this.generando.set(true);
    this.error.set([]);
    try {
      const q = new URLSearchParams({ nombre: f.name, periodo: this.periodo(), lote: String(this.lote() || 1) });
      const filas = this.activas().map((x) => ({
        linea: x.linea,
        comprobante: x.comprobante,
        codigo: x.codigo,
        fecha: x.fecha,
        alicuota: x.alicuota.toFixed(2),
        importe: x.importe.toFixed(2),
      }));
      const h = await this.api.post<GeneradoRetenciones>(`retenciones?${q}`, { original: await f.text(), filas });
      this.hecho.set({ periodo: h.periodo!, periodo_nombre: h.periodo_nombre!, carpeta: h.carpeta, txt: h.txt, zip: h.zip });
      this.toast.ok('Excel, TXT y ZIP generados', h.zip);
      void this.listar();
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.generando.set(false);
    }
  }

  protected async recorrer(periodo: string, nombre: string): Promise<void> {
    const r = await Swal.fire({
      icon: 'info',
      title: 'Ver recorrido en ARBA',
      html:
        `El bot abre Chrome, inicia sesión en ARBA y hace el recorrido hasta el formulario de la <b>${nombre}</b>.` +
        '<br><br><b>Frena ahí: no crea, no sube ni modifica nada en ARBA.</b>',
      showCancelButton: true,
      confirmButtonText: 'Empezar',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#1b2f57',
    });
    if (!r.isConfirmed) return;
    try {
      await this.proceso.recorrerArba(periodo);
      void this.listar();
    } catch (e) {
      void Swal.fire({ icon: 'error', title: 'No se pudo empezar', text: explicar(e).join(' '), confirmButtonColor: '#1b2f57' });
    }
  }

  /** Vuelve a mostrar una quincena ya generada: sus archivos y el botón del recorrido. */
  protected retomar(g: Generado): void {
    if (!g.zip) return;
    this.hecho.set({ periodo: g.periodo, periodo_nombre: g.periodo_nombre, carpeta: g.carpeta, zip: g.zip, txt: g.zip.replace(/\.zip$/i, '.txt') });
    this.ponerPeriodo(g.periodo);
    document.querySelector('[data-tour="ret-generar"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  private ponerPeriodo(periodo: string | null): void {
    const m = periodo?.match(/^(\d{4})(\d{2})([12])$/);
    if (!m) return;
    this.anio.set(+m[1]);
    this.mes.set(+m[2]);
    this.quincena.set(+m[3]);
  }

  protected ultimoRecorrido(periodo: string): Recorrido | undefined {
    return this.recorridos().find((r) => r.periodo === periodo);
  }

  private async listar(): Promise<void> {
    try {
      const [g, r] = await Promise.all([this.api.get<Generado[]>('retenciones'), this.api.get<Recorrido[]>('bots/arba/recorridos')]);
      this.generados.set(g);
      this.recorridos.set(r);
    } catch {
      /* el error de conexión ya lo muestra la página */
    }
  }

  protected archivosDe(h: Hecho) {
    return [
      { nombre: h.zip, titulo: `ZIP para ARBA · ${h.zip}` },
      { nombre: h.txt, titulo: `TXT · ${h.txt}` },
      { nombre: `Retenciones ${h.periodo}.xlsx`, titulo: 'Excel de revisión' },
    ];
  }

  protected enlace(periodo: string, carpeta: string, archivo: string): string {
    return `/api/retenciones/${periodo}/${carpeta}/${encodeURIComponent(archivo)}`;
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

/** 2330240 -> «2330240,00» (sin separador de miles, para editar sin ambigüedad). */
function decimalComa(n: number): string {
  return n.toFixed(2).replace('.', ',');
}

/** La quincena (AAAAMMQ) que más se repite en las fechas dd/mm/aaaa. */
function masComun(fechas: string[]): string | null {
  const cuenta = new Map<string, number>();
  for (const f of fechas) {
    const m = f.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (m) {
      const q = `${m[3]}${m[2]}${+m[1] <= 15 ? 1 : 2}`;
      cuenta.set(q, (cuenta.get(q) ?? 0) + 1);
    }
  }
  return [...cuenta].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** dd/mm/aaaa -> aaaammdd, para ordenar fechas. */
function aOrden(f: string): string {
  const m = f.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? m[3] + m[2] + m[1] : f;
}

function escapar(t: string): string {
  return t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
