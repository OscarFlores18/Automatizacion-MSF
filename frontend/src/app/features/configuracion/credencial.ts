import { Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Alerta } from '../../shared/components/alerta';
import { Api, explicar } from '../../core/services/api';
import { Credencial } from '../../shared/models/modelos';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { ToastService } from '../../core/services/toast.service';

/** Siglas para el ícono de cada sitio. */
const SIGLAS: Record<string, string> = { agip: 'AG', arba: 'AR', arca: 'AC', xubio: 'XU' };

/**
 * Una credencial con la que entra un bot (AGIP, ARBA, ARCA), como fila de una lista.
 * No es un login de la página. La clave queda en el Administrador de credenciales de
 * Windows y la página nunca la vuelve a ver: solo sabe si está cargada.
 */
@Component({
  selector: 'app-credencial',
  imports: [Alerta, ConfirmModal, CuitPipe, FormsModule],
  host: { class: 'block' },
  styles: `
    .cr-fila { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 14px; align-items: center; }
    .cr-sigla { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 12px; background: linear-gradient(135deg, var(--color-marino), var(--color-acento)); color: #fff; font-size: 0.9rem; font-weight: 800; letter-spacing: 0.5px; }
    .cr-sigla.vacia { background: var(--color-panel-alt); color: var(--color-tenue); border: 1px dashed var(--color-borde); }
    .cr-nombre { margin: 0; color: var(--color-texto); font-size: 1rem; font-weight: 700; letter-spacing: 0; text-transform: none; }
    .cr-acciones { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
    .cr-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)) auto; gap: 12px; align-items: end; margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--color-borde); }
    @media (max-width: 640px) {
      .cr-fila { grid-template-columns: auto minmax(0, 1fr); }
      .cr-acciones { grid-column: 1 / -1; justify-content: flex-start; }
      .cr-form { grid-template-columns: minmax(0, 1fr); }
    }
  `,
  template: `
    @let c = credencial();
    <article class="mf-panel" [attr.aria-labelledby]="'t-' + c.sistema">
      <div class="cr-fila">
        <span class="cr-sigla" [class.vacia]="!c.tiene_clave" aria-hidden="true">{{ sigla(c.sistema) }}</span>
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h3 [id]="'t-' + c.sistema" class="cr-nombre">{{ c.nombre }}</h3>
            @if (c.tiene_clave) { <span class="mf-badge mf-badge-ok">Cargada</span> } @else { <span class="mf-badge mf-badge-tenue">Sin cargar</span> }
          </div>
          <p class="mf-sub m-0 mt-0.5">{{ c.uso }}</p>
          @if (c.tiene_clave) {
            <p class="m-0 mt-1 text-sm">
              {{ esNumero(c.usuario) ? (c.etiqueta_usuario === 'CUIT' ? 'CUIT' : 'CUIL') : 'Correo' }}
              <strong [class.mono]="esNumero(c.usuario)">{{ esNumero(c.usuario) ? (c.usuario | cuit) : c.usuario }}</strong>
              <span class="mf-tenue"> · clave guardada</span>
            </p>
          }
        </div>
        <div class="cr-acciones">
          @if (!abierto()) {
            @if (c.tiene_clave) {
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="abrir()">Cambiar</button>
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="confirmarBorrar.set(true)" [attr.aria-label]="'Borrar la credencial de ' + c.nombre">Borrar</button>
            } @else {
              <button type="button" class="mf-btn mf-btn-chico" (click)="abrir()">Cargar</button>
            }
          }
        </div>
      </div>

      @if (abierto()) {
        <form class="cr-form" (ngSubmit)="guardar()" [attr.aria-label]="'Credencial de ' + c.nombre">
          @if (error().length) {
            <div class="col-span-full"><app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /></div>
          }
          <label class="mf-campo"><span>{{ c.etiqueta_usuario }}</span>
            <input class="mf-input" [class.mono]="c.etiqueta_usuario === 'CUIT'" name="usuario" autocomplete="off"
              [attr.inputmode]="c.etiqueta_usuario === 'CUIT' ? 'numeric' : null"
              [placeholder]="c.etiqueta_usuario === 'CUIT' ? '30-12345678-9' : c.sistema === 'xubio' ? 'nombre@empresa.com' : 'nombre@empresa.com o 20-12345678-9'" [(ngModel)]="usuario" required />
          </label>
          <label class="mf-campo"><span>Clave</span>
            <input class="mf-input" name="clave" type="password" autocomplete="new-password" [(ngModel)]="clave" required />
          </label>
          <div class="flex gap-2">
            <button class="mf-btn" [disabled]="guardando()">Guardar</button>
            <button type="button" class="mf-btn mf-btn-suave" (click)="cancelar()">Cancelar</button>
          </div>
        </form>
      }
    </article>

    <app-confirm-modal [(abierto)]="confirmarBorrar" [titulo]="'¿Borrar la credencial de ' + c.nombre + '?'" textoConfirmar="Borrar" [peligro]="true" (confirmado)="borrar()">
      Se borra del Administrador de credenciales de Windows. Los bots no van a poder entrar hasta que la cargues de nuevo.
    </app-confirm-modal>
  `,
})
export class CredencialPanel {
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);
  readonly credencial = input.required<Credencial>();
  readonly cambio = output<Credencial>();
  protected readonly error = signal<string[]>([]);
  protected readonly guardando = signal(false);
  protected readonly abierto = signal(false);
  protected readonly confirmarBorrar = signal(false);
  protected usuario = '';
  protected clave = '';

  protected sigla(sistema: string) {
    return SIGLAS[sistema] ?? sistema.slice(0, 2).toUpperCase();
  }

  protected esNumero(usuario: string | null) {
    return !!usuario && /^\d{11}$/.test(usuario);
  }

  protected abrir() {
    this.error.set([]);
    this.abierto.set(true);
  }

  protected async guardar() {
    this.guardando.set(true);
    try {
      const c = await this.api.put<Credencial>(`credenciales/${this.credencial().sistema}`, { usuario: this.usuario, clave: this.clave });
      this.cambio.emit(c);
      this.usuario = '';
      this.error.set([]);
      this.abierto.set(false);
      this.toast.ok('Credencial guardada', c.nombre);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.clave = '';
      this.guardando.set(false);
    }
  }

  protected cancelar() {
    this.usuario = this.clave = '';
    this.error.set([]);
    this.abierto.set(false);
  }

  protected async borrar() {
    try {
      const c = await this.api.delete<Credencial>(`credenciales/${this.credencial().sistema}`);
      this.cambio.emit(c);
      this.toast.ok('Credencial borrada', c.nombre);
    } catch (e) {
      this.toast.error('No se pudo borrar', explicar(e).join(' '));
    }
  }
}
