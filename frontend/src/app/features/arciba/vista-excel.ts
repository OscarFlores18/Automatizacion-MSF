import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, HostListener, inject, input, signal, untracked } from '@angular/core';
import { explicar } from '../../core/services/api';
import { Icono } from '../../shared/components/icono';
import { CeldaExcel, LibroExcel, PasoRevision, VistaExcel } from '../../shared/models/modelos';
import { ArcibaService } from './arciba.service';
import { AYUDA_LINEA, ESTILOS_LINEA, TITULO_LINEA, tieneLinea } from './columna-linea';

const LEYENDA: Record<string, { texto: string; fondo: string }> = {
  amarillo: { texto: 'Amarillo: se neutraliza', fondo: '#FFF2CC' },
  naranja: { texto: 'Naranja: NC no encontrada / Sudamericana', fondo: '#F8CBAD' },
  verde: { texto: 'Verde: corregido o total', fondo: '#E2EFDA' },
  celeste: { texto: 'Celeste: falta buscar en AGIP', fondo: '#DDEBF7' },
};

/** Junto al título de cada paso: el Excel como va quedando (hoja «Libro Mayor» con colores y hoja
 *  «TXT»). El ojo abre la vista previa del archivo entero; al lado se descarga. */
@Component({
  selector: 'app-arciba-vista-excel',
  imports: [DecimalPipe, Icono],
  styles: [`
    :host { display: inline-flex; }
    .vx-iconos { display: inline-flex; gap: 4px; }
    .vx-icono { display: inline-grid; place-items: center; width: 36px; height: 36px; border: 1px solid var(--color-borde); border-radius: 9px; background: #fff; color: var(--color-acento-texto, #1b4f8f); cursor: pointer; }
    .vx-icono:hover { border-color: var(--color-acento); background: var(--color-info-suave, #eef4fc); }
    .vx-icono:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
    .vx-fondo { position: fixed; inset: 0; z-index: 100; display: grid; place-items: center; padding: 16px; background: rgba(10, 20, 40, 0.55); }
    .vx-ventana { display: flex; flex-direction: column; width: min(1500px, 100%); height: min(92vh, 100%); border-radius: 10px; background: #fff; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35); overflow: hidden; }
    .vx-cab { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; border-bottom: 1px solid #dde1e7; }
    .vx-hoja { flex: 1; overflow: auto; background: #fff; }
    table { border-collapse: collapse; font-family: Calibri, 'Segoe UI', sans-serif; font-size: 0.8rem; }
    th, td { border: 1px solid #dde1e7; padding: 2px 6px; white-space: nowrap; max-width: 280px; overflow: hidden; text-overflow: ellipsis; }
    thead th { position: sticky; top: 0; z-index: 2; background: #f1f3f6; color: #555; font-weight: 600; text-align: center; }
    th.n, td.n { position: sticky; left: 0; z-index: 1; background: #f1f3f6; color: #555; text-align: right; min-width: 40px; }
    thead th.n { z-index: 3; }
    .vx-pie { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 0 14px 0 0; border-top: 1px solid #c8ced8; background: #f1f3f6; }
    .vx-hojas { display: flex; }
    .vx-hojas button { padding: 7px 18px; border: 0; border-right: 1px solid #c8ced8; background: transparent; font-weight: 600; font-size: 0.85rem; color: #444; cursor: pointer; }
    .vx-hojas button.activo { background: #fff; color: #1d6f42; box-shadow: inset 0 3px 0 #1d6f42; }
    .vx-leyenda { display: flex; flex-wrap: wrap; gap: 12px; font-size: 0.8rem; }
    .vx-leyenda span { display: inline-flex; align-items: center; gap: 6px; }
    .vx-leyenda i { width: 14px; height: 14px; border: 1px solid rgba(0, 0, 0, 0.15); border-radius: 3px; }
    .vx-cargando { padding: 24px; color: var(--color-tenue); }
  `, ESTILOS_LINEA],
  template: `
    <span class="vx-iconos">
      <button type="button" class="vx-icono" (click)="abrir()" [title]="'Ver el ' + titulo().toLowerCase() + ': ' + detalle()" aria-label="Vista previa del Excel de este paso">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>
      </button>
      <a class="vx-icono" [href]="s.excel(paso())" download title="Descargar el Excel de este paso" aria-label="Descargar el Excel de este paso"><app-icono nombre="descargar" [tamano]="18" /></a>
    </span>

    @if (abierto()) {
      <div class="vx-fondo" (click)="cerrar()">
        <div class="vx-ventana" role="dialog" aria-modal="true" aria-labelledby="t-vx" (click)="$event.stopPropagation()">
          <div class="vx-cab">
            <div>
              <h2 id="t-vx" class="m-0 text-base font-extrabold">{{ libro()?.nombre ?? 'Vista previa del Excel' }}</h2>
              @if (vista(); as v) {
                <div class="vx-leyenda mt-1">
                  @for (c of colores(v); track c.clave) { <span><i [style.background]="c.fondo"></i>{{ c.texto }} · {{ c.cantidad | number }}</span> }
                  @empty { <span class="mf-tenue">Sin filas pintadas en esta hoja.</span> }
                </div>
              }
            </div>
            <div class="flex gap-2">
              <a class="mf-btn mf-btn-suave" [href]="s.excel(paso())" download><app-icono nombre="descargar" [tamano]="15" /> Descargar</a>
              <button type="button" class="mf-btn mf-btn-suave" (click)="cerrar()" aria-label="Cerrar la vista previa">✕</button>
            </div>
          </div>
          <div class="vx-hoja" [attr.aria-busy]="cargando()">
            @if (vista(); as v) {
              <table>
                <thead><tr><th class="n"></th>@for (l of v.letras; track l) { <th [class.linea]="$first && conLinea()">{{ l }}</th> }</tr></thead>
                <tbody>
                  @for (f of v.filas; track f.n; let primera = $first) {
                    <tr><td class="n">{{ f.n }}</td>@for (c of f.celdas; track $index) {
                      @if (primera && $first && conLinea()) { <td class="linea" [style]="estilo(c)" [title]="ayudaLinea">{{ tituloLinea }}</td> }
                      @else { <td [class.linea]="$first && conLinea()" [style]="estilo(c)" [title]="c.v">{{ c.v }}</td> }
                    }</tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="vx-cargando">{{ error() || 'Cargando el archivo entero…' }}</p>
            }
          </div>
          <div class="vx-pie">
            <div class="vx-hojas" role="tablist" aria-label="Hojas del Excel">
              @for (h of hojas(); track $index) {
                <button type="button" role="tab" [class.activo]="hoja() === $index" [attr.aria-selected]="hoja() === $index" (click)="hoja.set($index)">{{ h }}</button>
              }
            </div>
            @if (vista(); as v) { <span class="mf-sub">{{ v.total | number }} filas</span> }
          </div>
        </div>
      </div>
    }
  `,
})
export class VistaExcelArciba {
  protected readonly s = inject(ArcibaService);
  readonly paso = input.required<PasoRevision>();
  readonly titulo = input('Excel hasta este paso');
  readonly detalle = input('hoja «Libro Mayor» con colores y hoja «TXT». Son copias: los originales no se tocan.');
  protected readonly abierto = signal(false);
  protected readonly hoja = signal(0);
  protected readonly libro = signal<LibroExcel | null>(null);
  protected readonly hojas = computed(() => this.libro()?.hojas.map((h) => h.hoja) ?? []);
  protected readonly vista = computed(() => this.libro()?.hojas[this.hoja()] ?? null);
  protected readonly tituloLinea = TITULO_LINEA;
  protected readonly ayudaLinea = AYUDA_LINEA;
  protected readonly conLinea = computed(() => tieneLinea(this.vista()));
  protected readonly cargando = signal(false);
  protected readonly error = signal('');

  constructor() {
    // Si cambia algo mientras está abierta, se vuelve a armar.
    effect(() => {
      this.paso();
      this.s.datos();
      untracked(() => {
        if (this.abierto()) void this.cargar();
      });
    });
  }

  @HostListener('document:keydown.escape')
  protected cerrar() {
    this.abierto.set(false);
  }

  protected abrir() {
    this.abierto.set(true);
    void this.cargar();
  }

  private async cargar() {
    this.cargando.set(true);
    this.libro.set(null);
    try {
      this.libro.set(await this.s.vistaExcel(this.paso()));
      this.error.set('');
    } catch (e) {
      this.error.set(explicar(e).join(' '));
    } finally {
      this.cargando.set(false);
    }
  }

  protected colores(v: VistaExcel) {
    return Object.entries(v.colores).map(([clave, cantidad]) => ({ clave, cantidad, ...LEYENDA[clave] }));
  }

  protected estilo(c: CeldaExcel): string {
    return (c.f ? `background:#${c.f};` : '') + (c.l ? `color:#${c.l};` : '') + (c.b ? 'font-weight:700;' : '')
      + (/^-?[\d.]+,\d\d$/.test(c.v) ? 'text-align:right;' : '');
  }
}
