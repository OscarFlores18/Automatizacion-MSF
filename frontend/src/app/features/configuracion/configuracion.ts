import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ConfiguracionService } from '../../core/services/arciba.service';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { Credencial } from '../../shared/models/modelos';

/** Lo que comparten las secciones de Configuración (lo carga el armazón una sola vez). */
export class EstadoConfiguracion {
  readonly credenciales = signal<Credencial[] | null>(null);
}

/** Configuración: un menú a la izquierda y cada sección en su propia página. */
@Component({
  imports: [Encabezado, Icono, RouterLink, RouterLinkActive, RouterOutlet],
  providers: [EstadoConfiguracion],
  styles: `
    .cg-marco { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 20px; align-items: start; }
    .cg-menu { position: sticky; top: 0; display: flex; flex-direction: column; gap: 4px; padding: 8px; }
    .cg-item { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 8px; color: var(--color-texto); text-decoration: none; }
    .cg-item:hover { background: var(--color-panel-alt); }
    .cg-item.activo { background: var(--color-info-suave); box-shadow: inset 3px 0 0 var(--color-acento); }
    .cg-icono { display: grid; flex: none; place-items: center; width: 32px; height: 32px; border-radius: 8px; background: var(--color-panel-alt); color: var(--color-marino); }
    .cg-item.activo .cg-icono { background: var(--color-acento); color: #fff; }
    .cg-texto { display: flex; min-width: 0; flex-direction: column; }
    .cg-texto strong { font-size: 0.9rem; }
    .cg-texto span { overflow: hidden; color: var(--color-tenue); font-size: 0.75rem; text-overflow: ellipsis; white-space: nowrap; }
    @media (max-width: 860px) {
      .cg-marco { grid-template-columns: minmax(0, 1fr); }
      .cg-menu { position: static; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  `,
  template: `
    <app-encabezado titulo="Configuración" bajada="Las cuentas con las que entran los bots, cómo se comportan y lo que tienen permitido." />

    <div class="cg-marco">
      <nav class="mf-panel cg-menu" aria-label="Secciones de configuración" data-tour="secciones-config">
        @for (s of secciones(); track s.ruta) {
          <a class="cg-item" [routerLink]="s.ruta" routerLinkActive="activo" ariaCurrentWhenActive="page">
            <span class="cg-icono" aria-hidden="true"><app-icono [nombre]="s.icono" /></span>
            <span class="cg-texto"><strong>{{ s.nombre }}</strong><span>{{ s.detalle }}</span></span>
          </a>
        }
      </nav>
      <div class="min-w-0"><router-outlet /></div>
    </div>
  `,
})
export class Configuracion {
  private readonly estado = inject(EstadoConfiguracion);
  private readonly config = inject(ConfiguracionService);

  protected readonly secciones = computed(() => {
    const lista = this.estado.credenciales();
    const cred = lista ? `${lista.filter((c) => c.tiene_clave).length} de ${lista.length} cargadas` : 'Cargando…';
    return [
      { ruta: 'credenciales', nombre: 'Credenciales', icono: 'llave', detalle: cred },
      { ruta: 'automatizacion', nombre: 'Automatización', icono: 'automatizacion', detalle: 'Empresa, pausa y comparación' },
      { ruta: 'navegador', nombre: 'Navegador', icono: 'navegador', detalle: 'Visible u oculto' },
      { ruta: 'seguridad', nombre: 'Permisos y seguridad', icono: 'escudo', detalle: 'Qué puede hacer el sistema' },
    ];
  });

  constructor() {
    this.config.credenciales().then((c) => this.estado.credenciales.set(c), () => this.estado.credenciales.set([]));
  }
}
