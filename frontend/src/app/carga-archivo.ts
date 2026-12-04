import { DatePipe } from '@angular/common';
import { Component, inject, input, output, signal } from '@angular/core';
import { Ayuda } from './ayuda';
import { ToastService } from './toast';

/**
 * Cuadro para cargar un TXT, igual al de ModuloNuevo: vacío es una zona grande para
 * soltar o elegir; con un archivo cargado, el archivo queda adentro y se puede
 * soltar otro encima para reemplazarlo.
 */
@Component({
  selector: 'app-carga-archivo',
  imports: [Ayuda, DatePipe],
  host: { class: 'mf-panel', role: 'group', '[attr.aria-label]': 'titulo()' },
  styles: `
    .con-archivo { align-items: stretch; padding: 12px; gap: 12px; }
    .archivo { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border: 1px solid var(--color-borde); border-radius: 8px; background: #fff; }
    .tipo { flex: none; min-width: 44px; padding: 3px 8px; border-radius: 4px; background: #e0f2fe; color: #075985; font-size: 0.74rem; font-weight: 800; text-align: center; }
    .pie { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
    .ocupada { pointer-events: none; }
  `,
  template: `
    <div>
      <h2 class="m-0 text-lg font-bold">{{ titulo() }}<app-ayuda [texto]="ayuda()" /></h2>
      <p class="mf-sub m-0 mt-1">{{ bajada() }}</p>
    </div>
    <div class="fx-cuerpo">
      @if (subiendo()) {
        <div class="zona mf-zona" aria-live="polite">
          <span class="h-8 w-8 animate-spin rounded-full border-[3px] border-slate-300 border-t-acento" aria-hidden="true"></span>
          <strong class="mf-zona-titulo">Subiendo…</strong>
          <span class="mf-zona-nota">Con archivos grandes puede tardar unos minutos.</span>
        </div>
      } @else if (nombre()) {
        <div class="zona mf-zona con-archivo" [class.encima]="encima()" [class.ocupada]="ocupado()" (dragover)="sobre($event)" (dragleave)="salir($event)" (drop)="soltar($event)">
          <div class="archivo">
            <span class="tipo" aria-hidden="true">TXT</span>
            <span class="min-w-0 flex-1 text-left">
              <strong class="block truncate" [title]="nombre()">{{ nombre() }}</strong>
              <span class="mf-tenue block truncate text-sm">{{ lineas() }} {{ lineas() === 1 ? 'línea' : 'líneas' }} · cargado el {{ cargado() | date: 'dd/MM/yyyy HH:mm' }}</span>
            </span>
            <span class="mf-badge mf-badge-ok">Cargado</span>
          </div>
          <div class="pie">
            <span class="mf-tenue text-sm">Para reemplazarlo, arrastrá otro acá o</span>
            <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="ocupado()" (click)="entrada.click()">Elegir otro TXT</button>
          </div>
        </div>
      } @else {
        <div
          class="zona mf-zona cursor-pointer"
          role="button"
          tabindex="0"
          [attr.aria-label]="'Cargar el TXT de ' + titulo()"
          [attr.aria-disabled]="ocupado()"
          [class.encima]="encima()"
          [class.ocupada]="ocupado()"
          (click)="abrir(entrada)"
          (keydown.enter)="abrir(entrada)"
          (keydown.space)="$event.preventDefault(); abrir(entrada)"
          (dragover)="sobre($event)"
          (dragleave)="salir($event)"
          (drop)="soltar($event)"
        >
          <svg class="mf-zona-icono" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M7 9l5-5 5 5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" /></svg>
          <strong class="mf-zona-titulo">Arrastrá el TXT acá</strong>
          <span class="mf-zona-sub">o hacé clic para elegirlo</span>
          <span class="mf-zona-nota">Solo .txt en formato AGIP · {{ largo() }} caracteres por línea</span>
        </div>
      }
      <input #entrada type="file" accept=".txt,text/plain" hidden [disabled]="ocupado()" (change)="elegir($event)" />
    </div>
  `,
})
export class CargaArchivo {
  private readonly toast = inject(ToastService);
  readonly titulo = input.required<string>();
  readonly bajada = input.required<string>();
  readonly ayuda = input.required<string>();
  readonly largo = input.required<number>();
  /** El archivo ya cargado, si hay. */
  readonly nombre = input<string>();
  readonly cargado = input<string>();
  readonly lineas = input(0);
  readonly ocupado = input(false);
  readonly subiendo = input(false);
  readonly archivo = output<File>();

  protected readonly encima = signal(false);

  protected abrir(entrada: HTMLInputElement): void {
    if (!this.ocupado()) entrada.click();
  }

  protected sobre(evento: DragEvent): void {
    evento.preventDefault();
    if (!this.ocupado() && evento.dataTransfer?.types.includes('Files')) this.encima.set(true);
  }

  /** Pasar por encima del texto o del ícono del mismo cuadro no es salir. */
  protected salir(evento: DragEvent): void {
    if (!(evento.currentTarget as HTMLElement).contains(evento.relatedTarget as Node | null)) this.encima.set(false);
  }

  protected soltar(evento: DragEvent): void {
    evento.preventDefault();
    this.encima.set(false);
    const archivos = Array.from(evento.dataTransfer?.files ?? []);
    if (this.ocupado() || !archivos.length) return;
    if (archivos.length > 1) {
      this.toast.aviso('Soltá un solo archivo', 'Cada cuadro lleva un TXT: uno de percepciones/retenciones y otro de notas de crédito.');
      return;
    }
    this.recibir(archivos[0]);
  }

  protected elegir(evento: Event): void {
    const control = evento.target as HTMLInputElement;
    const archivo = control.files?.[0];
    control.value = ''; // permite volver a elegir el mismo archivo
    if (archivo) this.recibir(archivo);
  }

  private recibir(archivo: File): void {
    if (!/\.txt$/i.test(archivo.name)) {
      this.toast.error('Esto no es un TXT', `«${archivo.name}»: el archivo tiene que ser .txt en formato AGIP.`);
    } else if (!archivo.size) {
      this.toast.error('El archivo está vacío', `«${archivo.name}» no tiene contenido.`);
    } else {
      this.archivo.emit(archivo);
    }
  }
}
