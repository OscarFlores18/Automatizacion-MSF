import { Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ConfiguracionService } from '../core/services/arciba.service';
import { PeriodoActivoService } from '../core/services/periodo-activo.service';
import { ProcesoService } from '../core/services/proceso.service';
import { SistemaService } from '../core/services/sistema.service';
import { Icono } from '../shared/components/icono';
import { nombrePeriodo } from '../shared/models/modelos';

/** Barra superior: el período en uso, el estado del sistema, la ayuda y el usuario. */
@Component({
  selector: 'app-topbar',
  imports: [FormsModule, Icono, RouterLink],
  styles: `
    :host { display: flex; align-items: center; gap: 16px; height: 60px; padding: 0 clamp(12px, 2.5vw, 28px); border-bottom: 1px solid var(--color-borde); background: #fff; }
    .tb-periodo { display: flex; align-items: center; gap: 8px; }
    .tb-periodo label { color: var(--color-tenue); font-size: 0.78rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
    .tb-periodo select { min-height: 34px; padding: 4px 30px 4px 10px; font-weight: 700; }
    .tb-estado { display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border: 1px solid var(--color-borde); border-radius: 999px; color: var(--color-texto); font-size: 0.82rem; font-weight: 600; text-decoration: none; white-space: nowrap; }
    a.tb-estado:hover { border-color: var(--color-acento); }
    .tb-estado .giro { width: 11px; height: 11px; border: 2px solid var(--color-info-borde); border-top-color: var(--color-acento); border-radius: 50%; animation: tb-giro 0.9s linear infinite; }
    .tb-derecha { display: flex; align-items: center; gap: 10px; margin-left: auto; }
    .tb-icono { display: grid; place-items: center; width: 34px; height: 34px; border: 1px solid var(--color-borde); border-radius: 8px; background: #fff; color: var(--color-tenue); cursor: pointer; }
    .tb-icono:hover { border-color: var(--color-acento); color: var(--color-acento); }
    .tb-usuario { display: flex; align-items: center; gap: 10px; padding: 4px 10px 4px 4px; border-radius: 10px; color: var(--color-texto); text-decoration: none; }
    .tb-usuario:hover { background: var(--color-panel-alt); }
    .tb-avatar { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--color-marino); color: #fff; font-size: 0.75rem; font-weight: 800; }
    .tb-usuario strong { display: block; font-size: 0.85rem; line-height: 1.2; }
    .tb-usuario small { display: block; color: var(--color-tenue); font-size: 0.75rem; }
    @keyframes tb-giro { to { transform: rotate(360deg); } }
    @media (max-width: 1100px) { .tb-usuario div { display: none; } }
    @media (max-width: 700px) { .tb-periodo label, .tb-estado span.texto { display: none; } }
  `,
  template: `
    <div class="tb-periodo" data-tour="periodo-activo">
      <label for="tb-periodo">Período</label>
      @if (periodo.lista()?.length) {
        <select id="tb-periodo" class="mf-select" [ngModel]="periodo.id()" (ngModelChange)="periodo.elegir($event)" title="El período con el que estás trabajando">
          @for (p of periodo.lista(); track p.id) { <option [value]="p.id">{{ nombre(p.id) }}</option> }
        </select>
      } @else if (periodo.lista()) {
        <span class="mf-tenue text-sm">Ninguno todavía</span>
      } @else {
        <span class="sk" style="width: 130px; height: 30px"></span>
      }
    </div>

    @if (proceso.corriendo()) {
      <a class="tb-estado" routerLink="/automatizacion" role="status" [title]="proceso.actual()!.paso">
        <span class="giro" aria-hidden="true"></span>
        <span class="texto">{{ ejecutando() }}</span>
      </a>
    } @else {
      <span class="tb-estado" role="status">
        <span class="pg-punto" [attr.data-estado]="sistema.enLinea() === false ? 'error' : sistema.enLinea() ? 'ok' : ''"></span>
        <span class="texto">{{ sistema.enLinea() === false ? 'Sin conexión con el motor' : sistema.enLinea() ? 'Sistema en línea' : 'Conectando…' }}</span>
      </span>
    }

    <div class="tb-derecha">
      <button type="button" class="tb-icono" data-tour="ayuda-recorrido" (click)="ayuda.emit()" aria-label="Ayuda: cómo se usa esta pantalla" title="Ayuda: cómo se usa esta pantalla">
        <app-icono nombre="ayuda" />
      </button>
      <a class="tb-usuario" routerLink="/configuracion" title="Configuración de la cuenta y los bots">
        <span class="tb-avatar" aria-hidden="true">MSF</span>
        <div>
          <strong>Materiales San Fernando</strong>
          <small>{{ cuenta() }}</small>
        </div>
      </a>
    </div>
  `,
})
export class Topbar {
  protected readonly periodo = inject(PeriodoActivoService);
  protected readonly proceso = inject(ProcesoService);
  protected readonly sistema = inject(SistemaService);
  private readonly config = inject(ConfiguracionService);
  readonly ayuda = output<void>();
  protected readonly nombre = nombrePeriodo;
  private readonly agip = signal<boolean | null>(null);

  protected readonly cuenta = computed(() =>
    this.agip() === null ? 'Cuenta de AGIP…' : this.agip() ? 'Cuenta de AGIP cargada' : 'Falta la cuenta de AGIP',
  );
  protected readonly ejecutando = computed(() => {
    const p = this.proceso.actual()!;
    const etapa = p.total ? ` · ${p.actual} de ${p.total}` : '';
    return p.periodo === 'general' ? `${p.titulo}${etapa}` : `Ejecutando ${nombrePeriodo(p.periodo)}${etapa}`;
  });

  constructor() {
    this.refrescarCuenta();
  }

  refrescarCuenta(): void {
    this.config.credenciales().then(
      (c) => this.agip.set(!!c.find((x) => x.sistema === 'agip')?.tiene_clave),
      () => {},
    );
  }
}
