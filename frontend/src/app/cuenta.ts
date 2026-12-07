import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Alerta } from './alerta';
import { Api, explicar } from './api';
import { CuitPipe } from './cuit.pipe';
import { ToastService } from './toast';

/**
 * Panel con los datos con los que se entra a AGIP (CUIT y clave fiscal), debajo
 * de «Nuevo período». No es un login de la página: los usa el bot para entrar a
 * e-ARCIBA. La clave queda en el Administrador de credenciales de Windows y la
 * página nunca la vuelve a ver.
 */
@Component({
  selector: 'app-cuenta-agip',
  imports: [Alerta, CuitPipe, FormsModule],
  template: `
    <form class="mf-panel flex flex-col gap-3" aria-labelledby="t-cuenta" data-tour="cuenta-agip" (ngSubmit)="guardar()">
      <div>
        <div class="flex items-center justify-between gap-2">
          <h2 id="t-cuenta" class="m-0 text-lg font-bold">Cuenta de AGIP</h2>
          @if (api.cuenta(); as c) {
            @if (c.tiene_clave) { <span class="mf-badge mf-badge-ok">Cargada</span> } @else { <span class="mf-badge mf-badge-aviso">Sin cargar</span> }
          }
        </div>
        <p class="mf-sub m-0 mt-1">Con estos datos el bot entra a e-ARCIBA por vos.</p>
      </div>

      @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

      @if (api.cuenta()?.tiene_clave && !cambiando()) {
        <div class="flex items-center justify-between gap-2">
          <span class="text-sm">CUIT <strong class="mono">{{ api.cuenta()!.cuit | cuit }}</strong></span>
          <span class="flex gap-2">
            <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="cambiando.set(true)">Cambiar</button>
            <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="borrar()" aria-label="Borrar los datos de AGIP">Borrar</button>
          </span>
        </div>
      } @else {
        <label class="mf-campo"><span>CUIT</span>
          <input class="mf-input mono" name="cuit" inputmode="numeric" autocomplete="username" placeholder="30-12345678-9" [(ngModel)]="cuit" required />
        </label>
        <label class="mf-campo"><span>Clave fiscal</span>
          <input class="mf-input" name="clave" type="password" autocomplete="current-password" [(ngModel)]="clave" required />
        </label>
        <div class="flex gap-2">
          <button class="mf-btn w-full" [disabled]="guardando()">Guardar cuenta</button>
          @if (cambiando()) {
            <button type="button" class="mf-btn mf-btn-suave" (click)="cancelar()">Cancelar</button>
          }
        </div>
        <p class="mf-sub m-0">Queda en el Administrador de credenciales de Windows de esta PC. La página no vuelve a mostrar la clave.</p>
      }
    </form>
  `,
})
export class CuentaAgip {
  protected readonly api = inject(Api);
  private readonly toast = inject(ToastService);
  protected readonly error = signal<string[]>([]);
  protected readonly guardando = signal(false);
  protected readonly cambiando = signal(false);
  protected cuit = '';
  protected clave = '';

  constructor() {
    void this.api.verCuenta();
  }

  protected async guardar() {
    this.guardando.set(true);
    try {
      this.api.cuenta.set(await this.api.put('cuenta', { cuit: this.cuit, clave: this.clave }));
      this.cuit = '';
      this.error.set([]);
      this.cambiando.set(false);
      this.toast.ok('Cuenta de AGIP guardada');
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.clave = '';
      this.guardando.set(false);
    }
  }

  protected cancelar() {
    this.cuit = this.clave = '';
    this.error.set([]);
    this.cambiando.set(false);
  }

  protected async borrar() {
    try {
      this.api.cuenta.set(await this.api.delete('cuenta'));
      this.toast.ok('Datos de AGIP borrados');
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
