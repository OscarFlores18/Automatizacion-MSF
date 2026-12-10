import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import Swal from 'sweetalert2';
import { Api, explicar } from '../../core/services/api';
import { ConfiguracionService } from '../../core/services/arciba.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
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
}

/** Lo que se escribe en la fila que se edita (todo texto; las fechas aaaa-mm-dd). */
type Borrador = Omit<Fila, 'id' | 'linea' | 'monto' | 'importe'> & { monto: string; importe: string };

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
 * Excel. Nada se sube a ARBA: el ZIP lo carga la persona.
 */
@Component({
  imports: [Alerta, CuitPipe, DecimalPipe, Encabezado, FormsModule, Icono, RouterLink],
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
    .pc-alic { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .pc-alic select { width: 7rem; }
  `,
  template: `
    <app-encabezado
      titulo="ARBA Percepciones"
      bajada="Actividad 7. Del lote de SAP salen el TXT con el diseño de ARBA, el ZIP con el hash (lo que hace GenHash) y el Excel. Las alícuotas que ARBA no acepta se corrigen a mano."
    />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <div class="pc-grilla">
      <div class="flex min-w-0 flex-col gap-4">
        <section class="mf-panel" aria-labelledby="p-txt">
          <h2 id="p-txt" class="pc-paso"><span class="pc-num">1</span> TXT de percepciones</h2>
          @if (archivo(); as f) {
            <div class="flex flex-wrap items-center gap-3">
              <app-icono nombre="archivo" [tamano]="22" />
              <strong class="min-w-0 flex-1 truncate" [title]="f.name">{{ f.name }}</strong>
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="entrada.click()"><app-icono nombre="refrescar" [tamano]="15" /> Reemplazar</button>
            </div>
          } @else {
            <div class="pc-zona" [class.encima]="encima()" role="button" tabindex="0" aria-label="Cargar el TXT de percepciones"
              (click)="entrada.click()" (keydown.enter)="entrada.click()" (keydown.space)="$event.preventDefault(); entrada.click()"
              (dragover)="$event.preventDefault(); encima.set(true)" (dragleave)="encima.set(false)" (drop)="soltar($event)">
              <app-icono class="ic" nombre="subir" [tamano]="28" [trazo]="1.75" />
              <strong>TXT de percepciones (el que exporta SAP)</strong>
              <p>Diseño de ARBA de 71 posiciones (o 61 sin fecha de emisión). También separado por «;».</p>
              <p><span class="font-semibold text-[var(--color-acento-texto)]">Arrastralo acá</span> o hacé clic para elegirlo</p>
            </div>
          }
          <input #entrada type="file" hidden accept=".txt,text/plain" (change)="elegir($event)" />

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
            @for (a of r.avisos; track a) { <div class="mt-3"><app-alerta nivel="info" [mensajes]="[a]" /></div> }
          }
        </section>

        @if (revision()) {
          <section class="mf-panel" aria-labelledby="p-alic">
            <div class="mf-panel-titulo">
              <h2 id="p-alic">Alícuotas</h2>
              <span class="mf-sub">Salen de percepción ÷ monto. Las que ARBA no acepta se cambian a mano: nunca se redondean solas.</span>
            </div>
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
          </section>

          <section class="mf-panel min-w-0" aria-labelledby="p-lineas">
            <div class="mf-panel-titulo">
              <h2 id="p-lineas">Líneas</h2>
              <span class="mf-sub">Podés editar, agregar o sacar líneas antes de generar</span>
              <span class="ml-auto flex flex-wrap items-center gap-2">
                <label class="flex items-center gap-1 text-sm"><input type="checkbox" [ngModel]="soloObs()" (ngModelChange)="soloObs.set($event)" /> Solo con observaciones</label>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" [disabled]="editando() !== null" (click)="agregar()"><app-icono nombre="mas" [tamano]="15" /> Agregar línea</button>
              </span>
            </div>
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
                        <td class="num">{{ alicuotaBorrador() }}</td>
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
                        <td class="num">{{ alicuota(f) === null ? '—' : (alicuota(f) | number: '1.2-2') }}</td>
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
          </section>

          <section class="mf-panel" aria-labelledby="p-rech">
            <div class="mf-panel-titulo">
              <h2 id="p-rech">Rechazos de ARBA</h2>
              <span class="mf-sub">Si ARBA rechazó el lote, pegá acá lo que muestra: se marcan las líneas que nombra.</span>
            </div>
            <textarea class="mf-input mono w-full" rows="4" aria-label="Texto de los rechazos de ARBA" placeholder="Línea 12: la alícuota no corresponde…"
              [ngModel]="textoRechazos()" (ngModelChange)="textoRechazos.set($event)"></textarea>
            @if (textoRechazos().trim()) {
              <p class="mf-sub mt-2 mb-0">
                @if (rechazadas().size) { Se marcaron en rojo {{ rechazadas().size }} líneas: {{ [...rechazadas()].slice(0, 20).join(', ') }}. }
                @else { No encontré números de línea en el texto («línea 12», «registro 12» o un número al principio del renglón). }
              </p>
            }
          </section>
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
          <label class="mf-campo"><span>Presentación</span>
            <select class="mf-select" name="q" [ngModel]="quincena()" (ngModelChange)="quincena.set(+$event)">
              <option [ngValue]="0">Mensual · todo el mes</option>
              <option [ngValue]="1">1.ª quincena · del 1 al 15</option>
              <option [ngValue]="2">2.ª quincena · del 16 a fin de mes</option>
            </select>
          </label>
          <div class="grid grid-cols-[1fr_5.5rem] gap-3">
            <label class="mf-campo"><span>Actividad</span>
              <select class="mf-select" name="act" [ngModel]="actividad()" (ngModelChange)="actividad.set($event)">
                <option value="P7">P7 · método percibido</option>
                <option value="D7">D7 · método devengado</option>
              </select>
            </label>
            <label class="mf-campo"><span>Lote</span><input class="mf-input" type="number" name="lote" min="1" max="99" [ngModel]="lote()" (ngModelChange)="lote.set(+$event)" /></label>
          </div>
          <p class="mf-sub m-0">CUIT del agente: <b class="mono">{{ cuitAgente() | cuit }}</b> · <a routerLink="/configuracion/automatizacion">cambiar</a></p>
          <div class="pc-nombre mono" title="Nombre del TXT; el ZIP lleva además el hash">{{ nombreArba() }}_‹hash›.zip</div>
          @if (conObservaciones()) {
            <p class="mf-sub m-0 text-[var(--color-aviso-texto)]">Hay {{ conObservaciones() }} líneas con observaciones: se genera igual y quedan en naranja en el Excel.</p>
          }
          <button class="mf-btn w-full" [disabled]="!archivo() || generando() || editando() !== null || !activas().length"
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
            <p class="mf-sub m-0">El ZIP lo cargás vos en ARBA («Carga por lote»). Nada se subió.</p>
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
  protected readonly meses = nombresMeses;
  protected readonly tipos = Object.entries(TIPOS);
  protected readonly error = signal<string[]>([]);
  protected readonly archivo = signal<File | null>(null);
  protected readonly revision = signal<Revision | null>(null);
  protected readonly hecho = signal<Hecho | null>(null);
  protected readonly generados = signal<Generado[]>([]);
  protected readonly generando = signal(false);
  protected readonly encima = signal(false);
  protected readonly cuitAgente = signal('');
  protected readonly permitidas = signal<number[]>([]);
  protected textoPermitidas = '';
  protected readonly soloObs = signal(false);
  protected readonly textoRechazos = signal('');

  private readonly hoy = new Date();
  protected readonly mes = signal(this.hoy.getMonth() || 12);
  protected readonly anio = signal(this.hoy.getMonth() ? this.hoy.getFullYear() : this.hoy.getFullYear() - 1);
  protected readonly quincena = signal(0);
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

  protected readonly periodo = computed(() => `${this.anio()}${String(this.mes()).padStart(2, '0')}${this.quincena()}`);
  protected readonly nombrePeriodo = computed(() => {
    const mes = `${this.meses[this.mes() - 1].toLowerCase()} ${this.anio()}`;
    return this.quincena() ? `la ${this.quincena()}.ª quincena de ${mes}` : mes;
  });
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
      const r = await this.api.post<Revision>('percepciones/revisar', f);
      const filas = r.filas.map((x) => this.desdeApi(x));
      this.ponerPeriodo(r.periodo);
      this.observaciones.set(new Map(filas.map((x, i) => [x.id, r.observaciones[i] ?? []])));
      this.filas.set(filas);
      this.revision.set(r);
    } catch (e) {
      this.archivo.set(null);
      this.error.set(explicar(e));
    }
  }

  private desdeApi(x: FilaApi): Fila {
    return { ...x, id: this.siguienteId++, monto: +x.monto, importe: +x.importe };
  }

  private ponerPeriodo(periodo: string | null): void {
    const m = periodo?.match(/^(\d{4})(\d{2})([012])$/);
    if (!m) return;
    this.anio.set(+m[1]);
    this.mes.set(+m[2]);
    this.quincena.set(+m[3]);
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
    };
  }

  // --- Período y alícuotas -------------------------------------------------------------------

  protected fuera(f: Fila): boolean {
    const m = f.fecha.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return true;
    const p = this.periodo();
    return `${m[3]}${m[2]}` !== p.slice(0, 6) || (p[6] !== '0' && String(+m[1] <= 15 ? 1 : 2) !== p[6]);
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
    return { cuit: '', fecha: '', tipo: 'F', letra: 'A', sucursal: '', emision: '', monto: '', importe: '', fecha_emision: '', operacion: 'A' };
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
      fecha_emision: (this.revision()?.largo ?? 71) === 71 ? (modelo?.fecha ?? '') : '',
      operacion: 'A',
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
    const faltan = [
      !b.cuit.trim() && 'el CUIT',
      !aDma(b.fecha) && 'la fecha de percepción',
      !/^\d{1,4}$/.test(b.sucursal.trim()) && 'la sucursal (hasta 4 números)',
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
              sucursal: b.sucursal.trim().padStart(4, '0'),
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
      const h = await this.api.post<Hecho>(`percepciones?${q}`, { original: await f.text(), filas: this.activas().map((x) => this.paraApi(x)) });
      this.hecho.set(h);
      this.toast.ok('TXT, ZIP y Excel generados', h.zip);
      void this.listar();
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.generando.set(false);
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

function escapar(t: string): string {
  return t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
