import { DecimalPipe } from '@angular/common';
import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { explicar } from '../../core/services/api';
import { Icono } from '../../shared/components/icono';
import { TxtFinalVista } from '../../shared/models/modelos';
import { ArcibaService } from './arciba.service';

/** El alto de cada renglón, igual en las dos formas de verlo. Solo se dibujan los que están a la vista. */
const ALTO = 28;
const MARGEN = 12;

/** «Vista previa» del TXT que se sube a e-ARCIBA: separado en columnas o tal cual el archivo. */
@Component({
  selector: 'app-arciba-vista-txt',
  imports: [DecimalPipe, Icono],
  styles: `
    :host { display: contents; }
    .vt { width: min(1280px, calc(100vw - 32px)); max-width: none; max-height: none; overflow: hidden; border-radius: 16px; }
    .vt-caja { display: flex; flex-direction: column; height: min(800px, calc(100vh - 32px)); background: #fff; }
    .vt-cab { display: flex; align-items: center; gap: 12px; padding: 14px 14px 12px 20px; }
    .vt-cab h2 { margin: 0; font-size: 1.1rem; font-weight: 800; }
    .vt-cab p { margin: 2px 0 0; color: var(--color-tenue); font-size: 0.86rem; overflow-wrap: anywhere; }
    .vt-barra { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; padding: 0 20px 12px; border-bottom: 1px solid var(--color-borde); }
    .vt-opciones { display: inline-flex; padding: 3px; border-radius: 10px; background: var(--color-panel-alt); }
    .vt-opciones button { padding: 6px 14px; border: 0; border-radius: 8px; background: transparent; color: var(--color-tenue); font: inherit; font-size: 0.88rem; font-weight: 600; cursor: pointer; }
    .vt-opciones button[aria-pressed='true'] { background: #fff; color: var(--color-acento-texto); box-shadow: 0 1px 3px rgba(30, 58, 138, 0.18); }
    .vt-opciones button:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 1px; }
    .vt-buscar { flex: 1 1 200px; max-width: 320px; margin-left: auto; }
    .vt-hoja { flex: 1; min-height: 0; overflow: auto; }
    .vt-hoja:focus-visible { outline: 2px solid var(--color-acento); outline-offset: -2px; }
    table { border-collapse: separate; border-spacing: 0; font-size: 0.84rem; font-variant-numeric: tabular-nums; }
    th, td { box-sizing: border-box; height: ${ALTO}px; padding: 0 12px; border-bottom: 1px solid var(--color-borde); white-space: nowrap; line-height: ${ALTO - 2}px; text-align: left; }
    thead th { position: sticky; top: 0; z-index: 2; background: var(--color-panel-alt); color: var(--color-tenue); font-size: 0.8rem; font-weight: 700; }
    .num { text-align: right; }
    .n { position: sticky; left: 0; z-index: 1; min-width: 60px; background: var(--color-panel-alt); color: var(--color-tenue); text-align: right; }
    thead .n { z-index: 3; }
    tr.hueco td { height: auto; padding: 0; border: 0; line-height: 0; }
    .crudo td:last-child { font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace; white-space: pre; }
    .vt-vacio { margin: 0; padding: 48px 20px; color: var(--color-tenue); text-align: center; }
    @media (max-width: 640px) { .vt-buscar { max-width: none; margin-left: 0; } .vt-cab, .vt-barra { padding-inline: 14px; } }
  `,
  template: `
    <button type="button" class="mf-btn mf-btn-suave" aria-haspopup="dialog" (click)="abrir()">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" /><circle cx="12" cy="12" r="3" /></svg>
      Vista previa</button>

    <dialog #dialogo class="mf-dialogo vt" aria-labelledby="t-vt" (click)="$event.target === dialogo && dialogo.close()">
      <div class="vt-caja">
        <div class="vt-cab">
          <div class="min-w-0 flex-1"><h2 id="t-vt">Lo que se sube a e-ARCIBA</h2>
            @if (actual(); as a) { <p>{{ a.nombre }} · {{ a.lineas.length | number }} líneas</p> }</div>
          <a class="mf-btn mf-btn-suave mf-btn-chico" [href]="s.archivo(tipo() === 'NC' ? 'txt_nc' : 'txt')" download><app-icono nombre="descargar" [tamano]="16" /> Descargar</a>
          <button type="button" class="mf-icono-btn" (click)="dialogo.close()" aria-label="Cerrar la vista previa" title="Cerrar"><app-icono nombre="cerrar" /></button>
        </div>
        <div class="vt-barra">
          <div class="vt-opciones" role="group" aria-label="Cómo verlo">
            <button type="button" [attr.aria-pressed]="!crudo()" (click)="ver(false)">En columnas</button>
            <button type="button" [attr.aria-pressed]="crudo()" (click)="ver(true)">Como va en el TXT</button>
          </div>
          @if ((txt()?.archivos?.length ?? 0) > 1) {
            <div class="vt-opciones" role="group" aria-label="Archivo">
              @for (a of txt()!.archivos; track a.tipo) { <button type="button" [attr.aria-pressed]="tipo() === a.tipo" (click)="tipo.set(a.tipo); arriba()">{{ a.tipo === 'RP' ? 'Retenciones y percepciones' : 'Notas de crédito' }}</button> }
            </div>
          }
          <input class="mf-input vt-buscar" type="search" placeholder="Buscar CUIT, comprobante o nombre" aria-label="Buscar en el TXT" [value]="buscado()" (input)="buscar($event)" />
        </div>
        @if (actual(); as a) {
          <div #hoja class="vt-hoja" tabindex="0" role="region" aria-label="Líneas del TXT" (scroll)="desde.set(hoja.scrollTop)">
            @if (encontradas().length) {
              <table [class.crudo]="crudo()" [attr.aria-rowcount]="encontradas().length + 1">
                <thead><tr><th class="n">Línea</th>
                  @if (crudo()) { <th>{{ a.largo }} caracteres por línea</th> } @else { @for (c of columnas(); track c.titulo) { <th [class.num]="c.importe" [style.min-width]="'calc(' + c.ancho + 'ch + 28px)'">{{ c.titulo }}</th> } }</tr></thead>
                <tbody>
                  <tr class="hueco" aria-hidden="true"><td [style.height.px]="primera() * alto"></td></tr>
                  @for (f of visibles(); track f.n) {
                    <tr><td class="n">{{ f.n + 1 }}</td>
                      @if (crudo()) { <td>{{ f.texto }}</td> } @else { @for (v of f.valores; track $index) { <td [class.num]="columnas()[$index].importe">{{ v }}</td> } }</tr>
                  }
                  <tr class="hueco" aria-hidden="true"><td [style.height.px]="(encontradas().length - primera() - visibles().length) * alto"></td></tr>
                </tbody>
              </table>
            } @else { <p class="vt-vacio">Ninguna línea tiene «{{ buscado() }}».</p> }
          </div>
        } @else { <p class="vt-vacio">{{ error() || 'Abriendo el TXT…' }}</p> }
      </div>
    </dialog>
  `,
})
export class VistaTxtArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly alto = ALTO;
  protected readonly txt = signal<TxtFinalVista | null>(null);
  protected readonly error = signal('');
  protected readonly tipo = signal<'RP' | 'NC'>('RP');
  protected readonly crudo = signal(false);
  protected readonly buscado = signal('');
  protected readonly desde = signal(0);
  private readonly dialogo = viewChild.required<ElementRef<HTMLDialogElement>>('dialogo');
  private readonly hoja = viewChild<ElementRef<HTMLElement>>('hoja');

  protected readonly actual = computed(() => this.txt()?.archivos.find((a) => a.tipo === this.tipo()) ?? null);
  protected readonly columnas = computed(() => {
    const a = this.actual();
    return (a?.campos ?? []).map((c) => {
      const valores = a!.lineas.map((l) => mostrar(l.slice(c.desde, c.desde + c.largo).trim()));
      // El ancho sale de todas las líneas: si no, las columnas se corren al bajar.
      return { ...c, importe: IMPORTE.test(a!.lineas[0]?.slice(c.desde, c.desde + c.largo).trim() ?? ''), ancho: Math.max(...valores.map((v) => v.length)) };
    });
  });
  /** Las líneas que tienen lo buscado (todas, si no se busca nada), por su lugar en el archivo. */
  protected readonly encontradas = computed(() => {
    const lineas = this.actual()?.lineas ?? [];
    const texto = this.buscado().trim().toLowerCase();
    // Un CUIT se puede pegar con guiones: en el TXT va sin ellos.
    const que = /^[\d-]+$/.test(texto) ? texto.replace(/-/g, '') : texto;
    return lineas.flatMap((l, n) => (!que || l.toLowerCase().includes(que) ? [n] : []));
  });
  protected readonly primera = computed(() => Math.min(Math.max(0, Math.floor(this.desde() / ALTO) - MARGEN), Math.max(0, this.encontradas().length - 1)));
  protected readonly visibles = computed(() => {
    const lineas = this.actual()?.lineas ?? [];
    return this.encontradas().slice(this.primera(), this.primera() + 30 + 2 * MARGEN).map((n) => ({
      n,
      texto: lineas[n],
      valores: this.columnas().map((c) => mostrar(lineas[n].slice(c.desde, c.desde + c.largo).trim())),
    }));
  });

  protected async abrir(): Promise<void> {
    this.txt.set(null);
    this.error.set('');
    this.tipo.set('RP');
    this.buscado.set('');
    this.desde.set(0);
    this.dialogo().nativeElement.showModal();
    try {
      this.txt.set(await this.s.vistaTxt());
    } catch (e) {
      this.error.set(explicar(e).join(' '));
    }
  }

  protected ver(crudo: boolean): void {
    this.crudo.set(crudo);
    this.hoja()?.nativeElement.scrollTo({ left: 0 });
  }

  protected buscar(e: Event): void {
    this.buscado.set((e.target as HTMLInputElement).value);
    this.arriba();
  }

  protected arriba(): void {
    this.desde.set(0);
    this.hoja()?.nativeElement.scrollTo(0, 0);
  }
}

const IMPORTE = /^-?\d+,\d\d$/;

/** 0000038460870,00 se lee 38.460.870,00. Lo que no es un importe queda como va en el archivo. */
function mostrar(v: string): string {
  return IMPORTE.test(v) ? Number(v.replace(',', '.')).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v;
}
