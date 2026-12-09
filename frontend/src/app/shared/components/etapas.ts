import { Component, input } from '@angular/core';
import { Etapa } from '../models/modelos';

const TEXTOS: Record<Etapa['estado'], string> = {
  pendiente: 'Pendiente',
  corriendo: 'En curso',
  ok: 'Completado',
  aviso: 'Con avisos',
  error: 'Con error',
  omitida: 'Omitida',
  bloqueada: 'Detenida',
};

/** El seguimiento de una ejecución: una fila por etapa, con su estado y lo que encontró. */
@Component({
  selector: 'app-etapas',
  styles: `
    .et-lista { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
    .et-fila { position: relative; display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; gap: 2px 12px; padding: 0 0 14px; }
    .et-fila:last-child { padding-bottom: 0; }
    .et-fila:not(:last-child)::before { content: ''; position: absolute; left: 13px; top: 28px; bottom: 0; width: 2px; background: var(--color-borde); }
    .et-fila[data-estado='ok']:not(:last-child)::before { background: var(--color-ok-borde); }
    .et-punto { display: grid; place-items: center; width: 28px; height: 28px; border: 2px solid var(--color-borde); border-radius: 50%; background: #fff; color: var(--color-tenue); font-size: 0.78rem; font-weight: 800; }
    .et-punto svg { width: 15px; height: 15px; }
    [data-estado='ok'] .et-punto { border-color: var(--color-ok); background: var(--color-ok); color: #fff; }
    [data-estado='aviso'] .et-punto { border-color: var(--color-aviso); background: var(--color-aviso-suave); color: var(--color-aviso-texto); }
    [data-estado='error'] .et-punto { border-color: var(--color-error); background: var(--color-error-suave); color: var(--color-error-texto); }
    [data-estado='bloqueada'] .et-punto { border-color: var(--color-aviso); color: var(--color-aviso-texto); }
    [data-estado='corriendo'] .et-punto { border-color: var(--color-acento); color: var(--color-acento); }
    [data-estado='corriendo'] .et-punto span { width: 12px; height: 12px; border: 2px solid currentColor; border-top-color: transparent; border-radius: 50%; animation: et-giro 0.8s linear infinite; }
    [data-estado='omitida'] .et-nombre, [data-estado='pendiente'] .et-nombre { color: var(--color-tenue); }
    .et-nombre { align-self: center; font-weight: 700; font-size: 0.92rem; }
    .et-estado { align-self: center; }
    .et-detalle { grid-column: 2 / 4; margin: 0; color: var(--color-tenue); font-size: 0.8rem; }
    [data-estado='aviso'] .et-detalle, [data-estado='bloqueada'] .et-detalle { color: var(--color-aviso-texto); }
    [data-estado='error'] .et-detalle { color: var(--color-error-texto); }
    @keyframes et-giro { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { [data-estado='corriendo'] .et-punto span { animation: none; } }
  `,
  template: `
    <ol class="et-lista" aria-label="Etapas de la ejecución">
      @for (e of etapas(); track e.nombre; let i = $index) {
        <li class="et-fila" [attr.data-estado]="e.estado" [attr.aria-current]="e.estado === 'corriendo' ? 'step' : null">
          <span class="et-punto" aria-hidden="true">
            @switch (e.estado) {
              @case ('ok') { <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> }
              @case ('error') { <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M7 7l10 10M17 7L7 17" /></svg> }
              @case ('aviso') { ! }
              @case ('bloqueada') { <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="11" width="12" height="9" rx="2" /><path d="M9 11V8a3 3 0 0 1 6 0v3" /></svg> }
              @case ('corriendo') { <span></span> }
              @case ('omitida') { – }
              @default { {{ i + 1 }} }
            }
          </span>
          <span class="et-nombre">{{ e.nombre }}</span>
          <span class="et-estado"><span [class]="'mf-badge ' + clase(e.estado)">{{ texto(e.estado) }}</span></span>
          @if (e.detalle) { <p class="et-detalle">{{ e.detalle }}</p> }
        </li>
      }
    </ol>
  `,
})
export class Etapas {
  readonly etapas = input.required<Etapa[]>();

  protected texto(estado: Etapa['estado']) {
    return TEXTOS[estado];
  }

  protected clase(estado: Etapa['estado']) {
    return (
      { ok: 'mf-badge-ok', aviso: 'mf-badge-aviso', bloqueada: 'mf-badge-aviso', error: 'mf-badge-error', corriendo: 'mf-badge-acento' }[
        estado as string
      ] ?? 'mf-badge-tenue'
    );
  }
}
