import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api, nombrePeriodo } from './api';
import { ProcesoService } from './proceso.service';
import { Recorrido } from './recorrido';
import { RecorridoService } from './recorrido.service';
import { Toasts } from './toast';

@Component({
  selector: 'app-root',
  imports: [Recorrido, RouterOutlet, RouterLink, RouterLinkActive, Toasts],
  styles: `
    .ap-proceso { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; padding: 0 12px; border: 1px solid rgba(255, 255, 255, 0.35); border-radius: 999px; background: rgba(255, 255, 255, 0.12); color: #fff; font-size: 0.8rem; font-weight: 700; text-decoration: none; }
    .ap-proceso:hover { background: rgba(255, 255, 255, 0.22); }
  `,
  // Un archivo que se suelta fuera de una zona no debe abrirse en el navegador.
  host: {
    '(dragover)': 'evitar($event)',
    '(drop)': 'evitar($event)',
  },
  template: `
    <header class="cf-header">
      <div class="cf-header-interior">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <h1 class="m-0 font-extrabold tracking-tight">ARCIBA <span class="cf-version">Materiales San Fernando</span></h1>
          <button type="button" class="cf-ayuda-recorrido" data-tour="ayuda-recorrido" (click)="verRecorrido()" aria-label="Ayuda: cómo se usa esta pantalla" title="Ayuda: te muestro paso a paso cómo se usa esta pantalla">?</button>
        </div>
        <nav class="flex flex-wrap gap-2" aria-label="Secciones">
          <a routerLink="/" class="cf-tab" [class.activo]="enPeriodos()" [attr.aria-current]="enPeriodos() ? 'page' : null">Períodos</a>
          <a routerLink="/contribuyentes" routerLinkActive="activo" ariaCurrentWhenActive="page" class="cf-tab">
            Contribuyentes
            @if (api.incompletos(); as n) { <span class="cf-tab-badge !bg-red-600" [title]="n + ' con datos faltantes'">{{ n }}</span> }
          </a>
          <a routerLink="/configuracion" routerLinkActive="activo" ariaCurrentWhenActive="page" class="cf-tab">Configuración</a>
          @if (proceso.corriendo()) {
            @let p = proceso.actual()!;
            <a class="ap-proceso" [routerLink]="p.periodo === 'general' ? ['/configuracion', 'agip'] : ['/periodo', p.periodo]" role="status" [title]="p.paso">
              <span class="h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true"></span>
              {{ p.periodo === 'general' ? p.titulo : 'Procesando ' + nombre(p.periodo) }} · {{ p.actual }} de {{ p.total }}
            </a>
          }
        </nav>
      </div>
    </header>

    <main #principal class="mf-main" (scroll)="medirScroll()">
      <router-outlet />
      <footer class="mf-pie"><span>ARCIBA · los datos quedan en esta PC</span></footer>
    </main>

    @if (hayScroll()) {
      <button type="button" class="cf-flotante" (click)="subir()" aria-label="Volver arriba" title="Volver arriba">
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
      </button>
    }
    <app-toasts />
    <app-recorrido />
  `,
})
export class App {
  protected readonly api = inject(Api);
  protected readonly proceso = inject(ProcesoService);
  protected readonly nombre = nombrePeriodo;
  private readonly router = inject(Router);
  private readonly recorrido = inject(RecorridoService);
  private readonly principal = viewChild.required<ElementRef<HTMLElement>>('principal');
  protected readonly hayScroll = signal(false);
  /** La pestaña sigue marcada dentro de un período. */
  // Desde la dirección actual: al recargar, la primera navegación puede terminar antes de escucharla.
  protected readonly enPeriodos = signal(this.recorrido.pantallaDe(location.pathname).startsWith('periodo'));

  constructor() {
    void this.api.contarIncompletos();
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (!(e instanceof NavigationEnd)) return;
      this.enPeriodos.set(this.recorrido.pantallaDe(e.urlAfterRedirects).startsWith('periodo'));
      this.principal().nativeElement.scrollTop = 0;
      this.recorrido.alNavegar(e.urlAfterRedirects);
    });
  }

  protected evitar(evento: DragEvent): void {
    // Solo con archivos: arrastrar texto a un campo tiene que seguir funcionando.
    if (evento.dataTransfer?.types.includes('Files')) evento.preventDefault();
  }

  protected verRecorrido(): void {
    this.recorrido.iniciar(this.recorrido.pantallaDe(this.router.url));
  }

  /** Aparece recién después de bajar bastante: no tapa nada mientras se trabaja arriba. */
  protected medirScroll(): void {
    const el = this.principal().nativeElement;
    this.hayScroll.set(el.scrollTop > el.clientHeight * 0.8);
  }

  protected subir(): void {
    this.principal().nativeElement.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
