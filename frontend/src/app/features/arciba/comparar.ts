import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { explicar } from '../../core/services/api';
import { Icono } from '../../shared/components/icono';
import { CampoTxt, CeldaExcel, LibroExcel, TxtFinalVista } from '../../shared/models/modelos';
import { ArcibaService } from './arciba.service';
import { tieneLinea } from './columna-linea';

const LEYENDA: Record<string, { texto: string; fondo: string }> = {
  verde: { texto: 'Verde: corregido', fondo: '#E2EFDA' },
  celeste: { texto: 'Celeste: falta buscar en AGIP', fondo: '#DDEBF7' },
  amarillo: { texto: 'Amarillo', fondo: '#FFF2CC' },
  naranja: { texto: 'Naranja', fondo: '#F8CBAD' },
};

/** Los importes se comparan como número (38.460.870,00 = 0000038460870,00); lo demás, sin espacios de relleno. */
const normal = (v: string): string => {
  const t = v.trim();
  return /^[\d.]+,\d\d$/.test(t) ? String(Number(t.replace(/\./g, '').replace(',', '.'))) : t;
};

/** Archivos finales: el TXT final en Excel (izquierda) y el TXT final (derecha), uno al lado del otro
 *  y en el mismo orden, para compararlos fila por fila. Se mueven juntos, con la misma numeración, y al
 *  elegir un campo (Letra, Total…) se ve ese dato al lado del número de línea en los dos. */
@Component({
  selector: 'app-arciba-comparar',
  imports: [DecimalPipe, Icono],
  styles: [`
    :host { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
    @media (max-width: 1000px) { :host { grid-template-columns: minmax(0, 1fr); } }
    .cp-elegir { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 10px 14px; }
    .cp-elegir label { display: inline-flex; align-items: center; gap: 8px; font-weight: 800; }
    .cp-elegir select { width: auto; min-width: 210px; }
    .cp-ok { color: #1e7a45; font-weight: 700; }
    .cp-mal { color: #a4501b; font-weight: 700; }
    .cp-panel { display: flex; flex-direction: column; min-width: 0; height: calc(100vh - 110px); min-height: 480px; padding: 0; overflow: hidden; }
    .cp-cab { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #dde1e7; height: 78px; overflow: hidden; }
    .cp-cab h3 { margin: 0; font-size: 1rem; font-weight: 800; }
    .cp-cab p { margin: 2px 0 0; }
    .cp-leyenda { display: flex; flex-wrap: wrap; gap: 10px; font-size: 0.78rem; }
    .cp-leyenda span { display: inline-flex; align-items: center; gap: 5px; }
    .cp-leyenda i { width: 12px; height: 12px; border: 1px solid rgba(0, 0, 0, 0.15); border-radius: 3px; }
    .cp-cuerpo { flex: 1; overflow: scroll; background: #fff; }
    .cp-cargando { padding: 20px; color: var(--color-tenue); }
    /* Todas las filas miden lo mismo en los dos lados: así se mueven juntas. */
    table { border-collapse: separate; border-spacing: 0; font-family: Calibri, 'Segoe UI', sans-serif; font-size: 0.78rem; }
    th, td { height: 22px; box-sizing: border-box; border: 0 solid #dde1e7; border-width: 0 1px 1px 0; padding: 0 6px; white-space: nowrap; max-width: 240px; overflow: hidden; text-overflow: ellipsis; line-height: 20px; }
    thead tr:first-child th { position: sticky; top: 0; z-index: 2; background: #f1f3f6; color: #555; font-weight: 600; text-align: center; }
    thead tr.cp-titulos td { position: sticky; top: 22px; z-index: 2; }
    th.n, td.n, th.s, td.s, th.e, td.e { position: sticky; z-index: 1; background: #f1f3f6; color: #555; text-align: right; }
    th.n, td.n, th.s, td.s { width: 52px; min-width: 52px; max-width: 52px; }
    th.n, td.n { left: 0; font-weight: 700; }
    th.s, td.s { left: 52px; color: #8a93a3; box-shadow: inset -3px 0 0 #aab4c3; padding-right: 9px; }
    th.e, td.e { left: 104px; background: #fff6d6; color: #1f2937; font-weight: 700; text-align: left; box-shadow: inset -3px 0 0 #e0b93b; padding-right: 12px; }
    td.e.mal, .cp-e.mal { background: #f8cbad; }
    thead tr:first-child th.n, thead tr:first-child th.s, thead tr:first-child th.e, thead tr.cp-titulos td.n, thead tr.cp-titulos td.s, thead tr.cp-titulos td.e { z-index: 3; }
    thead tr.cp-titulos td.n, thead tr.cp-titulos td.s { background: #f1f3f6; }
    td.sel { background: #fff6d6; }
    td.campo { padding: 0; }
    td.campo button { display: block; width: 100%; height: 100%; padding: 0 6px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    td.campo button:hover, td.campo button:focus-visible { text-decoration: underline; outline: none; }
    tr.marcada td:not(.s):not(.e) { box-shadow: inset 0 2px 0 #2b7bd3, inset 0 -2px 0 #2b7bd3; }
    .cp-txt { margin: 0; font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace; font-size: 0.78rem; background: #fbfbfc; min-width: max-content; }
    .cp-fila { display: flex; height: 22px; line-height: 22px; white-space: pre; }
    .cp-fila.marcada { background: #e3eefb; box-shadow: inset 0 2px 0 #2b7bd3, inset 0 -2px 0 #2b7bd3; }
    .cp-n { position: sticky; left: 0; flex: none; box-sizing: border-box; width: 52px; padding-right: 6px; text-align: right; color: #555; font-weight: 700; background: #f1f3f6; border-right: 1px solid #dde1e7; user-select: none; }
    .cp-s { left: 52px; color: #8a93a3; font-weight: 400; border-right: 3px solid #aab4c3; }
    .cp-e { position: sticky; left: 104px; flex: none; box-sizing: content-box; padding: 0 8px; background: #fff6d6; border-right: 3px solid #e0b93b; font-weight: 700; overflow: hidden; }
    .cp-l mark { background: #ffe38a; color: inherit; font-weight: 700; }
    .cp-l { padding: 0 10px; }
    .cp-regla, .cp-hueco { position: sticky; z-index: 1; color: #1d6f42; background: #eef6f1; }
    .cp-regla { top: 0; }
    .cp-hueco { top: 22px; border-bottom: 1px solid #c8ced8; color: var(--color-tenue); font-family: 'Segoe UI', sans-serif; font-size: 0.75rem; }
    .cp-regla .cp-n, .cp-hueco .cp-n { background: #eef6f1; font-weight: 600; font-size: 0.7rem; }
    .cp-hueco .cp-e { font-size: 0.75rem; }
    .cp-pestanas { display: inline-flex; gap: 4px; }
  `],
  template: `
    <div class="mf-panel cp-elegir">
      <label>¿Qué querés comparar?
        <select class="mf-input" [value]="campo()" (change)="elegir($any($event.target).value)">
          <option value="">Toda la línea</option>
          @for (c of campos(); track c.titulo) { <option [value]="c.titulo" [selected]="c.titulo === campo()">{{ c.titulo }}</option> }
        </select>
      </label>
      @if (elegido(); as c) {
        @if (distintas(); as n) { <span class="cp-mal">«{{ c.titulo }}» es distinto en {{ n | number }} líneas (en naranja)</span> }
        @else { <span class="cp-ok">✓ «{{ c.titulo }}» es igual en las {{ comparadas().length | number }} líneas</span> }
        <button type="button" class="mf-btn-link" (click)="elegir('')">Ver toda la línea</button>
      } @else { <span class="mf-sub">Elegí un campo acá, o tocá su título en el Excel: aparece al lado del número de línea en los dos archivos.</span> }
    </div>

    <!-- Izquierda: el TXT final en Excel. -->
    <section class="mf-panel cp-panel" aria-label="TXT final en Excel">
      <div class="cp-cab">
        <div>
          <h3>TXT final en Excel</h3>
          @if (hoja(); as h) {
            <div class="cp-leyenda">
              <span class="mf-sub">{{ h.total - 1 | number }} líneas</span>
              @for (c of colores(); track c.clave) { <span><i [style.background]="c.fondo"></i>{{ c.texto }} · {{ c.cantidad | number }}</span> }
            </div>
          }
        </div>
        <a class="mf-btn mf-btn-suave" [href]="s.excel('archivos')" download><app-icono nombre="descargar" [tamano]="15" /> Descargar Excel</a>
      </div>
      <div class="cp-cuerpo" #izq (scroll)="mover(izq, der)" [attr.aria-busy]="cargando()">
        @if (hoja(); as h) {
          <table>
            <thead>
              <tr><th class="n"></th><th class="s"></th>@if (elegido()) { <th class="e"></th> }@for (l of h.letras; track l) { @if (!$first || !conLinea()) { <th>{{ l }}</th> } }</tr>
              @if (h.filas[0]; as t) {
                <tr class="cp-titulos"><td class="n" title="Número de línea en el TXT final">Línea</td><td class="s" title="Número de línea en el TXT de SAP">En SAP</td>
                  @if (elegido(); as e) { <td class="e">{{ e.titulo }}</td> }
                  @for (c of t.celdas; track $index) { @if (!$first || !conLinea()) {
                    @if (esCampo(c.v)) { <td class="campo" [style]="estilo(c)"><button type="button" [title]="'Comparar ' + c.v" (click)="elegir(c.v)">{{ c.v }}</button></td> }
                    @else { <td [style]="estilo(c)" [title]="c.v">{{ c.v }}</td> }
                  } }</tr>
              }
            </thead>
            <tbody>
              @for (f of h.filas.slice(1); track f.n; let i = $index) {
                <tr [class.marcada]="marcada() === i" (mouseenter)="marcada.set(i)">
                  <td class="n" [title]="'Fila ' + f.n + ' del Excel'">{{ i + 1 }}</td><td class="s">{{ conLinea() ? f.celdas[0].v : '' }}</td>
                  @if (comparadas()[i]; as x) { <td class="e" [class.mal]="!x.igual" [title]="x.excel">{{ x.excel }}</td> }
                  @for (c of f.celdas; track $index) { @if (!$first || !conLinea()) { <td [class.sel]="$index === columna()" [style]="estilo(c)" [title]="c.v">{{ c.v }}</td> } }
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p class="cp-cargando">{{ error() || 'Cargando el Excel…' }}</p>
        }
      </div>
    </section>

    <!-- Derecha: el TXT final tal cual se sube. -->
    <section class="mf-panel cp-panel" aria-label="TXT final">
      <div class="cp-cab">
        <div>
          <h3>TXT final</h3>
          @if (actual(); as a) {
            <p class="mf-sub">{{ a.lineas.length | number }} líneas de {{ a.largo }} caracteres · tal cual se importa en e-ARCIBA (sin colores).</p>
          }
        </div>
        <div class="flex flex-wrap items-center gap-2">
          @if ((txt()?.archivos?.length ?? 0) > 1) {
            <span class="cp-pestanas" role="tablist" aria-label="Archivos TXT">
              @for (a of txt()!.archivos; track a.tipo) {
                <button type="button" role="tab" class="mf-btn" [class.mf-btn-suave]="tipo() !== a.tipo" [attr.aria-selected]="tipo() === a.tipo"
                  (click)="tipo.set(a.tipo); elegir('')">{{ a.tipo === 'RP' ? 'Ret./Perc.' : 'Notas de crédito' }}</button>
              }
            </span>
          }
          <a class="mf-btn mf-btn-suave" [href]="s.archivo(tipo() === 'NC' ? 'txt_nc' : 'txt')" download><app-icono nombre="descargar" [tamano]="15" /> Descargar TXT</a>
        </div>
      </div>
      <div class="cp-cuerpo" #der (scroll)="mover(der, izq)" [attr.aria-busy]="cargando()">
        @if (actual(); as a) {
          <pre class="cp-txt"><div class="cp-fila cp-regla" aria-hidden="true"><span class="cp-n"></span><span class="cp-n cp-s">pos.</span>@if (elegido()) {<span class="cp-e" [style.width.ch]="ancho()"></span>}<span class="cp-l">{{ regla() }}</span></div><div class="cp-fila cp-hueco"><span class="cp-n" title="Número de línea en el TXT final">Línea</span><span class="cp-n cp-s" title="Número de línea en el TXT de SAP">En SAP</span>@if (elegido(); as e) {<span class="cp-e" [style.width.ch]="ancho()">{{ e.titulo }}</span>}<span class="cp-l">{{ ayudaTxt() }}</span></div>@for (l of a.lineas; track $index) {<div class="cp-fila" [class.marcada]="tipo() === 'RP' && marcada() === $index" (mouseenter)="marcada.set($index)"><span class="cp-n">{{ $index + 1 }}</span><span class="cp-n cp-s">{{ a.sap[$index] }}</span>@if (elegido(); as e) {<span class="cp-e" [class.mal]="comparadas()[$index]?.igual === false" [style.width.ch]="ancho()">{{ l.slice(e.desde, e.desde + e.largo) }}</span><span class="cp-l">{{ l.slice(0, e.desde) }}<mark>{{ l.slice(e.desde, e.desde + e.largo) }}</mark>{{ l.slice(e.desde + e.largo) }}</span>} @else {<span class="cp-l">{{ l }}</span>}</div>}</pre>
        } @else {
          <p class="cp-cargando">{{ error() || 'Cargando el TXT final…' }}</p>
        }
      </div>
    </section>
  `,
})
export class CompararArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly libro = signal<LibroExcel | null>(null);
  protected readonly txt = signal<TxtFinalVista | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal('');
  protected readonly tipo = signal<'RP' | 'NC'>('RP');
  /** La línea bajo el mouse, marcada en los dos lados (0 = primera línea). */
  protected readonly marcada = signal<number | null>(null);
  protected readonly hoja = computed(() => this.libro()?.hojas[0] ?? null);
  protected readonly conLinea = computed(() => tieneLinea(this.hoja()));
  protected readonly actual = computed(() => this.txt()?.archivos.find((a) => a.tipo === this.tipo()) ?? null);
  protected readonly campos = computed(() => this.actual()?.campos ?? []);
  /** El título del campo que se está comparando ('' = toda la línea). */
  protected readonly campo = signal('');
  protected readonly elegido = computed<CampoTxt | null>(() => this.campos().find((c) => c.titulo === this.campo()) ?? null);
  /** En qué columna del Excel está el campo elegido. */
  protected readonly columna = computed(() => {
    const e = this.elegido();
    return e && this.tipo() === 'RP' ? (this.hoja()?.filas[0]?.celdas.findIndex((c) => c.v === e.titulo) ?? -1) : -1;
  });
  protected readonly ancho = computed(() => Math.max(this.elegido()?.largo ?? 0, this.campo().length) + 1);
  /** El campo elegido, línea por línea: lo que dice el Excel y si es lo mismo que dice el TXT. */
  protected readonly comparadas = computed(() => {
    const e = this.elegido(), n = this.columna(), lineas = this.actual()?.lineas ?? [];
    if (!e || n < 0) return [];
    return (this.hoja()?.filas.slice(1) ?? []).map((f, i) => {
      const excel = f.celdas[n]?.v ?? '';
      return { excel, igual: normal(excel) === normal((lineas[i] ?? '').slice(e.desde, e.desde + e.largo)) };
    });
  });
  protected readonly distintas = computed(() => this.comparadas().filter((c) => !c.igual).length);
  protected readonly ayudaTxt = computed(() => {
    const e = this.elegido();
    if (e) return `«${e.titulo}» está en las posiciones ${e.desde + 1} a ${e.desde + e.largo}, marcado en amarillo.`;
    return this.tipo() === 'RP' ? 'Cada línea está a la misma altura y con el mismo número que en el Excel.' : 'Notas de crédito: no están en el Excel de la izquierda.';
  });
  protected readonly colores = computed(() =>
    Object.entries(this.hoja()?.colores ?? {}).map(([clave, cantidad]) => ({ clave, cantidad, ...LEYENDA[clave] })));
  /** Regla de posiciones: una marca cada 10 caracteres, para ubicar los campos del diseño de registro. */
  protected readonly regla = computed(() => {
    const largo = this.actual()?.largo ?? 0;
    let r = '';
    for (let i = 1; i <= largo; i += 10) r += String(i).padEnd(10, i + 10 <= largo ? '·' : ' ');
    return r.slice(0, largo);
  });
  private moviendo = false;

  constructor() {
    // Cada vez que cambia algo del período, se vuelven a armar los dos.
    effect(() => {
      this.s.datos();
      untracked(() => void this.cargar());
    });
  }

  private async cargar() {
    this.cargando.set(true);
    try {
      const [libro, txt] = await Promise.all([this.s.vistaExcel('archivos'), this.s.vistaTxt()]);
      this.libro.set(libro);
      this.txt.set(txt);
      if (!txt.archivos.some((a) => a.tipo === this.tipo())) this.tipo.set('RP');
      this.error.set('');
    } catch (e) {
      this.error.set(explicar(e).join(' '));
    } finally {
      this.cargando.set(false);
    }
  }

  protected esCampo(titulo: string): boolean {
    return this.tipo() === 'RP' && this.campos().some((c) => c.titulo === titulo);
  }

  protected elegir(titulo: string) {
    this.campo.set(titulo);
  }

  /** Lo que se mueve de un lado se mueve igual del otro (las filas miden lo mismo). */
  protected mover(desde: HTMLElement, hacia: HTMLElement) {
    if (this.moviendo || this.tipo() !== 'RP') return;
    this.moviendo = true;
    hacia.scrollTop = desde.scrollTop;
    requestAnimationFrame(() => (this.moviendo = false));
  }

  protected estilo(c: CeldaExcel): string {
    return (c.f ? `background:#${c.f};` : '') + (c.l ? `color:#${c.l};` : '') + (c.b ? 'font-weight:700;' : '')
      + (/^-?[\d.]+,\d\d$/.test(c.v) ? 'text-align:right;' : '');
  }
}
