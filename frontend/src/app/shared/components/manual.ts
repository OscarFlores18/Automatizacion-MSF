import { Component, ElementRef, computed, input, signal, viewChild } from '@angular/core';
import { Icono } from './icono';

/** Un dato para cargar en el sitio: con `copiar`, lo que va al portapapeles. */
export interface DatoManual {
  etiqueta: string;
  valor: string;
  copiar?: string;
}
export interface PasoManual {
  /** Lo que va entre *asteriscos* sale en negrita. */
  texto: string;
  datos?: DatoManual[];
}
export interface CapituloManual {
  titulo: string;
  /** Quién lo hace: la app, el bot o la persona. */
  quien: string;
  intro: string;
  sitio?: { nombre: string; url: string };
  pasos: PasoManual[];
  /** Con qué tener cuidado en este capítulo. */
  ojo?: string;
  /** Cómo saber que salió bien. */
  listo?: string;
}

/** El botón con el libro: abre el manual de un proceso, con un capítulo por sitio y los datos del
 *  mes para copiar. Los pasos tildados son solo una ayuda mientras está abierta la pantalla. */
@Component({
  selector: 'app-manual',
  imports: [Icono],
  styles: `
    .mn { width: min(1040px, calc(100vw - 32px)); max-width: none; max-height: none; overflow: hidden; border-radius: 16px; }
    .mn-caja { display: grid; grid-template-columns: 270px minmax(0, 1fr); height: min(720px, calc(100vh - 32px)); }
    .mn-indice { display: flex; flex-direction: column; gap: 4px; padding: 20px 14px; overflow: auto; background: var(--color-marino); color: #fff; }
    .mn-indice h2 { display: flex; align-items: center; gap: 10px; margin: 0 8px 4px; color: #fff; font-size: 1.08rem; font-weight: 800; }
    .mn-indice > p { margin: 0 8px 14px; color: #b8c9e4; font-size: 0.82rem; }
    .mn-indice button { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px; border: 0; border-radius: 10px; background: transparent; color: #dbe7fb; font: inherit; font-size: 0.9rem; font-weight: 600; text-align: left; cursor: pointer; }
    .mn-indice button:hover { background: rgba(255, 255, 255, 0.1); }
    .mn-indice button:focus-visible { outline: 2px solid #8fb3ff; outline-offset: -2px; }
    .mn-indice button[aria-current] { background: #fff; color: var(--color-marino); font-weight: 800; }
    .mn-num { display: grid; flex: none; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: rgba(255, 255, 255, 0.16); font-size: 0.8rem; font-weight: 800; }
    [aria-current] .mn-num { background: var(--color-acento); color: #fff; }
    .mn-num.ok { background: var(--color-ok); color: #fff; }
    .mn-hoja { display: flex; min-width: 0; min-height: 0; flex-direction: column; background: #fff; }
    .mn-cab { display: flex; align-items: flex-start; gap: 12px; padding: 20px 20px 14px 28px; border-bottom: 1px solid var(--color-borde); }
    .mn-cab h3 { margin: 2px 0 4px; color: var(--color-texto); font-size: 1.3rem; font-weight: 800; letter-spacing: -0.01em; text-transform: none; }
    .mn-cab p { margin: 0; color: var(--color-tenue); font-size: 0.92rem; }
    .mn-quien { color: var(--color-acento-texto); font-size: 0.8rem; font-weight: 700; }
    .mn-cuerpo { flex: 1; min-height: 0; padding: 18px 28px 24px; overflow: auto; }
    .mn-cuerpo:focus-visible { outline: 2px solid var(--color-acento); outline-offset: -2px; }
    .mn-sitio { display: inline-flex; margin-bottom: 16px; }
    .mn-pasos { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
    .mn-pasos > li { position: relative; display: grid; grid-template-columns: 30px minmax(0, 1fr); gap: 12px; padding-bottom: 18px; }
    .mn-pasos > li:last-child { padding-bottom: 4px; }
    .mn-pasos > li:not(:last-child)::before { content: ''; position: absolute; top: 32px; bottom: 2px; left: 14px; width: 2px; background: var(--color-borde); }
    .mn-tilde { display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border: 2px solid var(--color-acento); border-radius: 50%; background: #fff; color: var(--color-acento-texto); font: inherit; font-size: 0.85rem; font-weight: 800; cursor: pointer; }
    .mn-tilde:hover { background: var(--color-info-suave); }
    .mn-tilde:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
    .mn-tilde[aria-pressed='true'] { border-color: var(--color-ok); background: var(--color-ok); color: #fff; }
    .mn-texto { margin: 4px 0 0; color: var(--color-texto); font-size: 0.97rem; line-height: 1.5; }
    .hecho .mn-texto { color: var(--color-tenue); }
    .mn-datos { display: grid; grid-template-columns: max-content minmax(0, 1fr); margin: 10px 0 0; border: 1px solid var(--color-borde); border-radius: 10px; overflow: hidden; font-size: 0.9rem; }
    .mn-datos > div { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; min-height: 40px; }
    .mn-datos > div + div { border-top: 1px solid var(--color-borde); }
    .mn-datos dt { align-self: stretch; display: flex; align-items: center; padding: 6px 14px; background: var(--color-panel-alt); color: var(--color-tenue); }
    .mn-datos dd { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; padding: 4px 6px 4px 14px; font-weight: 700; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
    .mn-copiar { display: inline-flex; flex: none; align-items: center; gap: 5px; padding: 5px 10px; border: 0; border-radius: 7px; background: transparent; color: var(--color-acento-texto); font: inherit; font-size: 0.82rem; cursor: pointer; }
    .mn-copiar:hover, .mn-copiar:focus-visible { outline: none; background: var(--color-info-suave); }
    .mn-nota { display: flex; gap: 10px; margin: 18px 0 0; padding: 12px 14px; border: 1px solid var(--color-aviso-borde); border-radius: 10px; background: var(--color-aviso-suave); color: var(--color-aviso-texto); font-size: 0.9rem; }
    .mn-nota.ok { border-color: var(--color-ok-borde); background: var(--color-ok-suave); color: var(--color-ok-texto); }
    .mn-nota app-icono { margin-top: 1px; }
    .mn-pie { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 20px 12px 28px; border-top: 1px solid var(--color-borde); background: #fbfcfd; }
    @media (max-width: 760px) {
      .mn-caja { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
      .mn-indice { flex-direction: row; padding: 8px; }
      .mn-indice h2, .mn-indice > p, .mn-indice button:not([aria-current]) span:last-child { display: none; }
      .mn-indice button { width: auto; padding: 6px 8px; }
      .mn-cab, .mn-cuerpo, .mn-pie { padding-inline: 16px; }
      .mn-datos { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); }
    }
  `,
  template: `
    <button type="button" class="mf-btn mf-btn-suave" (click)="abrir()" aria-haspopup="dialog"><app-icono nombre="libro" [tamano]="18" /> Manual</button>

    <dialog #dialogo class="mf-dialogo mn" [attr.aria-label]="titulo()" (click)="$event.target === dialogo && dialogo.close()">
      @if (actual(); as c) {
        <div class="mn-caja">
          <nav class="mn-indice" aria-label="Capítulos">
            <h2><app-icono nombre="libro" [tamano]="20" /> {{ titulo() }}</h2>
            <p>{{ bajada() }}</p>
            @for (x of capitulos(); track x.titulo; let i = $index) {
              <button type="button" [attr.aria-current]="i === indice() ? 'page' : null" [attr.aria-label]="x.titulo" (click)="ir(i)">
                <span class="mn-num" [class.ok]="completo(i)" aria-hidden="true">{{ completo(i) ? '✓' : i + 1 }}</span><span>{{ x.titulo }}</span></button>
            }
          </nav>
          <div class="mn-hoja">
            <header class="mn-cab">
              <div class="min-w-0 flex-1"><span class="mn-quien">{{ c.quien }}</span><h3>{{ c.titulo }}</h3><p>{{ c.intro }}</p></div>
              <button type="button" class="mf-icono-btn" (click)="dialogo.close()" aria-label="Cerrar el manual" title="Cerrar"><app-icono nombre="cerrar" /></button>
            </header>
            <div #cuerpo class="mn-cuerpo" tabindex="0" role="region" [attr.aria-label]="c.titulo">
              @if (c.sitio; as s) { <a class="mf-btn mf-btn-suave mf-btn-chico mn-sitio" [href]="s.url" target="_blank" rel="noopener noreferrer">Abrir {{ s.nombre }} <app-icono nombre="externo" [tamano]="15" /></a> }
              <ol class="mn-pasos">
                @for (p of c.pasos; track $index; let n = $index) {
                  <li [class.hecho]="hecho(n)">
                    <button type="button" class="mn-tilde" [attr.aria-pressed]="hecho(n)" [attr.aria-label]="'Paso ' + (n + 1) + ': marcar como hecho'" title="Marcar como hecho" (click)="tildar(n)">{{ hecho(n) ? '✓' : n + 1 }}</button>
                    <div class="min-w-0">
                      <p class="mn-texto">@for (t of p.texto.split('*'); track $index) { @if ($odd) {<b>{{ t }}</b>} @else {<ng-container>{{ t }}</ng-container>} }</p>
                      @if (p.datos?.length) {
                        <dl class="mn-datos">
                          @for (d of p.datos; track d.etiqueta) {
                            <div><dt>{{ d.etiqueta }}</dt><dd><span>{{ d.valor }}</span>@if (d.copiar) {
                              <button type="button" class="mn-copiar" (click)="copiar(d)" [attr.aria-label]="'Copiar ' + d.etiqueta"><app-icono [nombre]="copiado() === d.etiqueta ? 'ok' : 'copiar'" [tamano]="14" /> {{ copiado() === d.etiqueta ? 'Copiado' : noCopio() === d.etiqueta ? 'Usá Ctrl+C' : 'Copiar' }}</button> }</dd></div>
                          }
                        </dl>
                      }
                    </div>
                  </li>
                }
              </ol>
              @if (c.ojo) { <p class="mn-nota"><app-icono nombre="hallazgos" [tamano]="18" /> <span>{{ c.ojo }}</span></p> }
              @if (c.listo) { <p class="mn-nota ok"><app-icono nombre="ok" [tamano]="18" /> <span>{{ c.listo }}</span></p> }
            </div>
            <footer class="mn-pie">
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="!indice()" (click)="ir(indice() - 1)">← Anterior</button>
              @if (indice() + 1 < capitulos().length) { <button type="button" class="mf-btn mf-btn-chico" (click)="ir(indice() + 1)">Siguiente →</button> }
              @else { <button type="button" class="mf-btn mf-btn-chico" (click)="dialogo.close()">Cerrar</button> }
            </footer>
          </div>
        </div>
      }
    </dialog>
  `,
})
export class Manual {
  readonly titulo = input.required<string>();
  readonly bajada = input('');
  readonly capitulos = input.required<CapituloManual[]>();
  /** En qué capítulo se abre: el del paso en el que está la persona. */
  readonly inicio = input(0);
  /** Al cambiar (otro mes), se destildan los pasos. */
  readonly clave = input('');

  private readonly dialogo = viewChild.required<ElementRef<HTMLDialogElement>>('dialogo');
  private readonly cuerpo = viewChild<ElementRef<HTMLElement>>('cuerpo');
  protected readonly indice = signal(0);
  protected readonly actual = computed(() => this.capitulos()[this.indice()] ?? this.capitulos()[0]);
  protected readonly copiado = signal('');
  protected readonly noCopio = signal('');
  private readonly hechos = signal<ReadonlySet<string>>(new Set());

  protected abrir(): void {
    this.ir(Math.min(this.inicio(), this.capitulos().length - 1));
    this.dialogo().nativeElement.showModal();
  }

  protected ir(i: number): void {
    this.indice.set(i);
    this.copiado.set('');
    this.noCopio.set('');
    this.cuerpo()?.nativeElement.scrollTo(0, 0);
  }

  private id(capitulo: number, paso: number): string {
    return `${this.clave()}|${capitulo}|${paso}`;
  }

  protected hecho(paso: number): boolean {
    return this.hechos().has(this.id(this.indice(), paso));
  }

  protected completo(capitulo: number): boolean {
    return this.capitulos()[capitulo].pasos.every((_, n) => this.hechos().has(this.id(capitulo, n)));
  }

  protected tildar(paso: number): void {
    const id = this.id(this.indice(), paso);
    this.hechos.update((h) => {
      const nuevos = new Set(h);
      if (!nuevos.delete(id)) nuevos.add(id);
      return nuevos;
    });
  }

  protected async copiar(d: DatoManual): Promise<void> {
    let listo = false;
    try {
      await navigator.clipboard.writeText(d.copiar!);
      listo = true;
    } catch {
      listo = this.copiarALaAntigua(d.copiar!);
    }
    this.copiado.set(listo ? d.etiqueta : '');
    this.noCopio.set(listo ? '' : d.etiqueta);
  }

  /** Si el navegador no deja usar el portapapeles. Va adentro del diálogo: afuera nada recibe el foco. */
  private copiarALaAntigua(texto: string): boolean {
    const antes = document.activeElement as HTMLElement | null;
    const campo = document.createElement('textarea');
    campo.value = texto;
    campo.style.cssText = 'position:fixed;opacity:0';
    this.dialogo().nativeElement.append(campo);
    campo.select();
    const listo = document.execCommand('copy');
    campo.remove();
    antes?.focus();
    return listo;
  }
}
