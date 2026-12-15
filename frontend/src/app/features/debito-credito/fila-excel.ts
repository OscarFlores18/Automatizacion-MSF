import { Component, ElementRef, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { Api, explicar } from '../../core/services/api';
import { Icono } from '../../shared/components/icono';
import { CeldaExcel, VistaExcel } from '../../shared/models/modelos';

/** La hoja con lo que hace falta para verla como en Excel: anchos, celdas combinadas y fórmulas. */
type Hoja = VistaExcel & {
  anchos: (number | null)[];
  /** Cada una: fila, columna (desde 1), alto y ancho. */
  uniones: [number, number, number, number][];
  formulas: Record<string, string>;
};
interface Libro { nombre: string; hojas: Hoja[] }
interface Celda { f: number; c: number }
interface Dibujo extends CeldaExcel { c: number; alto: number; ancho: number; num: boolean; sale: boolean }

/** Un Excel del mes: nombre, qué es, tamaño, «Ver» y «Descargar». «Ver» lo abre como una planilla:
 *  se elige una celda o un rango, se ve la fórmula, suma abajo y se copia con Ctrl+C. */
@Component({
  selector: 'app-fila-excel',
  imports: [Icono],
  host: { '(document:mouseup)': 'apretado = false' },
  styles: `
    :host { display: block; }
    .fe { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 8px 12px; border: 1px solid var(--color-borde); border-radius: 12px; background: #fff; }
    .fe-tipo { display: grid; flex: none; place-items: center; width: 38px; height: 38px; border-radius: 8px; background: #1d6f42; color: #fff; font-size: 0.66rem; font-weight: 800; }
    .fe-datos { flex: 1 1 220px; min-width: 0; }
    .fe-datos strong { display: block; font-size: 0.92rem; font-weight: 600; overflow-wrap: anywhere; }
    .fe-datos small { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: 2px; color: var(--color-tenue); font-size: 0.8rem; }
    .fe-botones { display: flex; flex-wrap: wrap; gap: 8px; }
    .fe-quitar { display: grid; flex: none; place-items: center; width: 40px; height: 40px; padding: 0; border: 1px solid var(--color-error-borde); border-radius: 9px; background: #fff; color: var(--color-error); cursor: pointer; }
    .fe-quitar:hover:not(:disabled) { border-color: var(--color-error); background: var(--color-error); color: #fff; }
    .fe-quitar:focus-visible { outline: 2px solid var(--color-error); outline-offset: 2px; }
    .fe-quitar:disabled { border-color: var(--color-borde); color: var(--color-tenue); opacity: 0.5; cursor: not-allowed; }
    .xl { width: min(1240px, calc(100vw - 32px)); max-width: none; max-height: none; overflow: hidden; }
    .xl-caja { display: flex; flex-direction: column; height: min(780px, calc(100vh - 32px)); background: #fff; color: #222; }
    .xl-cab { display: flex; align-items: center; gap: 8px; padding: 7px 8px 7px 14px; background: #217346; color: #fff; }
    .xl-cab h2 { flex: 1; min-width: 0; margin: 0; overflow: hidden; color: #fff; font-size: 0.9rem; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    .xl-cab a, .xl-cab button { display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border: 0; border-radius: 4px; background: transparent; color: #fff; font: inherit; font-size: 0.84rem; text-decoration: none; cursor: pointer; }
    .xl-cab a:hover, .xl-cab button:hover, .xl-cab a:focus-visible, .xl-cab button:focus-visible { outline: none; background: rgba(255, 255, 255, 0.2); }
    .xl-barra { display: flex; border-bottom: 1px solid #d4d4d4; font-size: 0.82rem; }
    .xl-ref { width: 92px; padding: 5px 8px; border-right: 1px solid #d4d4d4; text-align: center; }
    .xl-fx { padding: 5px 10px; border-right: 1px solid #e5e5e5; color: #777; font-style: italic; }
    .xl-valor { flex: 1; min-width: 0; padding: 5px 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: text; }
    .xl-hoja { flex: 1; min-height: 0; overflow: auto; outline: none; background: #fff; }
    .xl-vacio { flex: 1; margin: 0; padding: 40px; color: #666; text-align: center; }
    table { border-collapse: separate; border-spacing: 0; table-layout: fixed; width: 0; font-family: Calibri, 'Segoe UI', Arial, sans-serif; font-size: 14px; font-variant-numeric: tabular-nums; user-select: none; }
    td { height: 22px; padding: 1px 5px; overflow: hidden; border: 0 solid #e1e1e1; border-width: 0 1px 1px 0; white-space: nowrap; cursor: cell; }
    td.num { text-align: right; }
    td.b { font-weight: 700; }
    td.sale { overflow: visible; }
    td.rango { box-shadow: inset 0 0 0 999px rgba(33, 115, 70, 0.12); }
    td.sel { outline: 2px solid #217346; outline-offset: -2px; box-shadow: none; }
    th { position: sticky; z-index: 2; padding: 2px 4px; border: 0 solid #d4d4d4; border-width: 0 1px 1px 0; background: #f3f3f3; color: #444; font-size: 12px; font-weight: 400; text-align: center; }
    thead th { top: 0; box-shadow: 0 -2px 0 #f3f3f3; }
    th.n { left: 0; }
    thead th.n { z-index: 3; }
    th.marca { background: #d3f0e0; color: #185c37; }
    .xl-pie { display: flex; flex-wrap: wrap; align-items: stretch; min-height: 32px; border-top: 1px solid #c8c8c8; background: #f3f3f3; font-size: 0.8rem; }
    .xl-pie button { padding: 6px 16px; border: 0; border-right: 1px solid #d4d4d4; background: transparent; color: #444; font: inherit; cursor: pointer; }
    .xl-pie button[aria-selected='true'] { background: #fff; box-shadow: inset 0 -3px 0 #217346; color: #217346; font-weight: 700; }
    .xl-pie span { padding: 7px 14px; color: #555; }
    .xl-pie i { display: inline-block; width: 12px; height: 12px; margin-right: 6px; border: 1px solid rgba(0, 0, 0, 0.2); vertical-align: -1px; }
    .xl-suma { margin-left: auto; font-variant-numeric: tabular-nums; }
  `,
  template: `
    <div class="fe">
      <span class="fe-tipo" aria-hidden="true">{{ tipo() }}</span>
      <div class="fe-datos"><strong>{{ nombre() }}</strong>
        <small><span class="mf-badge mf-badge-ok">{{ etiqueta() }}</span> <ng-content select="[detalle]" /> @if (tamano()) { <span>{{ kb() }}</span> }</small></div>
      <div class="fe-botones">
        <ng-content select="[accion]" />
        <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="abrir()" [attr.aria-label]="'Ver ' + etiqueta()">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg> Ver</button>
        <a class="mf-btn mf-btn-chico" [href]="descarga()" download [attr.aria-label]="'Descargar ' + etiqueta()"><app-icono nombre="descargar" [tamano]="16" /> Descargar</a>
        @if (conQuitar()) { <button type="button" class="fe-quitar" [disabled]="!!noSeQuita()" [title]="noSeQuita() || 'Quitar este Excel'" [attr.aria-label]="'Quitar ' + etiqueta()" (click)="quitar.emit()"><app-icono nombre="cerrar" [tamano]="18" [trazo]="2.5" /></button> }
      </div>
    </div>

    <dialog #dialogo class="mf-dialogo xl" [attr.aria-label]="'Vista previa de ' + nombre()" (click)="$event.target === dialogo && dialogo.close()">
      <div class="xl-caja">
        <div class="xl-cab">
          <app-icono nombre="planilla" [tamano]="18" />
          <h2>{{ nombre() }}</h2>
          <a [href]="descarga()" download><app-icono nombre="descargar" [tamano]="15" /> Descargar</a>
          <button type="button" (click)="dialogo.close()">Cerrar ✕</button>
        </div>
        @if (actual(); as h) {
          <div class="xl-barra"><span class="xl-ref">{{ referencia() }}</span><span class="xl-fx" aria-hidden="true">fx</span><span class="xl-valor">{{ valor() }}</span></div>
          <div #hoja class="xl-hoja" tabindex="0" role="region" [attr.aria-label]="'Hoja ' + h.hoja + '. Con las flechas se mueve la celda elegida.'" (keydown)="tecla($event)" (copy)="copiar($event)">
            <table>
              <colgroup><col style="width: 40px" />@for (a of anchos(); track $index) { <col [style.width.px]="a" /> }</colgroup>
              <thead><tr><th class="n"></th>@for (x of h.letras; track x) { <th [class.marca]="$index >= rango().c1 && $index <= rango().c2">{{ x }}</th> }</tr></thead>
              <tbody (mousedown)="apretar($event)" (mouseover)="arrastrar($event)">
                @for (f of dibujo(); track $index; let i = $index) {
                  <tr><th class="n" [class.marca]="i >= rango().f1 && i <= rango().f2">{{ i + 1 }}</th>@for (c of f; track c.c) {
                    <td [attr.data-f]="i" [attr.data-c]="c.c" [attr.colspan]="c.ancho > 1 ? c.ancho : null" [attr.rowspan]="c.alto > 1 ? c.alto : null"
                      [class.num]="c.num" [class.b]="c.b" [class.sale]="c.sale" [class.sel]="desde().f === i && desde().c === c.c" [class.rango]="enRango(i, c.c)"
                      [style.background-color]="c.f ? '#' + c.f : null" [style.color]="c.l ? '#' + c.l : null">{{ c.v }}</td> }</tr>
                }
              </tbody>
            </table>
          </div>
          <div class="xl-pie">
            <div role="tablist" class="flex">@for (x of libro()!.hojas; track $index) { <button type="button" role="tab" [attr.aria-selected]="$index === pestana()" (click)="pestana.set($index)">{{ x.hoja }}</button> }</div>
            @if (cual() === 'mayor' && h.colores.verde) { <span><i style="background:#E2EFDA"></i>Va a los papeles de trabajo</span> }
            @if (cual() === 'mayor' && h.colores.naranja) { <span><i style="background:#F8CBAD"></i>Asiento de reclasificación</span> }
            @if (cual() === 'actualizado') { <span><i style="background:#E2EFDA"></i>Lo que se completó este mes</span> }
            <span class="xl-suma" aria-live="polite">{{ cuenta() }}</span>
          </div>
        } @else { <p class="xl-vacio">{{ error() || 'Abriendo el Excel…' }}</p> }
      </div>
    </dialog>
  `,
})
export class FilaExcel {
  private readonly api = inject(Api);
  readonly periodo = input.required<string>();
  readonly cual = input.required<'mayor' | 'papel' | 'actualizado'>();
  readonly nombre = input.required<string>();
  readonly etiqueta = input.required<string>();
  readonly tamano = input(0);
  /** Con la X para sacarlo del mes. */
  readonly conQuitar = input(false);
  /** Por qué ahora no se puede quitar (vacío: se puede). */
  readonly noSeQuita = input('');
  readonly quitar = output<void>();
  /** Las filas del mes: la planilla se abre parada en la primera. */
  readonly filas = input<number[]>([]);

  protected readonly libro = signal<Libro | null>(null);
  protected readonly error = signal('');
  protected readonly pestana = signal(0);
  /** El rango elegido va de una punta a la otra; con una sola celda son la misma. */
  protected readonly desde = signal<Celda>({ f: 0, c: 0 });
  private readonly hasta = signal<Celda>({ f: 0, c: 0 });
  protected apretado = false;
  private readonly dialogo = viewChild.required<ElementRef<HTMLDialogElement>>('dialogo');
  private readonly hoja = viewChild<ElementRef<HTMLElement>>('hoja');

  protected readonly tipo = computed(() => (/\.xls$/i.test(this.nombre()) ? 'XLS' : 'XLSX'));
  protected readonly kb = computed(() => `${Math.max(1, Math.round(this.tamano() / 1024))} KB`);
  protected readonly descarga = computed(() => `/api/debito-credito/${this.periodo()}/archivos/${this.cual()}`);
  protected readonly actual = computed(() => this.libro()?.hojas[this.pestana()] ?? null);

  protected readonly dibujo = computed<Dibujo[][]>(() => {
    const h = this.actual();
    if (!h) return [];
    const unidas = new Map<string, [number, number] | null>();
    for (const [f, c, alto, ancho] of h.uniones ?? []) {
      for (let i = 0; i < alto; i++) for (let j = 0; j < ancho; j++) unidas.set(`${f - 1 + i},${c - 1 + j}`, i || j ? null : [alto, ancho]);
    }
    return h.filas.map((fila, f) =>
      fila.celdas.flatMap((celda, c) => {
        const u = unidas.get(`${f},${c}`);
        if (u === null) return [];
        const num = esNumero(celda.v);
        // Como en Excel: un texto largo sigue sobre la celda de al lado si está vacía.
        return [{ ...celda, c, alto: u?.[0] ?? 1, ancho: u?.[1] ?? 1, num, sale: !num && !!celda.v && !u && !fila.celdas[c + 1]?.v }];
      }),
    );
  });

  /** El ancho que tiene en el Excel; si no tiene, el de su contenido. Un importe nunca se corta. */
  protected readonly anchos = computed(() => {
    const h = this.actual();
    if (!h) return [];
    const largo = (c: number, solo: boolean) =>
      Math.max(0, ...h.filas.map((f) => f.celdas[c]?.v ?? '').filter((v) => !solo || esNumero(v)).map((v) => v.length)) * 7.6 + 16;
    return h.letras.map((_, c) => {
      const a = h.anchos?.[c];
      return Math.round(a ? Math.max(a, largo(c, true)) : Math.max(64, Math.min(330, largo(c, false))));
    });
  });

  protected readonly rango = computed(() => {
    const a = this.desde();
    const b = this.hasta();
    return { f1: Math.min(a.f, b.f), f2: Math.max(a.f, b.f), c1: Math.min(a.c, b.c), c2: Math.max(a.c, b.c) };
  });
  private readonly elegidas = computed(() => {
    const r = this.rango();
    return (this.actual()?.filas.slice(r.f1, r.f2 + 1) ?? []).map((f) => f.celdas.slice(r.c1, r.c2 + 1).map((c) => c.v));
  });
  protected readonly referencia = computed(() => `${this.actual()?.letras[this.desde().c] ?? ''}${this.desde().f + 1}`);
  protected readonly valor = computed(
    () => this.actual()?.formulas?.[this.referencia()] ?? this.actual()?.filas[this.desde().f]?.celdas[this.desde().c]?.v ?? '',
  );
  protected readonly cuenta = computed(() => {
    const n = this.elegidas().flat().filter(esNumero).map((v) => +v.replace(/\./g, '').replace(',', '.'));
    if (n.length < 2) return '';
    return `Recuento: ${n.length} · Suma: ${n.reduce((a, b) => a + b, 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  });

  constructor() {
    effect(() => {
      const hoja = this.hoja()?.nativeElement;
      if (!hoja) return;
      setTimeout(() => {
        hoja.focus();
        this.mostrar('center');
      });
    });
  }

  protected async abrir(): Promise<void> {
    this.libro.set(null);
    this.error.set('');
    this.pestana.set(0);
    this.dialogo().nativeElement.showModal();
    try {
      const libro = await this.api.get<Libro>(`debito-credito/${this.periodo()}/vista/${this.cual()}`);
      const f = Math.max(0, (this.filas()[0] ?? 1) - 1);
      this.elegir({ f, c: f ? 1 : 0 });
      this.libro.set(libro);
    } catch (e) {
      this.error.set(explicar(e).join(' '));
    }
  }

  protected enRango(f: number, c: number): boolean {
    const r = this.rango();
    return (r.f1 !== r.f2 || r.c1 !== r.c2) && f >= r.f1 && f <= r.f2 && c >= r.c1 && c <= r.c2;
  }

  protected apretar(e: MouseEvent): void {
    const celda = this.celdaDe(e);
    if (!celda || e.button) return;
    this.apretado = true;
    if (e.shiftKey) this.hasta.set(celda);
    else this.elegir(celda);
  }

  protected arrastrar(e: MouseEvent): void {
    const celda = this.apretado ? this.celdaDe(e) : null;
    if (celda) this.hasta.set(celda);
  }

  protected tecla(e: KeyboardEvent): void {
    const pasos: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Enter: [1, 0] };
    const paso = pasos[e.key];
    const h = this.actual();
    if (!paso || !h) return;
    e.preventDefault();
    const base = e.shiftKey ? this.hasta() : this.desde();
    const entre = (n: number, tope: number) => Math.min(tope - 1, Math.max(0, n));
    const celda = { f: entre(base.f + paso[0], h.filas.length), c: entre(base.c + paso[1], h.letras.length) };
    if (e.shiftKey) this.hasta.set(celda);
    else this.elegir(celda);
    this.mostrar('nearest');
  }

  /** Ctrl+C: el rango elegido, listo para pegar en otro Excel. */
  protected copiar(e: ClipboardEvent): void {
    e.clipboardData?.setData('text/plain', this.elegidas().map((f) => f.join('\t')).join('\n'));
    e.preventDefault();
  }

  private elegir(celda: Celda): void {
    this.desde.set(celda);
    this.hasta.set(celda);
  }

  private celdaDe(e: MouseEvent): Celda | null {
    const td = (e.target as HTMLElement).closest('td');
    return td ? { f: +td.dataset['f']!, c: +td.dataset['c']! } : null;
  }

  private mostrar(donde: ScrollLogicalPosition): void {
    const { f, c } = this.hasta();
    this.hoja()?.nativeElement.querySelector(`td[data-f="${f}"][data-c="${c}"]`)?.scrollIntoView({ block: donde, inline: 'nearest' });
  }
}

function esNumero(v: string): boolean {
  return /^-?[\d.]+(,\d+)?$/.test(v);
}
