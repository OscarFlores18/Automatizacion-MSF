import { Component, inject } from '@angular/core';
import { TipoToast, ToastService } from '../../core/services/toast.service';

const CLASE: Record<TipoToast, string> = {
  ok: 'mf-aviso mf-aviso-ok',
  info: 'mf-aviso',
  aviso: 'mf-aviso mf-aviso-alerta',
  error: 'mf-aviso mf-aviso-error',
};

/** El contenedor de las notificaciones: abajo a la derecha, sin tapar el formulario. */
@Component({
  selector: 'app-toasts',
  host: { class: 'pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2' },
  template: `
    @for (t of servicio.lista(); track t.id) {
      <div class="pointer-events-auto flex items-start gap-3 !bg-panel shadow-lg" [class]="clase[t.tipo]"
        [attr.role]="t.tipo === 'error' ? 'alert' : 'status'">
        <div class="min-w-0 flex-1">
          <strong class="block">{{ t.titulo }}</strong>
          @if (t.detalle) { <p class="mf-tenue !mt-0.5 text-sm break-words">{{ t.detalle }}</p> }
        </div>
        <button type="button" class="mf-icono-btn -my-1 -mr-2" (click)="servicio.cerrar(t.id)" aria-label="Cerrar notificación">✕</button>
      </div>
    }
  `,
})
export class Toasts {
  protected readonly servicio = inject(ToastService);
  protected readonly clase = CLASE;
}
