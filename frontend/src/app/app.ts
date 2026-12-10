import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { Api } from './core/services/api';
import { PeriodoActivoService } from './core/services/periodo-activo.service';
import { ProcesoService } from './core/services/proceso.service';
import { RecorridoService } from './core/services/recorrido.service';
import { Sidebar } from './layout/sidebar';
import { Topbar } from './layout/topbar';
import { Recorrido } from './shared/components/recorrido';
import { Toasts } from './shared/components/toasts';

/** El armazón: el encabezado (nombre y pestañas) y la pantalla de la sección elegida. */
@Component({
  selector: 'app-root',
  imports: [Recorrido, RouterOutlet, Sidebar, Toasts, Topbar],
  host: {
    class: 'ly-shell',
    // Un archivo que se suelta fuera de una zona no debe abrirse en el navegador.
    '(dragover)': 'evitar($event)',
    '(drop)': 'evitar($event)',
  },
  template: `
    <header class="ly-header">
      <app-topbar (ayuda)="verRecorrido()" />
      <app-sidebar />
    </header>
    <div #principal class="ly-contenido" (scroll)="medirScroll()">
      <main class="mf-main">
        <router-outlet />
      </main>
    </div>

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
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly recorrido = inject(RecorridoService);
  private readonly periodo = inject(PeriodoActivoService);
  private readonly principal = viewChild.required<ElementRef<HTMLElement>>('principal');
  protected readonly hayScroll = signal(false);

  constructor() {
    void this.api.contarIncompletos();
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (!(e instanceof NavigationEnd)) return;
      this.principal().nativeElement.scrollTop = 0;
      this.recorrido.alNavegar(e.urlAfterRedirects);
    });
    // Al terminar una ejecución cambian los números de la barra lateral.
    inject(ProcesoService).escuchar(() => void this.periodo.refrescar());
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
