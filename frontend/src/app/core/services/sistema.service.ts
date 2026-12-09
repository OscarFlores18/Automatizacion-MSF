import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** Si el backend (el motor de esta PC) responde. Lo marca el interceptor en cada pedido. */
@Injectable({ providedIn: 'root' })
export class SistemaService {
  private readonly http = inject(HttpClient);
  readonly enLinea = signal<boolean | null>(null);

  constructor() {
    void this.comprobar();
    setInterval(() => void this.comprobar(), 30000);
  }

  marcar(enLinea: boolean): void {
    if (this.enLinea() !== enLinea) this.enLinea.set(enLinea);
  }

  async comprobar(): Promise<void> {
    try {
      await firstValueFrom(this.http.get('/api/salud'));
    } catch {
      // El interceptor ya lo marcó sin conexión.
    }
  }
}
