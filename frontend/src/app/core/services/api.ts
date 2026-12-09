import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Contribuyente, Pagina } from '../../shared/models/modelos';

@Injectable({ providedIn: 'root' })
export class Api {
  private http = inject(HttpClient);
  /** Contribuyentes con datos faltantes: el número de la pestaña. */
  readonly incompletos = signal(0);

  async contarIncompletos(): Promise<void> {
    try {
      this.incompletos.set((await this.get<Pagina<Contribuyente>>('contribuyentes', { filtro: 'incompletos' })).total);
    } catch {
      /* es solo un número de ayuda: el error ya lo muestra la pantalla */
    }
  }

  get<T>(ruta: string, params: Record<string, string | number> = {}): Promise<T> {
    return firstValueFrom(this.http.get<T>(`/api/${ruta}`, { params }));
  }
  post<T>(ruta: string, cuerpo: unknown = null): Promise<T> {
    return firstValueFrom(this.http.post<T>(`/api/${ruta}`, cuerpo));
  }
  put<T>(ruta: string, cuerpo: unknown, params: Record<string, string> = {}): Promise<T> {
    return firstValueFrom(this.http.put<T>(`/api/${ruta}`, cuerpo, { params }));
  }
  delete<T>(ruta: string): Promise<T> {
    return firstValueFrom(this.http.delete<T>(`/api/${ruta}`));
  }
}

/** Mensaje para mostrar, con el detalle por línea si lo hay. */
export function explicar(error: unknown): string[] {
  if (error instanceof HttpErrorResponse) {
    const cuerpo = error.error;
    if (typeof cuerpo?.detail === 'string') return [cuerpo.detail, ...(cuerpo.detalles ?? [])];
    if (error.status === 0 || error.status >= 502) return ['No responde el backend. Fijate que siga abierto (backend\\levantar.ps1).'];
  }
  console.error(error);
  return ['Algo falló. Probá de nuevo y, si sigue, mirá la ventana del backend.'];
}
