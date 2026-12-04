import { Component, computed, input, output } from '@angular/core';

@Component({
  selector: 'app-paginador',
  template: `
    @if (paginas() > 1) {
      <div class="mt-3 flex items-center gap-3">
        <button class="btn" [disabled]="pagina() <= 1" (click)="cambiar.emit(pagina() - 1)">Anterior</button>
        <span>Página {{ pagina() }} de {{ paginas() }}</span>
        <button class="btn" [disabled]="pagina() >= paginas()" (click)="cambiar.emit(pagina() + 1)">Siguiente</button>
      </div>
    }
  `,
})
export class Paginador {
  total = input.required<number>();
  porPagina = input.required<number>();
  pagina = input.required<number>();
  cambiar = output<number>();
  paginas = computed(() => Math.ceil(this.total() / this.porPagina()));
}
