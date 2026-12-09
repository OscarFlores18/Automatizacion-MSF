import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs';
import { SistemaService } from '../services/sistema.service';

/** Cada respuesta de la API dice si el backend está en línea (para el indicador de arriba). */
export const conexionInterceptor: HttpInterceptorFn = (pedido, siguiente) => {
  const sistema = inject(SistemaService);
  return siguiente(pedido).pipe(
    tap({
      next: (e) => {
        if (e instanceof HttpResponse) sistema.marcar(true);
      },
      error: (e: unknown) => {
        if (e instanceof HttpErrorResponse) sistema.marcar(!(e.status === 0 || e.status >= 502));
      },
    }),
  );
};
