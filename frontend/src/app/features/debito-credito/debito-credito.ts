import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, explicar } from '../../core/services/api';
import { ConfiguracionService } from '../../core/services/arciba.service';
import { ProcesoService } from '../../core/services/proceso.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { Plegable } from '../../shared/components/plegable';
import { nombresMeses } from '../../shared/models/modelos';

type Cual = 'mayor' | 'papel';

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
 * ARCA. El bot solo baja el Libro Mayor: en Xubio y en ARCA guarda y confirma una persona.
 */
@Component({
  imports: [Alerta, ConfirmModal, DatePipe, DecimalPipe, Encabezado, FormsModule, Icono, Plegable, RouterLink],
  styles: `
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
    .dc-registro { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: 0.82rem; }
    .dc-registro .aviso { color: var(--color-aviso-texto); font-weight: 700; }
    .dc-registro .error { color: var(--color-error-texto); font-weight: 700; }
    .dc-registro .ok { color: var(--color-ok-texto); }
    tfoot td { font-weight: 800; }
  `,
  template: `
    <app-encabezado titulo="Débito y Crédito" [bajada]="empresa() + ' · del Libro Mayor de Xubio a las compensaciones de ARCA, por banco.'">
      <label class="mf-campo m-0"><span class="sr-only">Mes</span>
        <select class="mf-select" [ngModel]="mes()" (ngModelChange)="mes.set(+$event); traer()">
          @for (m of meses; track $index) { <option [value]="$index + 1">{{ m }}</option> }
        </select></label>
      <label class="mf-campo m-0"><span class="sr-only">Año</span>
        <input class="mf-input w-24" type="number" min="2020" max="2100" [ngModel]="anio()" (change)="cambiarAnio($event)" /></label>
    </app-encabezado>

    @if (error().length) { <app-alerta class="mb-3" nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (datos(); as d) {
      <div class="flex flex-col gap-4">
        <section class="mf-panel" aria-labelledby="dc-1">
          <h2 id="dc-1" class="dc-paso"><span class="dc-num">1</span> Archivos de {{ d.periodo_nombre }}</h2>
          <div class="dc-dos">
            <div class="dc-caja">
              <h3>Libro Mayor de Xubio</h3>
              @if (d.archivos.mayor; as a) {
                <p class="text-sm"><app-icono nombre="archivo" [tamano]="16" /> <b>{{ a.nombre }}</b><br /><span class="mf-tenue">{{ a.origen || 'Cargado a mano' }} · {{ a.cargado | date: 'dd/MM/yyyy HH:mm' }}</span></p>
              } @else {
                <p class="mf-sub">Impuesto al débito e Impuesto al crédito, del {{ d.fecha_desde }} al {{ d.fecha_hasta }}.</p>
              }
              <div class="dc-botones">
                <button type="button" class="mf-btn mf-btn-chico" [disabled]="ocupado() || proceso.corriendo() || hayHechas() || !credencial()" (click)="bajarMayor()"><app-icono nombre="navegador" [tamano]="15" /> Traer de Xubio</button>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="ocupado() || hayHechas()" (click)="entradaMayor.click()"><app-icono nombre="subir" [tamano]="15" /> {{ d.archivos.mayor ? 'Reemplazar' : 'Cargar Excel' }}</button>
              </div>
              @if (credencial() === false) { <p class="mf-ayuda">Para usar el bot, cargá la cuenta de Xubio en <a routerLink="/configuracion/credenciales">Credenciales</a>.</p> }
              <input #entradaMayor type="file" hidden accept=".xlsx" (change)="elegir('mayor', $event)" />
            </div>
            <div class="dc-caja">
              <h3>Papeles de trabajo</h3>
              @if (d.archivos.papel; as a) {
                <p class="text-sm"><app-icono nombre="archivo" [tamano]="16" /> <b>{{ a.nombre }}</b><br /><span class="mf-tenue">Cargado a mano · {{ a.cargado | date: 'dd/MM/yyyy HH:mm' }}</span></p>
              } @else {
                <p class="mf-sub">El Excel histórico, con un renglón de débito y otro de crédito por mes. No se modifica: se completa una copia.</p>
              }
              <div class="dc-botones">
                <button type="button" class="mf-btn mf-btn-chico" [class.mf-btn-suave]="d.archivos.papel" [disabled]="ocupado() || hayHechas()" (click)="entradaPapel.click()"><app-icono nombre="subir" [tamano]="15" /> {{ d.archivos.papel ? 'Reemplazar' : 'Cargar Excel' }}</button>
              </div>
              <input #entradaPapel type="file" hidden accept=".xlsx" (change)="elegir('papel', $event)" />
            </div>
          </div>
          @if (procesoXubio(); as p) {
            <div class="dc-caja mt-3" aria-live="polite">
              <div class="dc-botones"><h3 class="flex-1">Bot de Xubio</h3>
                @switch (p.estado) {
                  @case ('corriendo') { <span class="mf-badge mf-badge-acento">{{ p.paso || 'Corriendo' }}</span> <button type="button" class="mf-btn mf-btn-suave mf-btn-mini" (click)="proceso.cancelar()">Cancelar</button> }
                  @case ('terminado') { <span class="mf-badge mf-badge-ok">Terminado</span> }
                  @case ('error') { <span class="mf-badge mf-badge-error">Frenó</span> }
                  @default { <span class="mf-badge mf-badge-tenue">{{ p.estado }}</span> }
                }
              </div>
              <ul class="dc-registro">@for (l of p.registro.slice(-6); track $index) { <li [class]="l.nivel">{{ l.texto }}</li> }</ul>
            </div>
          }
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
            <div class="dc-botones mt-3">
              @if (d.listo) {
                <a class="mf-btn mf-btn-chico" [href]="enlace('actualizado')" download><app-icono nombre="descargar" [tamano]="15" /> Papeles de trabajo con {{ d.papel?.etiqueta }}</a>
                <a class="mf-btn mf-btn-suave mf-btn-chico" [href]="enlace('papel')" download>Original</a>
                <span class="mf-sub">Se completan las filas {{ d.papel?.filas?.join(' y ') }} de «{{ d.papel?.hoja }}». Lo demás queda igual.</span>
              } @else if (!d.archivos.papel) { <span class="mf-sub">Cargá los papeles de trabajo para completar el Excel.</span> }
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
          <section class="mf-panel" aria-labelledby="dc-3">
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
            <section class="mf-panel" aria-labelledby="dc-4">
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
    }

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
  protected readonly mes = signal(this.pasado.getMonth() + 1);
  protected readonly anio = signal(this.pasado.getFullYear());
  private readonly periodo = computed(() => `${this.anio()}-${String(this.mes()).padStart(2, '0')}`);

  protected readonly datos = signal<Resumen | null>(null);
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
    const p = this.proceso.actual();
    return p?.titulo === `Libro Mayor de Xubio ${this.periodo()}` ? p : null;
  });

  private readonly dejar = this.proceso.escuchar((p) => {
    if (p.titulo.startsWith('Libro Mayor de Xubio')) void this.traer();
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
    if (anio < 2020 || anio > 2100) return;
    this.anio.set(anio);
    void this.traer();
  }

  protected async traer(): Promise<void> {
    const periodo = this.periodo();
    this.datos.set(null);
    this.anticipo = {};
    this.numero = {};
    try {
      const d = await this.api.get<Resumen>(`debito-credito/${periodo}`);
      if (periodo === this.periodo()) this.datos.set(d);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  protected elegir(cual: Cual, evento: Event): void {
    this.conArchivo(evento, (f) => this.hacer(`archivos/${cual}`, f, { nombre: f.name }, 'Archivo cargado'));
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

  private conArchivo(evento: Event, hacer: (f: File) => Promise<void>): void {
    const entrada = evento.target as HTMLInputElement;
    const f = entrada.files?.[0];
    if (f) void hacer(f);
    entrada.value = '';
  }

  private hacer(ruta: string, cuerpo: unknown, params: Record<string, string> = {}, listo = ''): Promise<void> {
    return this.intentar(() => this.api.put<Resumen>(`debito-credito/${this.periodo()}/${ruta}`, cuerpo, params), listo);
  }

  private async intentar(pedido: () => Promise<Resumen>, listo = ''): Promise<void> {
    this.error.set([]);
    this.ocupado.set(true);
    try {
      const d = await pedido();
      if (d.periodo === this.periodo()) this.datos.set(d);
      if (listo) this.toast.ok(listo, d.periodo_nombre);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
