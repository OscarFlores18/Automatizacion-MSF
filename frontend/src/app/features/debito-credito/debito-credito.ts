import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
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
import { Plegable } from '../../shared/components/plegable';
import { nombresMeses } from '../../shared/models/modelos';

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
let ultimoMes: { mes: number; anio: number } | null = null;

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
  archivos: Partial<Record<Cual, { nombre: string; cargado: string; origen: string }>>;
  movimientos: { fila: number; fecha: string; cuenta: 'debito' | 'credito'; detalle: string; debe: number; haber: number; banco: string | null; a_mano: boolean }[];
  columnas: string[];
  bancos: { banco: string; debito: number; credito: number; total: number }[];
  cuentas: { cuenta: string; nombre: string; debe: number; haber: number; saldo: number }[];
  avisos: string[];
  problemas: string[];
  papel: { hoja: string; etiqueta: string; filas: number[] } | null;
  asiento: {
    cuenta_filtro: string;
    filtro_desde: string;
    filtro_hasta: string;
    fecha_anterior: string;
    fecha: string;
    concepto: string;
    lineas: { cuenta: string; debe: number; haber: number }[];
    revision: { respuesta: 'si' | 'no'; cuando: string } | null;
  } | null;
  compensaciones: Compensacion[];
  listo: boolean;
}

/**
 * Débito y Crédito (ESBA Florida): del Libro Mayor de Xubio y los papeles de trabajo salen los
 * importes por banco, el Excel completo, el asiento de reclasificación y las compensaciones de
 * ARCA. Al cargar los papeles, el bot trae solo el Libro Mayor: en Xubio y en ARCA guarda y
 * confirma una persona.
 */
@Component({
  imports: [Alerta, AvanceBot, ConfirmModal, DatePipe, DecimalPipe, Encabezado, Esqueleto, FormsModule, Icono, Plegable, RouterLink],
  styles: `
    .dc-grilla { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 18px; align-items: start; }
    @media (max-width: 1100px) { .dc-grilla { grid-template-columns: minmax(0, 1fr); } }
    .dc-zona { display: flex; min-height: 140px; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 16px; border: 2px dashed #c6d2e1; border-radius: 10px; background: #fafbfd; text-align: center; cursor: pointer; }
    .dc-zona:hover, .dc-zona.encima { border-color: var(--color-acento); background: var(--color-info-suave); }
    .dc-zona:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
    .dc-zona p { margin: 0; color: var(--color-tenue); font-size: 0.8rem; }
    .dc-zona .ic { color: var(--color-acento); }
    .dc-cargado { display: flex; min-height: 64px; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; }
    .dc-cifras { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
    .dc-cifra { padding: 10px 12px; border: 1px solid var(--color-borde); border-radius: 8px; background: var(--color-panel-alt); }
    .dc-cifra span { display: block; color: var(--color-tenue); font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; }
    .dc-cifra b { font-size: 1.05rem; }
    .dc-estado { display: flex; flex-direction: column; gap: 10px; margin: 0; padding: 0; list-style: none; }
    .dc-estado li { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 0 10px; color: var(--color-tenue); font-size: 0.88rem; }
    .dc-estado i { display: grid; place-items: center; width: 22px; height: 22px; border: 2px solid var(--color-borde); border-radius: 50%; font-size: 0.75rem; font-style: normal; font-weight: 800; }
    .dc-estado b { align-self: center; font-weight: 600; }
    .dc-estado small { grid-column: 2; font-size: 0.78rem; }
    .dc-estado .hecho { color: var(--color-texto); }
    .dc-estado .hecho i { border-color: var(--color-ok); background: var(--color-ok); color: #fff; }
    .dc-estado .mal i { border-color: var(--color-aviso); background: var(--color-aviso-suave); color: var(--color-aviso-texto); }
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
    tfoot td { font-weight: 800; }
  `,
  template: `
    <app-encabezado titulo="Débito y Crédito" [bajada]="empresa() + ' · Cargá los papeles de trabajo: el Libro Mayor se trae solo de Xubio y salen los importes por banco, el asiento y las compensaciones de ARCA.'" />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (datos(); as d) {
    <div class="dc-grilla">
      <div class="flex min-w-0 flex-col gap-4">
        <section class="mf-panel" aria-labelledby="dc-1" data-tour="dc-papeles">
          <h2 id="dc-1" class="dc-paso"><span class="dc-num">1</span> Papeles de trabajo</h2>
          @if (d.archivos.papel; as a) {
            <div class="dc-cargado">
              <app-icono nombre="planilla" [tamano]="22" />
              <span class="min-w-0 flex-1"><strong class="block truncate" [title]="a.nombre">{{ a.nombre }}</strong><small class="mf-sub block">Cargado el {{ a.cargado | date: 'dd/MM/yyyy HH:mm' }}</small></span>
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="bloqueado()" (click)="entradaPapel.click()"><app-icono nombre="refrescar" [tamano]="15" /> Reemplazar</button>
            </div>
          } @else {
            <div class="dc-zona" [class.encima]="encima()" role="button" tabindex="0" aria-label="Cargar los papeles de trabajo"
              (click)="entradaPapel.click()" (keydown.enter)="entradaPapel.click()" (keydown.space)="$event.preventDefault(); entradaPapel.click()"
              (dragover)="$event.preventDefault(); encima.set(true)" (dragleave)="encima.set(false)" (drop)="soltar($event)">
              <app-icono class="ic" nombre="planilla" [tamano]="28" [trazo]="1.75" />
              <strong>Excel de papeles de trabajo <span class="text-[var(--color-error)]" title="Obligatorio">*</span></strong>
              <p>Al cargarlo, el bot entra a Xubio y trae el Libro Mayor de {{ d.periodo_nombre }}. Tu Excel no se modifica.</p>
              <p><span class="font-semibold text-[var(--color-acento-texto)]">Arrastralo acá</span> o hacé clic para elegirlo</p>
            </div>
          }
          <input #entradaPapel type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" (change)="elegirPapel($event)" />

          @if (d.movimientos.length) {
            <div class="dc-cifras mt-4">
              @for (x of d.cuentas; track x.cuenta) { <div class="dc-cifra"><span>{{ x.nombre }}</span><b>{{ x.saldo | number: '1.2-2' }}</b></div> }
              <div class="dc-cifra"><span>Total</span><b>{{ totalAsiento() | number: '1.2-2' }}</b></div>
            </div>
          }
          @if (procesoXubio(); as p) { <app-avance-bot class="mt-4" [proceso]="p" nombre="Bot de Xubio · Libro Mayor" /> }
        </section>

        @if (d.problemas.length) { <app-alerta nivel="error" titulo="Para seguir hay que resolver esto" [mensajes]="d.problemas" /> }
        @if (d.avisos.length) { <app-alerta nivel="aviso" titulo="Para revisar" [mensajes]="d.avisos" /> }

        @if (d.movimientos.length) {
          <section class="mf-panel" aria-labelledby="dc-2">
            <h2 id="dc-2" class="dc-paso"><span class="dc-num">2</span> Importes por banco</h2>
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead><tr><th>Banco</th><th class="num">Impuesto al débito</th><th class="num">Impuesto al crédito</th><th class="num">Total</th></tr></thead>
                <tbody>
                  @for (b of d.bancos; track b.banco) {
                    <tr><td class="font-semibold">{{ b.banco }}</td><td class="num">{{ b.debito | number: '1.2-2' }}</td><td class="num">{{ b.credito | number: '1.2-2' }}</td><td class="num">{{ b.total | number: '1.2-2' }}</td></tr>
                  }
                </tbody>
                <tfoot><tr><td>Saldo de la cuenta en Xubio</td>@for (c of d.cuentas; track c.cuenta) { <td class="num">{{ c.saldo | number: '1.2-2' }}</td> }<td class="num">{{ totalAsiento() | number: '1.2-2' }}</td></tr></tfoot>
              </table>
            </div>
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
                        @if (!m.banco) { <option [ngValue]="null">Elegí el banco</option> }
                        @for (b of d.columnas; track b) { <option [ngValue]="b">{{ b }}</option> }
                      </select></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </app-plegable>
        }

        @if (d.listo && d.asiento; as a) {
          <section class="mf-panel" aria-labelledby="dc-3" data-tour="dc-asiento">
            <h2 id="dc-3" class="dc-paso"><span class="dc-num">3</span> Asiento de reclasificación en Xubio</h2>
            <p class="mf-sub mt-0">Esto lo cargás y guardás vos en Xubio. Acá está qué poner en cada lugar.</p>
            <ol class="dc-lista">
              <li>Libro Mayor → filtro <b>{{ a.cuenta_filtro }}</b>, del <b>{{ a.filtro_desde }}</b> al <b>{{ a.filtro_hasta }}</b>.</li>
              <li>Abrí el asiento manual de reclasificación del <b>{{ a.fecha_anterior }}</b> y tocá <b>Duplicar</b>.</li>
              <li>Fecha: <b>{{ a.fecha }}</b></li>
              <li>Concepto, y la descripción de los 3 renglones: <b>{{ a.concepto }}</b>
                <button type="button" class="dc-copiar" (click)="copiar(a.concepto)" aria-label="Copiar el concepto" title="Copiar"><app-icono nombre="copiar" [tamano]="14" /></button></li>
              <li>Importes:</li>
            </ol>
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
              @if (a.revision; as r) {
                <p class="text-sm">@if (r.respuesta === 'si') { <span class="mf-badge mf-badge-ok">Sí, quedaron en cero</span> } @else { <span class="mf-badge mf-badge-error">Todavía tienen saldo</span> } <span class="mf-tenue">{{ r.cuando | date: 'dd/MM/yyyy HH:mm' }}</span></p>
                @if (r.respuesta === 'no') { <p class="mf-sub">Revisá el asiento en Xubio. Cuando queden en cero, marcá «Sí» para pasar a ARCA.</p> }
              }
              @if (!hayHechas()) {
                <div class="dc-botones">
                  <button type="button" class="mf-btn mf-btn-chico" [disabled]="ocupado()" (click)="revisar('si')">Sí, las dos en cero</button>
                  <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="ocupado()" (click)="revisar('no')">No, queda saldo</button>
                </div>
              }
            </div>
          </section>

          @if (a.revision?.respuesta === 'si') {
            <section class="mf-panel" aria-labelledby="dc-4" data-tour="dc-arca">
              <h2 id="dc-4" class="dc-paso"><span class="dc-num">4</span> Compensaciones en ARCA, una por banco</h2>
              <p class="mf-sub mt-0">Entrá a ARCA con la clave de {{ empresa() }} → Sistema de Cuentas Tributarias → Transacciones → Utilización de Créditos Especiales.</p>
              <dl class="dc-datos">
                <dt>Origen</dt><dd>Impuesto sobre los débitos y créditos · período fiscal {{ periodoArca() }} · anticipo/cuota 0</dd>
                <dt>Destino</dt><dd>10 - Ganancias Sociedades · año {{ anio() }} · establecimiento 0</dd>
                <dt>Anticipo</dt><dd>Elegilo vos en la lista de ARCA y anotá cuál fue.</dd>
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

          @if (todoHecho()) {
            <app-alerta nivel="ok" titulo="Las compensaciones del mes están registradas"
              [mensajes]="['Falta un último paso: mandá el Gmail con los comprobantes y el saldo pendiente de Ganancias.']" />
          }
        }
      </div>

      <aside class="flex min-w-0 flex-col gap-4">
        <section class="mf-panel flex flex-col gap-3" aria-labelledby="dc-mes" data-tour="dc-mes">
          <h2 id="dc-mes" class="m-0 text-base font-extrabold">Mes a liquidar</h2>
          <div class="grid grid-cols-[1fr_5.5rem] gap-3">
            <label class="mf-campo"><span>Mes</span>
              <select class="mf-select" [ngModel]="mes()" (ngModelChange)="abrir(+$event, anio())">
                @for (m of meses; track m) { <option [ngValue]="$index + 1">{{ m }}</option> }
              </select></label>
            <label class="mf-campo"><span>Año</span><input class="mf-input" type="number" min="2020" max="2100" [ngModel]="anio()" (change)="cambiarAnio($event)" /></label>
          </div>
          <ol class="dc-estado" aria-label="Cómo va el mes">
            @for (e of estado(); track e.nombre) {
              <li [class.hecho]="e.como === 'hecho'" [class.mal]="e.como === 'mal'">
                <i aria-hidden="true">{{ e.como === 'hecho' ? '✓' : e.como === 'mal' ? '!' : '' }}</i>
                <b>{{ e.nombre }} <span class="sr-only">({{ e.como === 'hecho' ? 'hecho' : e.como === 'mal' ? 'para revisar' : 'pendiente' }})</span></b>
                @if (e.detalle) { <small>{{ e.detalle }}</small> }
              </li>
            }
          </ol>
        </section>

        <section class="mf-panel flex flex-col gap-3" aria-labelledby="dc-mayor" data-tour="dc-mayor">
          <h2 id="dc-mayor" class="m-0 text-base font-extrabold">Libro Mayor de Xubio</h2>
          @if (d.archivos.mayor; as a) {
            <p class="m-0 text-sm"><b>{{ d.movimientos.length }} movimientos</b> del {{ d.fecha_desde }} al {{ d.fecha_hasta }}.<br /><span class="mf-tenue">Traído el {{ a.cargado | date: 'dd/MM/yyyy HH:mm' }}</span></p>
          } @else { <p class="mf-sub m-0">Se trae solo cuando cargás los papeles de trabajo. El bot lee y no cambia nada en Xubio.</p> }
          @if (credencial() === false) {
            <p class="mf-ayuda m-0">Falta la cuenta de Xubio: cargala en <a routerLink="/configuracion/credenciales">Credenciales</a>.</p>
          } @else if (d.archivos.papel) {
            <button type="button" class="mf-btn w-full" [class.mf-btn-suave]="d.archivos.mayor" [disabled]="bloqueado()" (click)="bajarMayor()">
              <app-icono nombre="refrescar" [tamano]="16" /> {{ trayendo() ? 'Trayendo…' : d.archivos.mayor ? 'Traer de nuevo' : 'Traer ahora' }}</button>
            @if (proceso.corriendo() && !trayendo()) { <p class="mf-sub m-0">Hay otro bot trabajando: cuando termine, tocá el botón.</p> }
          }
        </section>

        @if (d.listo) {
          <section class="mf-panel flex flex-col gap-3" aria-labelledby="dc-listo" data-tour="dc-listo">
            <h2 id="dc-listo" class="m-0 text-base font-extrabold">Listo · {{ d.periodo_nombre }}</h2>
            <a class="mf-btn w-full" [href]="enlace('actualizado')" download><app-icono nombre="descargar" [tamano]="16" /> Papeles completos</a>
            <p class="mf-sub m-0">Se completan las filas {{ d.papel?.filas?.join(' y ') }} ({{ d.papel?.etiqueta }}) de «{{ d.papel?.hoja }}». Lo demás queda igual.</p>
            <a class="text-sm" [href]="enlace('papel')" download>Bajar el original</a>
          </section>
        }
      </aside>
    </div>
    } @else if (!error().length) { <section class="mf-panel"><app-esqueleto [cantidad]="6" /></section> }

    <section class="mf-panel mt-4" aria-labelledby="dc-hist" data-tour="dc-historial">
      <div class="mf-panel-titulo"><h2 id="dc-hist">Historial</h2><span class="mf-sub">Los meses cargados, para seguirlos o volver a bajar el Excel.</span></div>
      @if (!historial().length) {
        <p class="mf-vacio m-0">Todavía no cargaste ningún mes.</p>
      } @else {
        <div class="mf-scroll">
          <table class="mf-tabla">
            <thead><tr><th>Mes</th><th>Cargado</th><th class="num">Total</th><th>Asiento</th><th>Compensaciones</th><th><span class="sr-only">Acciones</span></th></tr></thead>
            <tbody>
              @for (h of historial(); track h.periodo) {
                <tr [class.mf-fila-activa]="h.periodo === datos()?.periodo">
                  <td class="font-semibold whitespace-nowrap">{{ h.periodo_nombre }}</td>
                  <td class="whitespace-nowrap">{{ h.cargado | date: 'dd/MM/yyyy HH:mm' }}</td>
                  <td class="num">@if (h.con_mayor) { {{ h.total | number: '1.2-2' }} } @else { — }</td>
                  <td>@if (h.asiento) { <span class="mf-badge mf-badge-ok">Hecho</span> } @else { <span class="mf-badge mf-badge-tenue">Pendiente</span> }</td>
                  <td>@if (h.problemas) { <span class="mf-badge mf-badge-aviso">Para revisar</span> }
                    @else if (!h.con_mayor) { <span class="mf-badge mf-badge-tenue">Falta el Libro Mayor</span> }
                    @else { <span [class]="'mf-badge ' + (h.bancos && h.hechas === h.bancos ? 'mf-badge-ok' : 'mf-badge-tenue')">{{ h.hechas }} de {{ h.bancos }}</span> }</td>
                  <td class="num whitespace-nowrap"><button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="retomar(h.periodo)">Abrir</button></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>

    <app-confirm-modal [(abierto)]="confirmarSacar" [titulo]="'¿Sacar el registro de ' + aSacar() + '?'" textoConfirmar="Sacar registro" [peligro]="true" (confirmado)="sacar()">
      Se borra solo lo anotado acá. <b>En ARCA no cambia nada</b>: si la compensación se hizo, sigue hecha.
    </app-confirm-modal>
  `,
})
export class DebitoCredito implements OnDestroy {
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);
  private readonly config = inject(ConfiguracionService);
  protected readonly proceso = inject(ProcesoService);
  protected readonly meses = nombresMeses;

  // Por defecto, el mes pasado: es el que se liquida.
  private readonly pasado = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1);
  protected readonly mes = signal(ultimoMes?.mes ?? this.pasado.getMonth() + 1);
  protected readonly anio = signal(ultimoMes?.anio ?? this.pasado.getFullYear());
  private readonly periodo = computed(() => `${this.anio()}-${String(this.mes()).padStart(2, '0')}`);

  protected readonly datos = signal<Resumen | null>(null);
  protected readonly historial = signal<MesCargado[]>([]);
  protected readonly encima = signal(false);
  protected readonly error = signal<string[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly empresa = signal('');
  protected readonly credencial = signal<boolean | null>(null);
  protected readonly confirmarSacar = signal(false);
  protected readonly aSacar = signal('');
  protected anticipo: Record<string, string> = {};
  protected numero: Record<string, string> = {};

  protected readonly sinBanco = computed(() => this.datos()?.movimientos.filter((m) => !m.banco && m.debe).length ?? 0);
  protected readonly totalAsiento = computed(() => this.datos()?.asiento?.lineas.at(-1)?.debe ?? 0);
  protected readonly hayHechas = computed(() => !!this.datos()?.compensaciones.some((c) => c.hecha));
  protected readonly todoHecho = computed(() => !!this.datos()?.compensaciones.length && this.datos()!.compensaciones.every((c) => c.hecha));
  /** Como lo pide ARCA: 20261100. */
  protected readonly periodoArca = computed(() => this.periodo().replace('-', '') + '00');
  protected readonly procesoXubio = computed(() => {
    const p = this.proceso.de('debito-credito');
    return p?.titulo.endsWith(this.periodo()) ? p : null;
  });
  protected readonly trayendo = computed(() => this.procesoXubio()?.estado === 'corriendo');
  /** No se cambian los archivos con compensaciones hechas ni mientras el bot los está trayendo. */
  protected readonly bloqueado = computed(() => this.ocupado() || this.hayHechas() || this.proceso.corriendo());

  /** Cómo va el mes, de punta a punta. */
  protected readonly estado = computed<{ nombre: string; como: 'hecho' | 'mal' | 'falta'; detalle?: string }[]>(() => {
    const d = this.datos();
    if (!d) return [];
    const r = d.asiento?.revision?.respuesta;
    const hechas = d.compensaciones.filter((x) => x.hecha).length;
    return [
      { nombre: 'Papeles de trabajo', como: d.archivos.papel ? 'hecho' : 'falta' },
      { nombre: 'Libro Mayor de Xubio', como: d.archivos.mayor ? 'hecho' : 'falta', detalle: this.trayendo() ? 'Trayéndolo ahora…' : '' },
      { nombre: 'Importes por banco', como: d.listo ? 'hecho' : d.problemas.length ? 'mal' : 'falta', detalle: d.problemas.length ? 'Hay algo para resolver' : '' },
      { nombre: 'Asiento en Xubio', como: r === 'si' ? 'hecho' : r === 'no' ? 'mal' : 'falta', detalle: r === 'no' ? 'Todavía queda saldo' : '' },
      { nombre: 'Compensaciones en ARCA', como: this.todoHecho() ? 'hecho' : 'falta', detalle: d.compensaciones.length ? `${hechas} de ${d.compensaciones.length} bancos` : '' },
    ];
  });

  private readonly dejar = this.proceso.escuchar((p) => {
    if (p.seccion === 'debito-credito') void this.traer();
  });

  constructor() {
    void this.traer();
    Promise.all([this.config.credenciales(), this.config.ajustes()]).then(
      ([c, a]) => {
        this.credencial.set(!!c.find((x) => x.sistema === 'xubio')?.tiene_clave);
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

  protected cambiarAnio(evento: Event): void {
    const anio = +(evento.target as HTMLInputElement).value;
    if (anio >= 2020 && anio <= 2100) this.abrir(this.mes(), anio);
  }

  protected retomar(periodo: string): void {
    const [anio, mes] = periodo.split('-').map(Number);
    this.abrir(mes, anio);
    document.querySelector('app-encabezado')?.scrollIntoView({ behavior: 'smooth' });
  }

  protected abrir(mes: number, anio: number): void {
    ultimoMes = { mes, anio };
    this.mes.set(mes);
    this.anio.set(anio);
    this.datos.set(null);
    this.error.set([]);
    this.anticipo = {};
    this.numero = {};
    void this.traer();
  }

  protected async traer(): Promise<void> {
    const periodo = this.periodo();
    void this.listar();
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
    if (f && !this.bloqueado()) void this.subirPapel(f);
  }

  /** Con los papeles cargados, el Libro Mayor se trae solo. */
  private async subirPapel(f: File): Promise<void> {
    const listo = await this.hacer('archivos/papel', f, { nombre: f.name }, 'Papeles de trabajo cargados');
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

  protected revisar(respuesta: 'si' | 'no'): void {
    void this.hacer('asiento', { respuesta });
  }

  protected registrar(banco: string): void {
    void this.hacer(`compensaciones/${encodeURIComponent(banco)}`, { anticipo: this.anticipo[banco], numero: this.numero[banco] }, {}, 'Compensación registrada');
  }

  protected async sacar(): Promise<void> {
    await this.intentar(() => this.api.delete<Resumen>(`debito-credito/${this.periodo()}/compensaciones/${encodeURIComponent(this.aSacar())}`));
  }

  protected async bajarMayor(): Promise<void> {
    this.error.set([]);
    try {
      await this.api.post(`debito-credito/${this.periodo()}/bot/mayor`);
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
