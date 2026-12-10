import { Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ConfiguracionService } from '../../core/services/arciba.service';
import { Encabezado } from '../../shared/components/encabezado';
import { Credencial } from '../../shared/models/modelos';

/** Lo que comparten las secciones de Configuración (lo carga el armazón una sola vez). */
export class EstadoConfiguracion {
  readonly credenciales = signal<Credencial[] | null>(null);
}

/** Credenciales: las cuentas con las que entran los bots (lo único que se configura). */
@Component({
  imports: [Encabezado, RouterOutlet],
  providers: [EstadoConfiguracion],
  template: `
    <app-encabezado titulo="Credenciales" bajada="Las cuentas con las que entran los bots. Las claves quedan en el Administrador de credenciales de Windows de esta PC: la página nunca las muestra." />
    <router-outlet />
  `,
})
export class Configuracion {
  private readonly estado = inject(EstadoConfiguracion);
  private readonly config = inject(ConfiguracionService);

  constructor() {
    this.config.credenciales().then((c) => this.estado.credenciales.set(c), () => this.estado.credenciales.set([]));
  }
}
