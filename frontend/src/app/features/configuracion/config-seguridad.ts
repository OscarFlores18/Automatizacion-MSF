import { Component } from '@angular/core';
import { Icono } from '../../shared/components/icono';

interface Regla {
  titulo: string;
  texto: string;
  estado: 'si' | 'no';
}

const REGLAS: Regla[] = [
  { titulo: 'Leer en AGIP y e-ARCIBA', texto: 'Entrar con la cuenta miBA, elegir la empresa y leer el estado y los totales de las DDJJ.', estado: 'si' },
  { titulo: 'Importar el TXT en e-ARCIBA', texto: 'Crea un borrador de DDJJ. Todavía no está habilitado: necesita tu autorización explícita.', estado: 'no' },
  { titulo: 'Presentar, confirmar o enviar la DDJJ', texto: 'Nunca. Lo hace siempre una persona, a mano. Si el bot ve uno de esos botones, no lo toca.', estado: 'no' },
  { titulo: 'Reintentar solo si algo falla', texto: 'No. Muestra el error y frena para que lo revises.', estado: 'no' },
  { titulo: 'Tocar los datos de SAP', texto: 'No. Los clientes mal cargados se bajan en una planilla para corregirlos en SAP.', estado: 'no' },
];

/** Configuración › Permisos y seguridad: lo que el sistema puede y no puede hacer. Solo lectura. */
@Component({
  imports: [Icono],
  styles: `
    .sg-lista { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
    .sg-lista li { display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: 2px 12px; padding: 12px 0; border-bottom: 1px solid var(--color-borde); }
    .sg-lista li:last-child { border-bottom: 0; }
    .sg-icono { display: grid; grid-row: span 2; place-items: center; width: 32px; height: 32px; border-radius: 8px; }
    .sg-icono.si { background: var(--color-ok-suave); color: var(--color-ok-texto); }
    .sg-icono.no { background: var(--color-error-suave); color: var(--color-error-texto); }
    .sg-lista strong { font-size: 0.92rem; }
    .sg-lista p { margin: 0; color: var(--color-tenue); font-size: 0.82rem; }
  `,
  template: `
    <section class="mf-panel flex flex-col gap-3" aria-labelledby="t-seg">
      <div>
        <h2 id="t-seg" class="m-0 text-lg font-bold">Permisos y seguridad</h2>
        <p class="mf-sub m-0 mt-1">Qué puede hacer el sistema por su cuenta. Estas reglas están fijas en el programa: no se cambian desde acá.</p>
      </div>
      <ul class="sg-lista">
        @for (r of reglas; track r.titulo) {
          <li>
            <span class="sg-icono" [class]="'sg-icono ' + r.estado" aria-hidden="true"><app-icono [nombre]="r.estado === 'si' ? 'ok' : 'cerrar'" [tamano]="16" /></span>
            <strong>{{ r.estado === 'si' ? 'Puede: ' : 'No puede: ' }}{{ r.titulo }}</strong>
            <p>{{ r.texto }}</p>
          </li>
        }
      </ul>
      <div class="mf-aviso flex items-start gap-2 text-sm">
        <app-icono nombre="candado" [tamano]="16" />
        <span>Las contraseñas se guardan en el llavero de Windows de esta PC. Nunca se muestran, ni en pantalla ni en los registros.</span>
      </div>
    </section>
  `,
})
export class ConfigSeguridad {
  protected readonly reglas = REGLAS;
}
