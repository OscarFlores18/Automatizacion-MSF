import { DecimalPipe } from '@angular/common';
import { Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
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
 *  y en el mismo orden, para compararlos fila por fila. Se mueven juntos, con la misma numeración, y el
 *  dato que se apunta con el mouse en uno se marca en el otro. */
@Component({
  selector: 'app-arciba-comparar',
  imports: [DecimalPipe, Icono],
  styles: [`
    :host { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
    @media (max-width: 1000px) { :host { grid-template-columns: minmax(0, 1fr); } }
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
    th.n, td.n { position: sticky; left: 0; z-index: 1; width: 52px; min-width: 52px; max-width: 52px; background: #f1f3f6; color: #555; font-weight: 700; text-align: right; box-shadow: inset -2px 0 0 #c3cbd7; }
    thead tr:first-child th.n, thead tr.cp-titulos td.n { z-index: 3; background: #f1f3f6; }
    tbody td:not(.n) { cursor: crosshair; }
    tr.marcada td { box-shadow: inset 0 1px 0 #2b7bd3, inset 0 -1px 0 #2b7bd3; }
    tr.marcada td.n, .cp-fila.marcada .cp-n { background: #2b7bd3; color: #fff; }
    tr.marcada td.dato { background: #ffe38a !important; color: #1f2937 !important; box-shadow: inset 0 0 0 2px #d19a00; }
    td.titulo { box-shadow: inset 0 -3px 0 #ffc83d; }
    .cp-txt { margin: 0; font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace; font-size: 0.78rem; background: #fbfbfc; min-width: max-content; }
    .cp-fila { display: flex; height: 22px; line-height: 22px; white-space: pre; }
    .cp-fila.marcada { background: #e3eefb; box-shadow: inset 0 1px 0 #2b7bd3, inset 0 -1px 0 #2b7bd3; }
    .cp-n { position: sticky; left: 0; z-index: 2; flex: none; box-sizing: border-box; width: 52px; padding-right: 6px; text-align: right; color: #555; font-weight: 700; background: #f1f3f6; border-right: 2px solid #c3cbd7; user-select: none; }
    /* El dato marcado en el TXT: una caja encima de la línea, medida en caracteres. */
    .cp-txt { position: relative; }
    .cp-marca { position: absolute; left: calc(62px + var(--desde) * 1ch); width: calc(var(--largo) * 1ch); height: 22px; box-sizing: border-box; background: #ffe38a; box-shadow: 0 0 0 2px #d19a00; border-radius: 2px; mix-blend-mode: multiply; pointer-events: none; }
    .cp-marca[hidden] { display: none; }
    .cp-dato { position: sticky; left: 62px; color: #1f2937; }
    .cp-l { padding: 0 10px; cursor: crosshair; }
    .cp-regla .cp-l, .cp-hueco .cp-l { cursor: default; }
    .cp-regla, .cp-hueco { position: sticky; z-index: 3; color: #1d6f42; background: #eef6f1; }
    .cp-regla { top: 0; }
    .cp-hueco { top: 22px; border-bottom: 1px solid #c8ced8; color: var(--color-tenue); font-family: 'Segoe UI', sans-serif; font-size: 0.75rem; }
    .cp-regla .cp-n, .cp-hueco .cp-n { background: #eef6f1; font-weight: 600; font-size: 0.7rem; }
    .cp-pestanas { display: inline-flex; gap: 4px; }
  `],
  template: `
    <!-- Izquierda: el TXT final en Excel. -->
    <section class="mf-panel cp-panel" aria-label="TXT final en Excel">
      <div class="cp-cab">
        <div>
          <h3>TXT final en Excel</h3>
          @if (hoja(); as h) {
            <div class="cp-leyenda">
              <span class="mf-sub">{{ h.total - 1 | number }} líneas</span>
              @if (distintas(); as n) { <span class="cp-mal">{{ n | number }} {{ n === 1 ? 'dato distinto' : 'datos distintos' }} en el TXT (en naranja)</span> }
              @else if (txt()) { <span class="cp-ok">✓ Igual al TXT</span> }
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
              <tr><th class="n"></th>@for (l of h.letras; track l) { @if (!$first || !conLinea()) { <th>{{ l }}</th> } }</tr>
              @if (h.filas[0]; as t) {
                <tr class="cp-titulos"><td class="n" title="Número de línea en el TXT final">Línea</td>
                  @for (c of t.celdas; track $index) { @if (!$first || !conLinea()) {
                    <td [style]="estilo(c)" [title]="c.v">{{ c.v }}</td>
                  } }</tr>
              }
            </thead>
            <tbody>
              @for (f of h.filas.slice(1); track f.n; let i = $index) {
                <tr>
                  <td class="n" [title]="'Fila ' + f.n + ' del Excel'">{{ i + 1 }}</td>
                  @for (c of f.celdas; track $index) { @if (!$first || !conLinea()) { <td [style]="estilo(c, errores().has(i + ',' + $index))" [title]="c.v">{{ c.v }}</td> } }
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
                  (click)="tipo.set(a.tipo); limpiar()">{{ a.tipo === 'RP' ? 'Ret./Perc.' : 'Notas de crédito' }}</button>
              }
            </span>
          }
          <a class="mf-btn mf-btn-suave" [href]="s.archivo(tipo() === 'NC' ? 'txt_nc' : 'txt')" download><app-icono nombre="descargar" [tamano]="15" /> Descargar TXT</a>
        </div>
      </div>
      <div class="cp-cuerpo" #der (scroll)="mover(der, izq)" [attr.aria-busy]="cargando()">
        @if (actual(); as a) {
          <pre class="cp-txt"><div class="cp-fila cp-regla" aria-hidden="true"><span class="cp-n">pos.</span><span class="cp-l">{{ regla() }}</span></div><div class="cp-fila cp-hueco"><span class="cp-n">Línea</span><span class="cp-l cp-dato" #dato></span></div>@for (l of a.lineas; track $index) {<div class="cp-fila"><span class="cp-n">{{ $index + 1 }}</span><span class="cp-l">{{ l }}</span></div>}<span class="cp-marca" #marca hidden></span></pre>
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
  protected readonly hoja = computed(() => this.libro()?.hojas[0] ?? null);
  protected readonly conLinea = computed(() => tieneLinea(this.hoja()));
  protected readonly actual = computed(() => this.txt()?.archivos.find((a) => a.tipo === this.tipo()) ?? null);
  protected readonly campos = computed(() => this.actual()?.campos ?? []);
  /** Qué campo del TXT es cada columna del Excel. */
  private readonly porColumna = computed<(CampoTxt | null)[]>(() => {
    const campos = this.txt()?.archivos.find((a) => a.tipo === 'RP')?.campos ?? [];
    return (this.hoja()?.filas[0]?.celdas ?? []).map((c) => campos.find((x) => x.titulo === c.v) ?? null);
  });
  /** Las celdas del Excel que no dicen lo mismo que el TXT, por «fila,columna». */
  protected readonly errores = computed(() => {
    const lineas = this.txt()?.archivos.find((a) => a.tipo === 'RP')?.lineas;
    const mal = new Set<string>();
    if (!lineas) return mal;
    this.hoja()?.filas.slice(1).forEach((f, i) =>
      this.porColumna().forEach((c, n) => {
        if (c && normal(f.celdas[n]?.v ?? '') !== normal((lineas[i] ?? '').slice(c.desde, c.desde + c.largo))) mal.add(`${i},${n}`);
      }),
    );
    return mal;
  });
  protected readonly distintas = computed(() => this.errores().size);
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
  private readonly izq = viewChild.required<ElementRef<HTMLElement>>('izq');
  private readonly der = viewChild.required<ElementRef<HTMLElement>>('der');
  private readonly dato = viewChild<ElementRef<HTMLElement>>('dato');
  private readonly marca = viewChild<ElementRef<HTMLElement>>('marca');
  /** Lo último que se marcó, para no repetir el trabajo mientras el mouse sigue en el mismo dato. */
  private ultimo = '';
  private marcados: Element[] = [];

  constructor() {
    // Cada vez que cambia algo del período, se vuelven a armar los dos.
    effect(() => {
      this.s.datos();
      untracked(() => void this.cargar());
    });
    effect(() => {
      if (this.dato()) untracked(() => this.limpiar());
    });
    // Directo en la página y no en la plantilla: son miles de celdas y marcar tiene que ser inmediato.
    afterNextRender(() => {
      this.izq().nativeElement.addEventListener('mouseover', (e) => this.apuntarExcel(e));
      this.der().nativeElement.addEventListener('mousemove', (e) => this.apuntarTxt(e));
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

  /** Con el mouse en una celda del Excel: se marca ese dato en la misma línea del TXT. */
  private apuntarExcel(e: MouseEvent) {
    const td = (e.target as HTMLElement).closest<HTMLTableCellElement>('tbody td:not(.n)');
    if (!td || this.tipo() !== 'RP') return;
    const n = td.cellIndex - 1 + (this.conLinea() ? 1 : 0);
    this.marcar((td.parentElement as HTMLTableRowElement).sectionRowIndex, this.porColumna()[n], 'der');
  }

  /** Y al revés: con el mouse en el TXT, se marca la celda del Excel. */
  private apuntarTxt(e: MouseEvent) {
    const l = (e.target as HTMLElement).closest<HTMLElement>('.cp-fila:not(.cp-regla):not(.cp-hueco) .cp-l');
    const a = this.actual();
    if (!l || !a) return;
    const caja = l.getBoundingClientRect();
    const x = ((e.clientX - caja.left) * l.offsetWidth) / caja.width - 10; // 10: el margen de la línea
    const pos = Math.floor((x * a.largo) / (l.offsetWidth - 20));
    const campo = a.campos.find((c) => pos >= c.desde && pos < c.desde + c.largo) ?? null;
    if (campo) this.marcar([...l.parentElement!.parentElement!.children].indexOf(l.parentElement!) - 2, campo, 'izq');
  }

  /** Marca el dato en los dos lados y, en el otro, lo trae a la vista si quedó corrido. */
  private marcar(linea: number, campo: CampoTxt | null | undefined, traer: 'izq' | 'der') {
    const clave = `${linea}|${campo?.titulo}`;
    const texto = this.actual()?.lineas[linea];
    const marca = this.marca()?.nativeElement;
    if (clave === this.ultimo || texto === undefined || !marca) return;
    this.desmarcar();
    this.ultimo = clave;
    const izq = this.izq().nativeElement, der = this.der().nativeElement;
    this.poner(marca.parentElement!.children[linea + 2], 'marcada');
    marca.hidden = !campo;
    if (campo) {
      marca.style.top = `${44 + linea * 22}px`;
      marca.style.setProperty('--desde', String(campo.desde));
      marca.style.setProperty('--largo', String(campo.largo));
      const hasta = campo.desde + campo.largo;
      const donde = campo.largo === 1 ? `posición ${hasta}` : `posiciones ${campo.desde + 1} a ${hasta}`;
      this.decir(`Línea ${linea + 1} · ${campo.titulo}: «${texto.slice(campo.desde, hasta).trim()}» · ${donde}`);
      if (traer === 'der') this.aLaVista(der, marca.offsetLeft, marca.offsetWidth);
    } else {
      this.decir(`Línea ${linea + 1} · esa columna no va en el TXT`);
    }
    if (this.tipo() !== 'RP') return;
    const tabla = izq.querySelector('table');
    const fila = tabla?.tBodies[0].rows[linea];
    this.poner(fila, 'marcada');
    const n = campo ? this.porColumna().indexOf(campo) - (this.conLinea() ? 1 : 0) + 1 : 0;
    if (n < 1) return;
    const celda = fila?.cells[n];
    this.poner(celda, 'dato');
    this.poner(tabla?.tHead?.rows[1]?.cells[n], 'titulo');
    if (celda && traer === 'izq') this.aLaVista(izq, celda.offsetLeft, celda.offsetWidth);
  }

  private aLaVista(caja: HTMLElement, x: number, ancho: number) {
    const libre = caja.clientWidth - 52;
    if (x < caja.scrollLeft + 60 || x + ancho > caja.scrollLeft + caja.clientWidth - 8) caja.scrollLeft = Math.max(0, x - 52 - (libre - ancho) / 2);
  }

  private poner(x: Element | undefined, clase: string) {
    if (!x) return;
    x.classList.add(clase);
    this.marcados.push(x);
  }

  private desmarcar() {
    this.marcados.forEach((x) => x.classList.remove('marcada', 'dato', 'titulo'));
    this.marcados = [];
  }

  protected limpiar() {
    this.desmarcar();
    this.ultimo = '';
    const marca = this.marca()?.nativeElement;
    if (marca) marca.hidden = true;
    this.decir(this.tipo() === 'RP' ? 'Pasá el mouse por un dato y se marca en los dos archivos.' : 'Notas de crédito: no están en el Excel de la izquierda.');
  }

  private decir(texto: string) {
    const dato = this.dato()?.nativeElement;
    if (dato) dato.textContent = texto;
  }

  /** Lo que se mueve de un lado se mueve igual del otro (las filas miden lo mismo). */
  protected mover(desde: HTMLElement, hacia: HTMLElement) {
    if (this.moviendo || this.tipo() !== 'RP') return;
    this.moviendo = true;
    hacia.scrollTop = desde.scrollTop;
    requestAnimationFrame(() => (this.moviendo = false));
  }

  protected estilo(c: CeldaExcel, mal = false): string {
    return (mal ? 'background:#f8cbad;' : c.f ? `background:#${c.f};` : '') + (c.l ? `color:#${c.l};` : '') + (c.b ? 'font-weight:700;' : '')
      + (/^-?[\d.]+,\d\d$/.test(c.v) ? 'text-align:right;' : '');
  }
}
