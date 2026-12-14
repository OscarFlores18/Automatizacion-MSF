import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { explicar } from '../../core/services/api';
import { Icono } from '../../shared/components/icono';
import { CeldaExcel, LibroExcel, TxtFinalVista } from '../../shared/models/modelos';
import { ArcibaService } from './arciba.service';
import { AYUDA_LINEA, ESTILOS_LINEA, TITULO_LINEA, tieneLinea } from './columna-linea';

const LEYENDA: Record<string, { texto: string; fondo: string }> = {
  verde: { texto: 'Verde: corregido', fondo: '#E2EFDA' },
  celeste: { texto: 'Celeste: falta buscar en AGIP', fondo: '#DDEBF7' },
  amarillo: { texto: 'Amarillo', fondo: '#FFF2CC' },
  naranja: { texto: 'Naranja', fondo: '#F8CBAD' },
};

/** Archivos finales: el TXT final en Excel (izquierda) y el TXT final (derecha), uno al lado del otro
 *  y en el mismo orden, para compararlos fila por fila. Se mueven juntos. */
@Component({
  selector: 'app-arciba-comparar',
  imports: [DecimalPipe, Icono],
  styles: [`
    :host { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
    @media (max-width: 1000px) { :host { grid-template-columns: minmax(0, 1fr); } }
    .cp-panel { display: flex; flex-direction: column; min-width: 0; height: calc(100vh - 150px); min-height: 480px; padding: 0; overflow: hidden; }
    .cp-cab { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #dde1e7; }
    .cp-cab h3 { margin: 0; font-size: 1rem; font-weight: 800; }
    .cp-cab p { margin: 2px 0 0; }
    .cp-leyenda { display: flex; flex-wrap: wrap; gap: 10px; font-size: 0.78rem; }
    .cp-leyenda span { display: inline-flex; align-items: center; gap: 5px; }
    .cp-leyenda i { width: 12px; height: 12px; border: 1px solid rgba(0, 0, 0, 0.15); border-radius: 3px; }
    .cp-cuerpo { flex: 1; overflow: auto; background: #fff; }
    .cp-cargando { padding: 20px; color: var(--color-tenue); }
    /* Todas las filas miden lo mismo en los dos lados: así se mueven juntas. */
    table { border-collapse: collapse; font-family: Calibri, 'Segoe UI', sans-serif; font-size: 0.78rem; }
    th, td { height: 22px; box-sizing: border-box; border: 1px solid #dde1e7; padding: 0 6px; white-space: nowrap; max-width: 240px; overflow: hidden; text-overflow: ellipsis; line-height: 20px; }
    thead tr:first-child th { position: sticky; top: 0; z-index: 2; background: #f1f3f6; color: #555; font-weight: 600; text-align: center; }
    thead tr.cp-titulos td { position: sticky; top: 22px; z-index: 2; }
    th.n, td.n { position: sticky; left: 0; z-index: 1; background: #f1f3f6; color: #555; text-align: right; min-width: 38px; }
    thead th.n { z-index: 3; }
    tr.marcada td { box-shadow: inset 0 2px 0 #2b7bd3, inset 0 -2px 0 #2b7bd3; }
    .cp-txt { margin: 0; font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace; font-size: 0.78rem; background: #fbfbfc; min-width: max-content; }
    .cp-fila { display: flex; height: 22px; line-height: 22px; white-space: pre; }
    .cp-fila.marcada { background: #e3eefb; box-shadow: inset 0 2px 0 #2b7bd3, inset 0 -2px 0 #2b7bd3; }
    .cp-n { position: sticky; left: 0; flex: none; width: 50px; padding-right: 8px; text-align: right; color: #8a93a3; background: #f1f3f6; border-right: 1px solid #dde1e7; user-select: none; }
    .cp-l { padding: 0 10px; }
    .cp-regla, .cp-hueco { position: sticky; z-index: 1; color: #1d6f42; background: #eef6f1; }
    .cp-regla { top: 0; }
    .cp-hueco { top: 22px; border-bottom: 1px solid #c8ced8; color: var(--color-tenue); font-family: 'Segoe UI', sans-serif; font-size: 0.75rem; }
    .cp-regla .cp-n, .cp-hueco .cp-n { background: #eef6f1; }
    .cp-pestanas { display: inline-flex; gap: 4px; }
  `, ESTILOS_LINEA],
  template: `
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
              <tr><th class="n"></th>@for (l of h.letras; track l) { <th [class.linea]="$first && conLinea()">{{ l }}</th> }</tr>
              @if (h.filas[0]; as t) {
                <tr class="cp-titulos"><td class="n">{{ t.n }}</td>@for (c of t.celdas; track $index) {
                  @if ($first && conLinea()) { <td class="linea" [style]="estilo(c)" [title]="ayudaLinea">{{ tituloLinea }}</td> } @else { <td [style]="estilo(c)" [title]="c.v">{{ c.v }}</td> }
                }</tr>
              }
            </thead>
            <tbody>
              @for (f of h.filas.slice(1); track f.n; let i = $index) {
                <tr [class.marcada]="marcada() === i" (mouseenter)="marcada.set(i)">
                  <td class="n">{{ f.n }}</td>@for (c of f.celdas; track $index) { <td [class.linea]="$first && conLinea()" [style]="estilo(c)" [title]="c.v">{{ c.v }}</td> }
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
                  (click)="tipo.set(a.tipo)">{{ a.tipo === 'RP' ? 'Ret./Perc.' : 'Notas de crédito' }}</button>
              }
            </span>
          }
          <a class="mf-btn mf-btn-suave" [href]="s.archivo(tipo() === 'NC' ? 'txt_nc' : 'txt')" download><app-icono nombre="descargar" [tamano]="15" /> Descargar TXT</a>
        </div>
      </div>
      <div class="cp-cuerpo" #der (scroll)="mover(der, izq)" [attr.aria-busy]="cargando()">
        @if (actual(); as a) {
          <pre class="cp-txt"><div class="cp-fila cp-regla" aria-hidden="true"><span class="cp-n">pos.</span><span class="cp-l">{{ regla() }}</span></div><div class="cp-fila cp-hueco"><span class="cp-n"></span><span class="cp-l">{{ tipo() === 'RP' ? 'Cada línea está a la misma altura que su fila del Excel.' : 'Notas de crédito: no están en el Excel de la izquierda.' }}</span></div>@for (l of a.lineas; track $index) {<div class="cp-fila" [class.marcada]="tipo() === 'RP' && marcada() === $index" (mouseenter)="marcada.set($index)"><span class="cp-n">{{ $index + 1 }}</span><span class="cp-l">{{ l }}</span></div>}</pre>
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
  protected readonly tituloLinea = TITULO_LINEA;
  protected readonly ayudaLinea = AYUDA_LINEA;
  protected readonly conLinea = computed(() => tieneLinea(this.hoja()));
  protected readonly actual = computed(() => this.txt()?.archivos.find((a) => a.tipo === this.tipo()) ?? null);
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
