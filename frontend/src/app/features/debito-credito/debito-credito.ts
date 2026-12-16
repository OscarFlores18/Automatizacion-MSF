import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, explicar } from '../../core/services/api';
import { ConfiguracionService } from '../../core/services/arciba.service';
import { ProcesoService } from '../../core/services/proceso.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { AvanceBot } from '../../shared/components/avance-bot';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { Encabezado } from '../../shared/components/encabezado';
import { Esqueleto } from '../../shared/components/esqueleto';
import { Icono } from '../../shared/components/icono';
import { Manual } from '../../shared/components/manual';
import { Plegable } from '../../shared/components/plegable';
import { FilaExcel } from './fila-excel';
import { manualDebitoCredito } from './manual-debito-credito';

type Cual = 'mayor' | 'papel';

/** Un mes ya cargado, para volver a abrirlo. */
interface MesCargado {
  periodo: string;
  periodo_nombre: string;
  cargado: string;
  listo: boolean;
  con_mayor: boolean;
  problemas: number;
  total: number;
  asiento: boolean;
  bancos: number;
  hechas: number;
}

/** El último mes que se miró: al volver de otra sección se abre ese. */
let ultimoMes: string | null = null;

interface Compensacion {
  banco: string;
  debito: number;
  credito: number;
  importe: number;
  /** Lo que queda por usar antes y después de esta compensación. */
  disponible: number;
  queda: number;
  hecha: { importe: number; anticipo: string; numero: string; cuando: string; comprobante: { nombre: string } | null } | null;
}

/** Lo que calcula el backend (debito_credito.resumen) con los archivos del mes. */
interface Resumen {
  periodo: string;
  periodo_nombre: string;
  fecha_desde: string;
  fecha_hasta: string;
  archivos: Partial<Record<Cual, { nombre: string; cargado: string; origen: string; tamano: number }>>;
  movimientos: { fila: number; fecha: string; cuenta: 'debito' | 'credito'; detalle: string; debe: number; haber: number; banco: string | null; a_mano: boolean }[];
  columnas: string[];
  bancos: { banco: string; debito: number; credito: number; total: number }[];
  cuentas: { cuenta: string; nombre: string; debe: number; haber: number; saldo: number }[];
  avisos: string[];
  problemas: string[];
  papel: { hoja: string; etiqueta: string; filas: number[]; aviso: string | null } | null;
  asiento: {
    cuenta_filtro: string;
    filtro_desde: string;
    filtro_hasta: string;
    fecha_anterior: string;
    fecha: string;
    /** El del mes anterior, que se duplica, y el de este mes. */
    concepto_anterior: string;
    concepto: string;
    /** El asiento del mes ya figura en el Libro Mayor: cuál es. */
    ya_hecho: string | null;
    lineas: { cuenta: string; debe: number; haber: number }[];
    revision: { respuesta: 'si' | 'no'; cuando: string; por?: 'bot' } | null;
    /** Lo que leyó el bot en Xubio. `en_cero` nulo: no lo pudo asegurar y contesta la persona. */
    control: { en_cero: boolean | null; cuando: string; dudas: string[]; cuentas: { nombre: string; debe: number; haber: number; saldo: number | null }[] } | null;
  } | null;
  compensaciones: Compensacion[];
  listo: boolean;
  /** El Libro Mayor vino incompleto o con algo en el Haber: se puede reintentar. */
  mayor_con_errores: boolean;
}

type Pestana = 'archivos' | 'asiento' | 'arca';

/**
 * Débito y Crédito (ESBA Florida): del Libro Mayor de Xubio y los papeles de trabajo salen los
 * importes por banco, el Excel completo, el asiento de reclasificación y las compensaciones de
 * ARCA. Al cargar los papeles, el bot trae solo el Libro Mayor: en Xubio y en ARCA guarda y
 * confirma una persona.
 */
@Component({
  imports: [Alerta, AvanceBot, ConfirmModal, DatePipe, DecimalPipe, Encabezado, Esqueleto, FilaExcel, FormsModule, Icono, Manual, Plegable, RouterLink],
  styles: `
    .dc-grilla { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; align-items: start; }
    .dc-lado { position: sticky; top: 12px; }
    @media (max-width: 900px) { .dc-grilla { grid-template-columns: minmax(0, 1fr); } .dc-lado { position: static; } }
    .dc-pestanas { display: flex; gap: 6px; padding: 4px; border: 1px solid var(--color-borde); border-radius: 12px; background: var(--color-panel); }
    .dc-pestanas button { display: flex; flex: 1; align-items: center; justify-content: center; gap: 8px; padding: 8px 10px; border: 0; border-radius: 9px; background: transparent; color: var(--color-tenue); font: inherit; font-size: 0.9rem; font-weight: 700; cursor: pointer; }
    .dc-pestanas button:hover:not(:disabled) { background: var(--color-panel-alt); }
    .dc-pestanas button:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 1px; }
    .dc-pestanas button[aria-selected='true'] { background: var(--color-marino); color: #fff; }
    .dc-pestanas button:disabled { opacity: 0.5; cursor: not-allowed; }
    .dc-pestanas i { display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--color-ok); color: #fff; font-size: 0.68rem; font-style: normal; }
    .dc-pestanas i.mal { background: var(--color-aviso); }
    .dc-mes { margin-left: auto; color: var(--color-tenue); font-size: 0.82rem; font-weight: 600; }
    .dc-mes b { color: var(--color-texto); }
    .dc-elegir { display: inline-block; width: 170px; }
    .dc-enlace { padding: 0; border: 0; background: none; color: var(--color-acento-texto); font: inherit; text-decoration: underline; cursor: pointer; }
    .dc-bancos { width: 100%; margin-top: 10px; border-collapse: collapse; font-size: 0.86rem; font-variant-numeric: tabular-nums; }
    .dc-bancos th { color: var(--color-tenue); font-size: 0.74rem; text-align: left; }
    .dc-bancos th, .dc-bancos td { padding: 4px 8px; border-bottom: 1px solid var(--color-borde); }
    .dc-bancos tfoot td { border-bottom: 0; }
    .dc-bancos .num { text-align: right; }
    .dc-meses { display: flex; flex-direction: column; gap: 6px; max-height: 190px; margin: 0; padding: 0; overflow: auto; list-style: none; }
    .dc-meses button { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border: 1px solid var(--color-borde); border-radius: 8px; background: #fff; color: inherit; font: inherit; font-size: 0.86rem; font-weight: 600; text-align: left; cursor: pointer; }
    .dc-meses button[aria-current] { border-color: var(--color-acento); background: var(--color-info-suave); }
    .dc-zona { display: flex; min-height: 140px; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 16px; border: 2px dashed #c6d2e1; border-radius: 10px; background: #fafbfd; text-align: center; cursor: pointer; }
    .dc-zona:hover, .dc-zona.encima { border-color: var(--color-acento); background: var(--color-info-suave); }
    .dc-zona:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
    .dc-zona p { margin: 0; color: var(--color-tenue); font-size: 0.8rem; }
    .dc-zona .ic { color: var(--color-acento); }
    .dc-cargado { display: flex; min-height: 64px; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; }
    .dc-archivos { display: flex; flex-direction: column; gap: 8px; }
    .dc-paso { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; font-size: 1rem; font-weight: 800; }
    .dc-num { display: grid; flex: none; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--color-marino); color: #fff; font-size: 0.78rem; }
    .dc-dos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    @media (max-width: 900px) { .dc-dos { grid-template-columns: minmax(0, 1fr); } }
    .dc-caja { display: flex; flex-direction: column; gap: 10px; padding: 14px; border: 1px solid var(--color-borde); border-radius: 10px; background: var(--color-panel-alt); }
    .dc-caja h3 { margin: 0; font-size: 0.95rem; font-weight: 700; }
    .dc-caja p { margin: 0; }
    .dc-botones { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .dc-datos { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 14px; margin: 10px 0 14px; font-size: 0.9rem; }
    .dc-datos dt { color: var(--color-tenue); }
    .dc-datos dd { margin: 0; font-weight: 600; }
    .dc-lista { display: flex; flex-direction: column; gap: 6px; margin: 10px 0 14px; padding-left: 22px; list-style: decimal; font-size: 0.9rem; }
    .dc-importe { font-size: 1.5rem; font-weight: 800; }
    .dc-copiar { display: inline-grid; place-items: center; width: 26px; height: 26px; margin-left: 4px; border: 1px solid var(--color-borde); border-radius: 6px; background: var(--color-panel); color: var(--color-tenue); cursor: pointer; vertical-align: middle; }
    .dc-copiar:hover { color: var(--color-acento); }
    .dc-cero { color: var(--color-ok-texto); }
    .dc-saldo { color: var(--color-error-texto); }
    tfoot td { font-weight: 800; }
  `,
  template: `
    <app-encabezado titulo="Débito y Crédito" [bajada]="empresa() + ' · Cargá los papeles de trabajo y el bot trae el Libro Mayor de Xubio.'">
      @if (datos(); as d) { <app-manual data-tour="dc-manual" titulo="Manual del mes" [bajada]="'Débito y Crédito · ' + d.periodo_nombre" [capitulos]="manual()" [inicio]="capitulo()" [clave]="d.periodo" /> }
    </app-encabezado>

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (datos(); as d) {
    <div class="dc-grilla">
      <div class="flex min-w-0 flex-col gap-3">
        <div class="dc-pestanas" role="tablist" aria-label="Pasos del mes">
          <button type="button" role="tab" [attr.aria-selected]="pestana() === 'archivos'" (click)="elegida.set('archivos')">@if (d.listo) { <i aria-hidden="true">✓</i> } @else if (d.problemas.length) { <i class="mal" aria-hidden="true">!</i> } Archivos</button>
          <button type="button" role="tab" [attr.aria-selected]="pestana() === 'asiento'" [disabled]="!d.listo" (click)="elegida.set('asiento')">@if (d.asiento?.revision; as r) { <i [class.mal]="r.respuesta === 'no'" aria-hidden="true">{{ r.respuesta === 'si' ? '✓' : '!' }}</i> } Asiento en Xubio</button>
          <button type="button" role="tab" [attr.aria-selected]="pestana() === 'arca'" [disabled]="!d.listo || d.asiento?.revision?.respuesta !== 'si'" (click)="elegida.set('arca')">@if (todoHecho()) { <i aria-hidden="true">✓</i> } ARCA</button>
        </div>

        @if (pestana() === 'archivos') {
          <section class="mf-panel" aria-labelledby="dc-1" data-tour="dc-papeles">
            <div class="dc-paso"><span class="dc-num">1</span> <h2 id="dc-1" class="m-0 text-base font-extrabold">Archivos</h2>
              @if (d.archivos.papel) {
                <span class="dc-mes">Mes detectado: <b>{{ d.periodo_nombre }}</b>
                  @if (cambiandoMes()) {
                    · Es <input class="mf-input dc-elegir" type="month" [value]="d.periodo" (change)="cambiarMes($event)" aria-label="Mes de los papeles de trabajo" />
                  } @else if (!hayHechas()) { · <button type="button" class="dc-enlace" [disabled]="bloqueado()" (click)="cambiandoMes.set(true)">¿No es ese?</button> }</span>
              }</div>
            @if (d.archivos.papel; as a) {
              <div class="dc-archivos">
                <app-fila-excel cual="papel" etiqueta="Papeles de trabajo" [periodo]="d.periodo" [nombre]="a.nombre" [tamano]="a.tamano" [filas]="d.papel?.filas ?? []" [conQuitar]="true" [noSeQuita]="noSeQuita()" (quitar)="pedirQuitar('papel')">
                  <button accion type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="cargando()" (click)="entradaPapel.click()">Cargar otro</button>
                </app-fila-excel>
                @if (d.archivos.mayor; as m) {
                  <app-fila-excel cual="mayor" etiqueta="Libro Mayor de Xubio" [periodo]="d.periodo" [nombre]="m.nombre" [tamano]="m.tamano" [conQuitar]="true" [noSeQuita]="noSeQuita()" (quitar)="pedirQuitar('mayor')">
                    <ng-container ngProjectAs="[detalle]">@if (conErrores()) { <span class="mf-badge mf-badge-aviso">Vino con errores</span> }</ng-container>
                    <ng-container ngProjectAs="[accion]">@if (conErrores()) {
                      <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="bloqueado() || !credencial()" (click)="bajarMayor()"><app-icono nombre="refrescar" [tamano]="15" /> Reintentar</button>
                    }</ng-container>
                  </app-fila-excel>
                } @else {
                  <div class="dc-cargado"><app-icono nombre="planilla" [tamano]="22" />
                    <span class="flex-1">{{ trayendo() ? 'Trayendo el Libro Mayor de Xubio…' : 'El Libro Mayor de Xubio todavía no está.' }}</span>
                    @if (!trayendo()) { <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="bloqueado() || !credencial()" (click)="bajarMayor()"><app-icono nombre="refrescar" [tamano]="15" /> {{ conErrores() ? 'Reintentar' : 'Traerlo' }}</button> }</div>
                }
              </div>
            } @else {
              <div class="dc-archivos">
              <div class="dc-zona" [class.encima]="encima()" role="button" tabindex="0" aria-label="Cargar los papeles de trabajo"
                (click)="entradaPapel.click()" (keydown.enter)="entradaPapel.click()" (keydown.space)="$event.preventDefault(); entradaPapel.click()"
                (dragover)="$event.preventDefault(); encima.set(true)" (dragleave)="encima.set(false)" (drop)="soltar($event)">
                <app-icono class="ic" nombre="planilla" [tamano]="28" [trazo]="1.75" />
                <strong>Excel de papeles de trabajo <span class="text-[var(--color-error)]" title="Obligatorio">*</span></strong>
                <p>El mes se detecta solo y el bot trae el Libro Mayor de Xubio. Tu Excel no se modifica.</p>
                <p><span class="font-semibold text-[var(--color-acento-texto)]">Arrastralo acá</span> o hacé clic para elegirlo</p>
              </div>
              @if (d.archivos.mayor; as m) {
                <app-fila-excel cual="mayor" etiqueta="Libro Mayor de Xubio" [periodo]="d.periodo" [nombre]="m.nombre" [tamano]="m.tamano" [conQuitar]="true" [noSeQuita]="noSeQuita()" (quitar)="pedirQuitar('mayor')" />
              }
              </div>
            }
            <input #entradaPapel type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" (change)="elegirPapel($event)" />
          </section>

          @if (d.problemas.length) { <app-alerta nivel="error" titulo="Para seguir hay que resolver esto" [mensajes]="d.problemas" /> }
          @if (d.avisos.length) { <app-alerta nivel="aviso" titulo="Para revisar" [mensajes]="d.avisos" /> }

          @if (d.archivos.papel && d.movimientos.length) {
            <section class="mf-panel" aria-labelledby="dc-2" data-tour="dc-listo">
              <div class="dc-paso"><span class="dc-num">2</span> <h2 id="dc-2" class="m-0 text-base font-extrabold">Papeles completos</h2>
                @if (d.listo) { <button type="button" class="mf-btn mf-btn-chico ml-auto" (click)="elegida.set('asiento')">Seguir con el asiento →</button> }</div>
              @if (d.listo && d.archivos.papel) {
                <app-fila-excel cual="actualizado" [etiqueta]="'Con ' + d.periodo_nombre" [periodo]="d.periodo" [nombre]="d.archivos.papel.nombre" [filas]="d.papel?.filas ?? []">
                  <span detalle>Filas {{ d.papel?.filas?.join(' y ') }} ({{ d.papel?.etiqueta }})</span>
                </app-fila-excel>
              }
              <table class="dc-bancos">
                <thead><tr><th>Banco</th><th class="num">Débito</th><th class="num">Crédito</th><th class="num">Total</th></tr></thead>
                <tbody>
                  @for (b of d.bancos; track b.banco) { @if (b.total) {
                    <tr><td>{{ b.banco }}</td><td class="num">{{ b.debito | number: '1.2-2' }}</td><td class="num">{{ b.credito | number: '1.2-2' }}</td><td class="num">{{ b.total | number: '1.2-2' }}</td></tr>
                  } }
                </tbody>
                <tfoot><tr><td>Total del mes</td>@for (c of d.cuentas; track c.cuenta) { <td class="num">{{ c.debe | number: '1.2-2' }}</td> }<td class="num">{{ totalAsiento() | number: '1.2-2' }}</td></tr></tfoot>
              </table>
              @if (d.papel?.aviso; as x) { <p class="mf-sub mt-2 mb-0">{{ x }}</p> }
            </section>

          <app-plegable titulo="Movimientos del Libro Mayor" clave="dc-movimientos" [cerradoAlEmpezar]="!sinBanco()"
            [resumen]="d.movimientos.length + ' movimientos' + (sinBanco() ? ' · ' + sinBanco() + ' sin banco' : '')" sub="El banco se reconoce por la descripción. Si está mal o falta, elegilo acá.">
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead><tr><th>Fecha</th><th>Cuenta</th><th>Descripción</th><th class="num">Debe</th><th class="num">Haber</th><th>Banco</th></tr></thead>
                <tbody>
                  @for (m of d.movimientos; track m.fila) {
                    <tr>
                      <td>{{ m.fecha }}</td><td>{{ m.cuenta === 'debito' ? 'Débito' : 'Crédito' }}</td><td>{{ m.detalle }}</td>
                      <td class="num">{{ m.debe | number: '1.2-2' }}</td><td class="num">{{ m.haber | number: '1.2-2' }}</td>
                      <td><select class="mf-select" [ngModel]="m.banco" (ngModelChange)="elegirBanco(m.fila, $event)" [disabled]="hayHechas() || ocupado()" [attr.aria-label]="'Banco de la fila ' + m.fila">
                        @if (!m.banco && !m.debe) { <option [ngValue]="null">— (asiento)</option> }
                        @else if (!m.banco) { <option [ngValue]="null">Elegí el banco</option> }
                        @for (b of d.columnas; track b) { <option [ngValue]="b">{{ b }}</option> }
                      </select></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </app-plegable>
          }
        }

        @if (d.listo && d.asiento; as a) {
          @if (pestana() === 'asiento') {
          <section class="mf-panel" aria-labelledby="dc-3" data-tour="dc-asiento">
            <h2 id="dc-3" class="dc-paso"><span class="dc-num">3</span> Asiento de reclasificación en Xubio</h2>
            @if (a.ya_hecho) {
              <app-alerta nivel="ok" titulo="El asiento de este mes ya está hecho en Xubio: no lo cargues de nuevo" [mensajes]="[a.ya_hecho]" />
              <p class="mf-sub mt-3">Salió del Libro Mayor que trajo el bot. Esto es lo que tiene que tener:</p>
            } @else {
            <p class="mf-sub mt-0">Esto lo cargás y guardás vos en Xubio. Acá está qué poner en cada lugar.</p>
            <ol class="dc-lista">
              <li>Libro Mayor → filtro <b>{{ a.cuenta_filtro }}</b>, del <b>{{ a.filtro_desde }}</b> al <b>{{ a.filtro_hasta }}</b>.</li>
              <li>Abrí el asiento manual del <b>{{ a.fecha_anterior }}</b>, «{{ a.concepto_anterior }}», y tocá <b>Duplicar</b>.</li>
              <li>Fecha: <b>{{ a.fecha }}</b></li>
              <li>Concepto, y la descripción de los 3 renglones: <b>{{ a.concepto }}</b>
                <button type="button" class="dc-copiar" (click)="copiar(a.concepto)" aria-label="Copiar el concepto" title="Copiar"><app-icono nombre="copiar" [tamano]="14" /></button></li>
              <li>Importes:</li>
            </ol>
            }
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead><tr><th>Cuenta</th><th class="num">Debe</th><th class="num">Haber</th></tr></thead>
                <tbody>
                  @for (l of a.lineas; track l.cuenta) {
                    <tr><td class="font-semibold">{{ l.cuenta }}</td>
                      <td class="num">@if (l.debe) { {{ l.debe | number: '1.2-2' }} } @else { — }</td>
                      <td class="num">@if (l.haber) { {{ l.haber | number: '1.2-2' }} } @else { — }</td></tr>
                  }
                </tbody>
              </table>
            </div>
            <div class="dc-caja mt-3">
              <h3>¿Impuesto al débito e Impuesto al crédito quedaron en cero en Xubio?</h3>
              @if (a.control; as c) {
                <div class="mf-scroll">
                  <table class="mf-tabla">
                    <thead><tr><th>Lo que leyó el bot</th><th class="num">Debe</th><th class="num">Haber</th><th class="num">Saldo</th></tr></thead>
                    <tbody>
                      @for (l of c.cuentas; track l.nombre) {
                        <tr><td class="font-semibold">{{ l.nombre }}</td><td class="num">{{ l.debe | number: '1.2-2' }}</td><td class="num">{{ l.haber | number: '1.2-2' }}</td>
                          <td class="num font-bold" [class.dc-cero]="l.saldo === 0" [class.dc-saldo]="l.saldo">{{ l.saldo === null ? 'No se leyó' : (l.saldo | number: '1.2-2') }}</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
                <p class="mf-sub">Leído en Xubio el {{ c.cuando | date: 'dd/MM HH:mm' }}, del {{ d.fecha_desde }} al {{ d.fecha_hasta }}.</p>
                @if (c.dudas.length) { <app-alerta nivel="aviso" [titulo]="c.en_cero === null ? 'El bot no lo pudo asegurar: contestalo vos' : 'Para revisar'" [mensajes]="c.dudas" /> }
              }
              @if (a.ya_hecho && !a.revision && !a.control) { <p class="mf-sub">En el Libro Mayor del {{ d.archivos.mayor?.cargado | date: 'dd/MM HH:mm' }} las dos figuran en cero. Confirmalo para pasar a ARCA.</p> }
              @if (a.revision; as r) {
                <p class="text-sm">@if (r.respuesta === 'si') { <span class="mf-badge mf-badge-ok">Sí, quedaron en cero</span> } @else { <span class="mf-badge mf-badge-error">Todavía tienen saldo</span> } <span class="mf-tenue ml-1">{{ r.por === 'bot' ? 'Lo controló el bot' : 'Lo marcaste vos' }} · {{ r.cuando | date: 'dd/MM/yyyy HH:mm' }}</span></p>
                @if (r.respuesta === 'no') { <p class="mf-sub">Revisá el asiento en Xubio. Cuando lo corrijas, volvé a controlarlo para pasar a ARCA.</p> }
              }
              @if (a.revision?.respuesta !== 'si' && !controlando()) { <p class="mf-sub">El bot abre el Libro Mayor del mes en Xubio, lee los saldos y te deja la pantalla abierta para que la veas. No cambia nada.</p> }
              <div class="dc-botones">
                <button type="button" class="mf-btn mf-btn-chico" [class.mf-btn-suave]="a.revision?.respuesta === 'si'" [disabled]="ocupado() || proceso.corriendo() || !credencial()" (click)="lanzar('asiento')"><app-icono nombre="refrescar" [tamano]="15" /> {{ controlando() ? 'El bot está en Xubio…' : a.control ? 'Controlar de nuevo con el bot' : 'Controlar con el bot' }}</button>
                @if (a.revision?.respuesta === 'si') { <button type="button" class="mf-btn mf-btn-chico" (click)="elegida.set('arca')">Seguir con ARCA →</button> }
              </div>
              @if (!hayHechas()) {
                <div class="dc-botones"><span class="mf-sub">O contestalo vos:</span>
                  <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="ocupado()" (click)="revisar('si')">Sí, las dos en cero</button>
                  <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="ocupado()" (click)="revisar('no')">No, queda saldo</button>
                </div>
              }
            </div>
          </section>
          }
          @if (pestana() === 'arca') {
            @if (todoHecho()) {
              <app-alerta nivel="ok" titulo="Las compensaciones del mes están registradas"
                [mensajes]="['Falta un último paso: mandá el Gmail con los comprobantes y el saldo pendiente de Ganancias.']" />
            }
            <section class="mf-panel" aria-labelledby="dc-4" data-tour="dc-arca">
              <h2 id="dc-4" class="dc-paso"><span class="dc-num">4</span> Compensaciones en ARCA, una por banco</h2>
              <dl class="dc-datos">
                <dt>Origen</dt><dd>Impuesto sobre los débitos y créditos · período fiscal {{ periodoArca() }} · anticipo/cuota 0</dd>
                <dt>Destino</dt><dd>10 - Ganancias Sociedades · año {{ anio() }} · establecimiento 0</dd>
                <dt>Anticipo</dt><dd>El más bajo de la lista: si figuran 7, 8 y 9, va el 7. Anotá cuál usaste.</dd>
              </dl>
              <div class="dc-dos">
                @for (c of d.compensaciones; track c.banco) {
                  <div class="dc-caja">
                    <div class="dc-botones"><h3 class="flex-1">{{ c.banco }}</h3>
                      @if (c.hecha) { <span class="mf-badge mf-badge-ok">Registrada</span> } @else { <span class="mf-badge mf-badge-aviso">Pendiente</span> }</div>
                    <p class="text-sm">{{ c.debito | number: '1.2-2' }} + {{ c.credito | number: '1.2-2' }} =</p>
                    <p class="dc-importe">{{ c.importe | number: '1.2-2' }}
                      <button type="button" class="dc-copiar" (click)="copiar(paraPegar(c.importe))" [attr.aria-label]="'Copiar el importe de ' + c.banco" title="Copiar"><app-icono nombre="copiar" [tamano]="14" /></button></p>
                    <p class="mf-sub">Crédito del mes antes: {{ c.disponible | number: '1.2-2' }} · después: {{ c.queda | number: '1.2-2' }}</p>
                    @if (c.hecha; as h) {
                      <p class="text-sm">Anticipo <b>{{ h.anticipo }}</b> · comprobante n.º <b>{{ h.numero }}</b> · {{ h.cuando | date: 'dd/MM/yyyy HH:mm' }}</p>
                      <div class="dc-botones">
                        @if (h.comprobante) { <a class="mf-btn mf-btn-suave mf-btn-chico" [href]="enlace('comprobante:' + c.banco)" download><app-icono nombre="descargar" [tamano]="15" /> Comprobante</a> }
                        <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="ocupado()" (click)="pdf.click()">{{ h.comprobante ? 'Cambiar PDF' : 'Guardar el PDF acá' }}</button>
                        <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="aSacar.set(c.banco); confirmarSacar.set(true)">Sacar registro</button>
                        <input #pdf type="file" hidden accept=".pdf,application/pdf" (change)="subirComprobante(c.banco, $event)" />
                      </div>
                    } @else {
                      <form class="dc-botones" (ngSubmit)="registrar(c.banco)">
                        <input class="mf-input w-28" [name]="'anticipo-' + c.banco" [(ngModel)]="anticipo[c.banco]" placeholder="Anticipo" [attr.aria-label]="'Anticipo de ' + c.banco" maxlength="20" />
                        <input class="mf-input w-44" [name]="'numero-' + c.banco" [(ngModel)]="numero[c.banco]" placeholder="N.º de comprobante" [attr.aria-label]="'Número de comprobante de ' + c.banco" maxlength="60" />
                        <button type="submit" class="mf-btn mf-btn-chico" [disabled]="ocupado() || !anticipo[c.banco]?.trim() || !numero[c.banco]?.trim()">Ya la confirmé en ARCA</button>
                      </form>
                    }
                  </div>
                }
              </div>
              <p class="mf-sub mt-3 mb-0">Si ARCA se cuelga al confirmar, antes de repetir fijate en ARCA si ya quedó registrada.</p>
            </section>
          }
        }
      </div>

      <aside class="dc-lado flex min-w-0 flex-col gap-3">
        <section class="mf-panel flex flex-col gap-3" aria-labelledby="dc-bot" data-tour="dc-mayor">
          <h2 id="dc-bot" class="m-0 text-base font-extrabold">{{ pestana() === 'arca' ? 'Bot de ARCA' : 'Bot de Xubio' }}</h2>
          @if (pestana() === 'arca') {
            @if (procesoArca(); as p) { <app-avance-bot [proceso]="p" nombre="ARCA" alTerminar="Se cerró ARCA" /> }
            @if (!todoHecho() && procesoArca()?.estado !== 'corriendo') {
              <p class="mf-sub m-0">Entra con la clave de {{ empresa() }} y te deja en Utilización de Créditos Especiales. Ahí completás los datos y confirmás vos: <b>el bot nunca confirma.</b></p>
              @if (credencialArca() === false) { <p class="mf-ayuda m-0">Falta la cuenta de ARCA: cargala en <a routerLink="/configuracion/credenciales">Credenciales</a>.</p> }
              <button type="button" class="mf-btn w-full" [disabled]="ocupado() || proceso.corriendo() || !credencialArca()" (click)="lanzar('arca')">Abrir ARCA con el bot</button>
            }
          } @else {
            @if (pestana() === 'asiento' && procesoControl(); as p) { <app-avance-bot [proceso]="p" nombre="Control del asiento" /> }
            @else if (procesoXubio(); as p) { <app-avance-bot [proceso]="p" nombre="Libro Mayor" /> }
            @else if (d.archivos.mayor; as m) {
              <p class="m-0 text-sm"><b>Libro Mayor traído</b> el {{ m.cargado | date: 'dd/MM HH:mm' }}.<br /><span class="mf-tenue">{{ d.movimientos.length }} movimientos, del {{ d.fecha_desde }} al {{ d.fecha_hasta }}</span></p>
            } @else { <p class="mf-sub m-0">Arranca solo cuando cargás los papeles de trabajo. Lee el Libro Mayor y no cambia nada en Xubio.</p> }
            @if (credencial() === false) { <p class="mf-ayuda m-0">Falta la cuenta de Xubio: cargala en <a routerLink="/configuracion/credenciales">Credenciales</a>.</p> }
            @if (proceso.corriendo() && !trayendo() && !(controlando() && pestana() === 'asiento')) { <p class="mf-sub m-0">Hay otro bot trabajando: cuando termine se puede usar este.</p> }
          }
        </section>

        @if (historial().length) {
          <section class="mf-panel flex flex-col gap-3" aria-labelledby="dc-hist" data-tour="dc-historial">
            <h2 id="dc-hist" class="m-0 text-base font-extrabold">Meses cargados</h2>
            <ul class="dc-meses">
              @for (h of historial(); track h.periodo) {
                <li><button type="button" [attr.aria-current]="h.periodo === d.periodo ? 'true' : null" (click)="abrir(h.periodo)"><span>{{ h.periodo_nombre }}</span>
                  @if (h.problemas) { <span class="mf-badge mf-badge-aviso">Para revisar</span> }
                  @else if (!h.con_mayor) { <span class="mf-badge mf-badge-tenue">Falta el mayor</span> }
                  @else if (!h.asiento) { <span class="mf-badge mf-badge-tenue">Falta el asiento</span> }
                  @else if (h.hechas < h.bancos) { <span class="mf-badge mf-badge-tenue">ARCA {{ h.hechas }} de {{ h.bancos }}</span> }
                  @else { <span class="mf-badge mf-badge-ok">Completo</span> }</button></li>
              }
            </ul>
          </section>
        }
      </aside>
    </div>
    } @else if (!error().length) { <section class="mf-panel"><app-esqueleto [cantidad]="6" /></section> }

    <app-confirm-modal [(abierto)]="confirmarSacar" [titulo]="'¿Sacar el registro de ' + aSacar() + '?'" textoConfirmar="Sacar registro" [peligro]="true" (confirmado)="sacar()">
      Se borra solo lo anotado acá. <b>En ARCA no cambia nada</b>: si la compensación se hizo, sigue hecha.
    </app-confirm-modal>
    <app-confirm-modal [(abierto)]="confirmarQuitar" [titulo]="aQuitar() === 'papel' ? '¿Quitar los papeles de trabajo?' : '¿Quitar el Libro Mayor?'" textoConfirmar="Quitar" [peligro]="true" (confirmado)="quitar()">
      {{ aQuitar() === 'papel' ? 'Después podés cargar otro Excel.' : 'Después lo podés volver a traer de Xubio.' }}
      @if (datos()?.listo) { Los papeles completos dejan de verse hasta que estén los dos archivos, y vas a tener que confirmar de nuevo el asiento. }
    </app-confirm-modal>
  `,
})
export class DebitoCredito implements OnDestroy {
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);
  private readonly config = inject(ConfiguracionService);
  protected readonly proceso = inject(ProcesoService);

  /** Sale de los papeles de trabajo. Sin ninguno cargado, el mes pasado. */
  private readonly periodo = signal(ultimoMes ?? mesPasado());
  protected readonly elegida = signal<Pestana | null>(null);
  protected readonly cambiandoMes = signal(false);

  protected readonly datos = signal<Resumen | null>(null);
  protected readonly historial = signal<MesCargado[]>([]);
  protected readonly encima = signal(false);
  protected readonly error = signal<string[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly empresa = signal('');
  protected readonly credencial = signal<boolean | null>(null);
  protected readonly credencialArca = signal<boolean | null>(null);
  protected readonly confirmarSacar = signal(false);
  protected readonly aSacar = signal('');
  protected readonly confirmarQuitar = signal(false);
  protected readonly aQuitar = signal<Cual>('papel');
  protected anticipo: Record<string, string> = {};
  protected numero: Record<string, string> = {};

  protected readonly sinBanco = computed(() => this.datos()?.movimientos.filter((m) => !m.banco && m.debe).length ?? 0);
  protected readonly totalAsiento = computed(() => this.datos()?.asiento?.lineas.at(-1)?.debe ?? 0);
  protected readonly hayHechas = computed(() => !!this.datos()?.compensaciones.some((c) => c.hecha));
  protected readonly todoHecho = computed(() => !!this.datos()?.compensaciones.length && this.datos()!.compensaciones.every((c) => c.hecha));
  protected readonly anio = computed(() => this.periodo().slice(0, 4));
  /** Como lo pide ARCA: 20261100. */
  protected readonly periodoArca = computed(() => this.periodo().replace('-', '') + '00');
  private readonly procesoDe = (titulo: RegExp) => computed(() => {
    const p = this.proceso.de('debito-credito');
    return p?.titulo.endsWith(this.periodo()) && titulo.test(p.titulo) ? p : null;
  });
  protected readonly procesoXubio = this.procesoDe(/Xubio/);
  protected readonly procesoArca = this.procesoDe(/ARCA/);
  protected readonly procesoControl = this.procesoDe(/Control del asiento/);
  protected readonly controlando = computed(() => this.procesoControl()?.estado === 'corriendo');
  /** El bot ya leyó los saldos, aunque siga esperando con la ventana abierta. */
  private readonly controlLeido = computed(() => (this.procesoControl()?.resultado?.en_cero !== undefined ? this.procesoControl()!.id : null));
  protected readonly trayendo = computed(() => this.procesoXubio()?.estado === 'corriendo');
  /** No se cambian los archivos con compensaciones hechas ni mientras el bot los está trayendo. */
  protected readonly bloqueado = computed(() => this.ocupado() || this.hayHechas() || this.proceso.corriendo());

  /** Por qué no se puede quitar un Excel ahora (vacío: se puede). */
  protected readonly noSeQuita = computed(() =>
    this.hayHechas() ? 'Ya hay compensaciones registradas con estos importes: primero sacá el registro en ARCA'
    : this.proceso.corriendo() ? 'Hay un bot trabajando: esperá a que termine'
    : this.ocupado() ? 'Esperá un momento' : '');
  protected readonly manual = computed(() => (this.datos() ? manualDebitoCredito(this.datos()!, this.empresa()) : []));
  /** El capítulo del paso en el que está. */
  protected readonly capitulo = computed(() => (this.todoHecho() ? 4 : { archivos: 0, asiento: 2, arca: 3 }[this.pestana()]));

  /** Otros papeles sí se pueden cargar: van al mes que les corresponde. */
  protected readonly cargando = computed(() => this.ocupado() || this.proceso.corriendo());
  /** Solo entonces se puede volver a traer el Libro Mayor. */
  protected readonly conErrores = computed(() => {
    const p = this.procesoXubio()?.estado;
    return !!this.datos()?.mayor_con_errores || (!!p && !['corriendo', 'terminado'].includes(p));
  });

  /** La que eligió la persona, si se puede; al entrar, ARCA si ya se llegó hasta ahí. */
  protected readonly pestana = computed<Pestana>(() => {
    const d = this.datos();
    if (!d?.listo) return 'archivos';
    const enArca = d.asiento?.revision?.respuesta === 'si';
    const p = this.elegida() ?? (enArca ? 'arca' : 'archivos');
    return p === 'arca' && !enArca ? 'asiento' : p;
  });

  private readonly dejar = this.proceso.escuchar((p) => {
    if (p.seccion === 'debito-credito') void this.traer();
  });

  constructor() {
    effect(() => {
      if (this.controlLeido()) untracked(() => void this.traer());
    });
    void this.empezar();
    Promise.all([this.config.credenciales(), this.config.ajustes()]).then(
      ([c, a]) => {
        this.credencial.set(!!c.find((x) => x.sistema === 'xubio')?.tiene_clave);
        this.credencialArca.set(!!c.find((x) => x.sistema === 'arca')?.tiene_clave);
        this.empresa.set(a.empresa_debito_credito);
      },
      (e) => this.error.set(explicar(e)),
    );
  }

  ngOnDestroy(): void {
    this.dejar();
  }

  protected enlace(cual: string): string {
    return `/api/debito-credito/${this.periodo()}/archivos/${encodeURIComponent(cual)}`;
  }

  /** «25305,22»: sin separador de miles, como se escribe en ARCA. */
  protected paraPegar(importe: number): string {
    return importe.toFixed(2).replace('.', ',');
  }

  /** Se abre el último mes cargado. */
  private async empezar(): Promise<void> {
    await this.listar();
    const meses = this.historial();
    if (!ultimoMes && meses.length) this.periodo.set(meses[0].periodo);
    await this.traer(false);
  }

  protected abrir(periodo: string): void {
    ultimoMes = periodo;
    this.periodo.set(periodo);
    this.datos.set(null);
    this.error.set([]);
    this.elegida.set(null);
    this.cambiandoMes.set(false);
    this.anticipo = {};
    this.numero = {};
    void this.traer();
  }

  /** El mes detectado no era: los papeles pasan al que se elige y se trae ese Libro Mayor. */
  protected async cambiarMes(evento: Event): Promise<void> {
    const periodo = (evento.target as HTMLInputElement).value;
    if (!periodo || periodo === this.periodo()) return;
    await this.cargarEnSuMes(() => this.api.put<Resumen>(`debito-credito/${this.periodo()}/mes`, { periodo }));
  }

  protected async traer(listar = true): Promise<void> {
    const periodo = this.periodo();
    if (listar) void this.listar();
    try {
      const d = await this.api.get<Resumen>(`debito-credito/${periodo}`);
      if (periodo === this.periodo()) this.datos.set(d);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected elegirPapel(evento: Event): void {
    this.conArchivo(evento, (f) => this.subirPapel(f));
  }

  protected soltar(evento: DragEvent): void {
    evento.preventDefault();
    this.encima.set(false);
    const f = evento.dataTransfer?.files[0];
    if (f && !this.cargando()) void this.subirPapel(f);
  }

  private subirPapel(f: File): Promise<void> {
    return this.cargarEnSuMes(() => this.api.put<Resumen>('debito-credito/archivos/papel', f, { nombre: f.name }));
  }

  /** Los papeles quedan en el mes que les corresponde y el Libro Mayor de ese mes se trae solo. */
  private async cargarEnSuMes(pedido: () => Promise<Resumen>): Promise<void> {
    const listo = await this.intentar(async () => {
      const d = await pedido();
      ultimoMes = d.periodo;
      this.periodo.set(d.periodo);
      this.elegida.set('archivos');
      this.cambiandoMes.set(false);
      return d;
    }, 'Papeles de trabajo cargados');
    if (listo && this.credencial()) await this.bajarMayor();
  }

  private async listar(): Promise<void> {
    try {
      this.historial.set(await this.api.get<MesCargado[]>('debito-credito'));
    } catch {
      /* el error de conexión ya lo muestra la página */
    }
  }

  protected subirComprobante(banco: string, evento: Event): void {
    this.conArchivo(evento, (f) => this.hacer(`compensaciones/${encodeURIComponent(banco)}/comprobante`, f, { nombre: f.name }, 'Comprobante guardado'));
  }

  protected elegirBanco(fila: number, banco: string | null): void {
    void this.hacer('banco', { fila, banco });
  }

  protected async revisar(respuesta: 'si' | 'no'): Promise<void> {
    if (await this.hacer('asiento', { respuesta })) this.elegida.set(respuesta === 'si' ? 'arca' : 'asiento');
  }

  protected registrar(banco: string): void {
    void this.hacer(`compensaciones/${encodeURIComponent(banco)}`, { anticipo: this.anticipo[banco], numero: this.numero[banco] }, {}, 'Compensación registrada');
  }

  protected async sacar(): Promise<void> {
    await this.intentar(() => this.api.delete<Resumen>(`debito-credito/${this.periodo()}/compensaciones/${encodeURIComponent(this.aSacar())}`));
  }

  protected pedirQuitar(cual: Cual): void {
    this.aQuitar.set(cual);
    this.confirmarQuitar.set(true);
  }

  protected async quitar(): Promise<void> {
    this.elegida.set('archivos');
    await this.intentar(() => this.api.delete<Resumen>(`debito-credito/${this.periodo()}/archivos/${this.aQuitar()}`), 'Excel quitado');
  }

  protected bajarMayor(): Promise<void> {
    return this.lanzar('mayor');
  }

  protected async lanzar(bot: 'mayor' | 'asiento' | 'arca'): Promise<void> {
    this.error.set([]);
    try {
      await this.api.post(`debito-credito/${this.periodo()}/bot/${bot}`);
      this.proceso.seguir();
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected async copiar(texto: string): Promise<void> {
    await navigator.clipboard.writeText(texto);
    this.toast.ok('Copiado', texto);
  }

  private conArchivo(evento: Event, hacer: (f: File) => Promise<unknown>): void {
    const entrada = evento.target as HTMLInputElement;
    const f = entrada.files?.[0];
    if (f) void hacer(f);
    entrada.value = '';
  }

  private hacer(ruta: string, cuerpo: unknown, params: Record<string, string> = {}, listo = ''): Promise<boolean> {
    return this.intentar(() => this.api.put<Resumen>(`debito-credito/${this.periodo()}/${ruta}`, cuerpo, params), listo);
  }

  private async intentar(pedido: () => Promise<Resumen>, listo = ''): Promise<boolean> {
    this.error.set([]);
    this.ocupado.set(true);
    try {
      const d = await pedido();
      if (d.periodo === this.periodo()) this.datos.set(d);
      if (listo) this.toast.ok(listo, d.periodo_nombre);
      void this.listar();
      return true;
    } catch (e) {
      this.error.set(explicar(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }
}

function mesPasado(): string {
  const d = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
