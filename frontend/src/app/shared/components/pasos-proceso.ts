import { DatePipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { LineaRegistro, Proceso } from '../models/modelos';
import { Icono } from './icono';

interface Paso {
  nombre: string;
  hora: string;
  notas: LineaRegistro[];
  estado: 'ok' | 'corriendo' | 'aviso' | 'error';
}

/** Lo que el proceso anota para sí mismo y a la persona no le dice nada nuevo. */
const SOBRA = /^(Empieza: |Terminado\.$|Terminado con pendientes\.$)/;

/** El registro de un proceso contado como una lista de pasos, con lo que pasó en cada uno. */
@Component({
  selector: 'app-pasos-proceso',
  imports: [DatePipe, Icono],
  styles: `
    ol { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
    .pp { position: relative; display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; gap: 2px 10px; padding-bottom: 12px; }
    .pp:last-child { padding-bottom: 0; }
    .pp:not(:last-child)::before { content: ''; position: absolute; top: 24px; bottom: 0; left: 11px; width: 2px; background: var(--color-borde); }
    .pp-punto { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--color-ok); color: #fff; font-size: 0.8rem; font-weight: 800; }
    [data-estado='aviso'] .pp-punto { background: var(--color-aviso); }
    [data-estado='error'] .pp-punto { background: var(--color-error); }
    [data-estado='corriendo'] .pp-punto { background: var(--color-info-suave); color: var(--color-acento); }
    .pp-giro { width: 12px; height: 12px; border: 2px solid currentColor; border-top-color: transparent; border-radius: 50%; animation: pp-giro 0.9s linear infinite; }
    .pp-nombre { align-self: center; font-size: 0.88rem; font-weight: 600; overflow-wrap: anywhere; }
    time { align-self: center; color: var(--color-tenue); font-size: 0.75rem; font-variant-numeric: tabular-nums; }
    .pp-notas { grid-column: 2 / 4; display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; color: var(--color-tenue); font-size: 0.82rem; overflow-wrap: anywhere; }
    .pp-notas [data-nivel='aviso'] { color: var(--color-aviso-texto); }
    .pp-notas [data-nivel='error'] { color: var(--color-error-texto); font-weight: 600; }
    @keyframes pp-giro { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .pp-giro { animation-duration: 3s; } }
  `,
  template: `
    <ol>
      @for (p of pasos(); track $index) {
        <li class="pp" [attr.data-estado]="p.estado">
          <span class="pp-punto" aria-hidden="true">
            @switch (p.estado) {
              @case ('corriendo') { <span class="pp-giro"></span> }
              @case ('ok') { <app-icono nombre="ok" [tamano]="14" [trazo]="3" /> }
              @default { ! }
            }
          </span>
          <span class="pp-nombre">{{ p.nombre }}</span>
          <time [attr.datetime]="p.hora">{{ p.hora | date: 'HH:mm' }}</time>
          @if (p.notas.length) {
            <ul class="pp-notas">@for (n of p.notas; track $index) { <li [attr.data-nivel]="n.nivel">{{ n.texto }}</li> }</ul>
          }
        </li>
      }
    </ol>
  `,
})
export class PasosProceso {
  readonly proceso = input.required<Proceso>();

  protected readonly pasos = computed<Paso[]>(() => {
    const p = this.proceso();
    const pasos: Paso[] = [];
    for (const l of p.registro) {
      if (SOBRA.test(l.texto)) continue;
      if (l.nivel === 'paso') {
        // «Buscar cada CUIT: 3 de 20 · …» se repite por cada CUIT: es un solo paso que avanza.
        const base = l.texto.split(': ')[0];
        if (pasos.at(-1)?.nombre.split(': ')[0] === base) pasos.at(-1)!.nombre = l.texto;
        else pasos.push({ nombre: l.texto, hora: l.hora, notas: [], estado: 'ok' });
        continue;
      }
      // Los procesos viejos no marcaban los pasos: queda todo junto.
      if (!pasos.length) pasos.push({ nombre: 'Lo que hizo', hora: l.hora, notas: [], estado: 'ok' });
      pasos.at(-1)!.notas.push(l);
    }
    for (const x of pasos) {
      if (x.notas.some((n) => n.nivel === 'error')) x.estado = 'error';
      else if (x.notas.some((n) => n.nivel === 'aviso')) x.estado = 'aviso';
    }
    const ultimo = pasos.at(-1);
    if (ultimo && p.estado === 'corriendo') ultimo.estado = 'corriendo';
    return pasos;
  });
}
