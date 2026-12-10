import { DecimalPipe } from '@angular/common';
import { Component, computed, HostListener, inject, signal } from '@angular/core';
import { explicar } from '../../core/services/api';
import { Icono } from '../../shared/components/icono';
import { TxtFinalVista } from '../../shared/models/modelos';
import { ArcibaService } from './arciba.service';

/** Vista previa del TXT final tal cual se baja: texto plano, línea por línea, con una regla de posiciones. */
@Component({
  selector: 'app-arciba-vista-txt',
  imports: [DecimalPipe, Icono],
  styles: `
    .vt-barra { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; }
    .vt-barra p { margin: 0; }
    .vt-fondo { position: fixed; inset: 0; z-index: 100; display: grid; place-items: center; padding: 16px; background: rgba(10, 20, 40, 0.55); }
    .vt-ventana { display: flex; flex-direction: column; width: min(1500px, 100%); height: min(92vh, 100%); border-radius: 10px; background: #fff; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35); overflow: hidden; }
    .vt-cab { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; border-bottom: 1px solid #dde1e7; }
    .vt-texto { flex: 1; overflow: auto; background: #fbfbfc; }
    pre { margin: 0; padding: 0; font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace; font-size: 0.8rem; line-height: 1.45; }
    .vt-fila { display: flex; white-space: pre; }
    .vt-fila:hover { background: #eef4fc; }
    .vt-n { position: sticky; left: 0; flex: none; width: 56px; padding-right: 10px; text-align: right; color: #8a93a3; background: #f1f3f6; border-right: 1px solid #dde1e7; user-select: none; }
    .vt-l { padding-left: 10px; }
    .vt-regla { position: sticky; top: 0; z-index: 1; color: #1d6f42; background: #eef6f1; border-bottom: 1px solid #c8ced8; }
    .vt-regla .vt-n { background: #eef6f1; }
    .vt-pie { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 0 14px 0 0; border-top: 1px solid #c8ced8; background: #f1f3f6; }
    .vt-pestanas { display: flex; }
    .vt-pestanas button { padding: 7px 18px; border: 0; border-right: 1px solid #c8ced8; background: transparent; font-weight: 600; font-size: 0.85rem; color: #444; cursor: pointer; }
    .vt-pestanas button.activo { background: #fff; color: #1b2f57; box-shadow: inset 0 3px 0 #1b2f57; }
    .vt-cargando { padding: 24px; color: var(--color-tenue); }
  `,
  template: `
    <section class="mf-panel vt-barra" aria-label="TXT final">
      <p><b>TXT final</b> <span class="mf-sub">· el archivo que se importa en e-ARCIBA, tal cual se baja (texto plano, sin colores).</span></p>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="mf-btn" (click)="abrir()" title="Ver la vista previa del TXT final">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>
          Vista previa
        </button>
        <a class="mf-btn mf-btn-suave" [href]="s.archivo('txt')" download><app-icono nombre="descargar" [tamano]="15" /> Descargar TXT</a>
      </div>
    </section>

    @if (abierto()) {
      <div class="vt-fondo" (click)="cerrar()">
        <div class="vt-ventana" role="dialog" aria-modal="true" aria-labelledby="t-vt" (click)="$event.stopPropagation()">
          <div class="vt-cab">
            <div>
              <h2 id="t-vt" class="m-0 text-base font-extrabold">{{ actual()?.nombre ?? 'Vista previa del TXT final' }}</h2>
              @if (actual(); as a) {
                <p class="mf-sub m-0">{{ a.lineas.length | number }} líneas de {{ a.largo }} caracteres. Para ver qué cambió en cada línea, mirá el Excel del TXT final (las celdas en verde).</p>
              }
            </div>
            <div class="flex gap-2">
              @if (actual(); as a) {
                <a class="mf-btn mf-btn-suave" [href]="s.archivo(a.tipo === 'NC' ? 'txt_nc' : 'txt')" download><app-icono nombre="descargar" [tamano]="15" /> Descargar</a>
              }
              <button type="button" class="mf-btn mf-btn-suave" (click)="cerrar()" aria-label="Cerrar la vista previa">✕</button>
            </div>
          </div>
          <div class="vt-texto" [attr.aria-busy]="cargando()">
            @if (actual(); as a) {
              <pre><div class="vt-fila vt-regla" aria-hidden="true"><span class="vt-n">pos.</span><span class="vt-l">{{ regla() }}</span></div>@for (l of a.lineas; track $index) {<div class="vt-fila"><span class="vt-n">{{ $index + 1 }}</span><span class="vt-l">{{ l }}</span></div>}</pre>
            } @else {
              <p class="vt-cargando">{{ error() || 'Cargando el TXT final…' }}</p>
            }
          </div>
          <div class="vt-pie">
            <div class="vt-pestanas" role="tablist" aria-label="Archivos TXT">
              @for (a of datos()?.archivos ?? []; track a.tipo) {
                <button type="button" role="tab" [class.activo]="tipo() === a.tipo" [attr.aria-selected]="tipo() === a.tipo" (click)="tipo.set(a.tipo)">
                  {{ a.tipo === 'RP' ? 'Retenciones y percepciones' : 'Notas de crédito' }}
                </button>
              }
            </div>
          </div>
        </div>
      </div>
    }
  `,
})
export class VistaTxtArciba {
  protected readonly s = inject(ArcibaService);
  protected readonly abierto = signal(false);
  protected readonly cargando = signal(false);
  protected readonly error = signal('');
  protected readonly datos = signal<TxtFinalVista | null>(null);
  protected readonly tipo = signal<'RP' | 'NC'>('RP');
  protected readonly actual = computed(() => this.datos()?.archivos.find((a) => a.tipo === this.tipo()) ?? null);
  /** Regla de posiciones: una marca cada 10 caracteres, para ubicar los campos del diseño de registro. */
  protected readonly regla = computed(() => {
    const largo = this.actual()?.largo ?? 0;
    let r = '';
    for (let i = 1; i <= largo; i += 10) r += String(i).padEnd(10, i + 10 <= largo ? '·' : ' ');
    return r.slice(0, largo);
  });

  @HostListener('document:keydown.escape')
  protected cerrar() {
    this.abierto.set(false);
  }

  protected async abrir() {
    this.abierto.set(true);
    this.cargando.set(true);
    this.datos.set(null);
    try {
      this.datos.set(await this.s.vistaTxt());
      this.tipo.set('RP');
      this.error.set('');
    } catch (e) {
      this.error.set(explicar(e).join(' '));
    } finally {
      this.cargando.set(false);
    }
  }
}
