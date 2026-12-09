import { Injectable, signal } from '@angular/core';

export interface PasoRecorrido {
  /** Qué se señala: `[data-tour="…"]`. Vacío: presentación en el medio. Sin elemento en pantalla, el paso se saltea. */
  objetivo: string;
  titulo: string;
  texto: string;
  /** Detalle en viñetas, para que el texto no quede en un solo bloque. */
  puntos?: string[];
}

/** El último paso de todas las pantallas: dónde volver a pedir ayuda. */
const AYUDA: PasoRecorrido = {
  objetivo: 'ayuda-recorrido',
  titulo: '¿Te perdiste?',
  texto: 'Tocá este «?» en cualquier pantalla y te la explico de nuevo, paso a paso.',
  puntos: [
    'Los «?» chiquitos al lado de cada dato explican qué es ese dato.',
    'Con las flechas ← → del teclado pasás de paso; con Esc cerrás la ayuda.',
  ],
};

/** El recorrido de cada pantalla (por el primer tramo de la ruta). */
const RECORRIDOS: Record<string, PasoRecorrido[]> = {
  periodos: [
    {
      objetivo: '',
      titulo: 'Períodos',
      texto: 'Cada mes que se presenta en e-ARCIBA es un período. Acá los creás y ves cómo viene cada uno.',
    },
    { objetivo: 'nuevo-periodo', titulo: 'Crear un período', texto: 'Elegí el mes y el año. Viene puesto el último mes cerrado, que es el que se suele presentar.' },
    {
      objetivo: 'lista-periodos',
      titulo: 'Tus períodos',
      texto: 'Tocá un mes para abrirlo. Cada uno dice qué archivos tiene, cuánto da y qué le falta.',
      puntos: ['Cargá también los meses anteriores: ahí se buscan los comprobantes de las notas de crédito.'],
    },
  ],
  periodo: [
    { objetivo: '', titulo: 'El período, paso a paso', texto: 'Son 3 pasos: cargar los archivos, revisar lo que falta y generar los archivos para AGIP.' },
    {
      objetivo: 'cargar',
      titulo: 'Cargá los archivos',
      texto: 'Arrastrá cada archivo a su cuadro o hacé clic para elegirlo. Percepciones y retenciones van en Excel, cada una en su cuadro; las notas de crédito, en el TXT de AGIP.',
      puntos: ['Si algo no se puede leer, te dice qué filas o líneas están mal y no cambia nada de lo cargado.', '¿Qué columnas lleva el Excel? Bajá la plantilla de cada cuadro.', 'Para reemplazar un archivo, soltá el nuevo encima.'],
    },
    { objetivo: 'revisar', titulo: 'Revisá', texto: 'Lo rojo impide generar; lo amarillo es para mirar. Cada botón te lleva a resolverlo.' },
    {
      objetivo: 'generar',
      titulo: 'Procesá',
      texto: 'Revisa los archivos, completa los CUIT y, si no queda nada en rojo, genera el Excel y el TXT.',
      puntos: ['Corre en segundo plano: podés ir a otra pantalla y ver el avance arriba.', 'Un proceso a la vez. Se puede cancelar: lo ya hecho queda guardado.', 'Cada vez que genera queda una copia con fecha y hora.'],
    },
    {
      objetivo: 'notas',
      titulo: 'Notas de crédito',
      texto: 'Las que no encontraron su comprobante las decidís vos: tildalas y elegí «Incluir» o «Excluir».',
    },
  ],
  configuracion: [
    { objetivo: '', titulo: 'Configuración', texto: 'Las cuentas con las que entran los bots. No son para entrar a esta página.' },
    { objetivo: 'secciones-config', titulo: 'Dos secciones', texto: 'Credenciales: las cuentas de cada sitio. AGIP y bots: por qué empresa operan, la pausa y los bots.' },
    {
      objetivo: 'credenciales',
      titulo: 'Credenciales',
      texto: 'Cargá la cuenta de cada sitio con «Cargar». AGIP usa la cuenta miBA: CUIL o correo y contraseña.',
      puntos: ['La clave queda en el Administrador de credenciales de Windows, no en la base.', 'La página no la vuelve a mostrar: para cambiarla, tocá «Cambiar».'],
    },
    { objetivo: 'ajustes', titulo: 'Cómo entran a AGIP', texto: 'La empresa por la que operan los bots (Materiales San Fernando por defecto) y la pausa entre CUIT.' },
    { objetivo: 'bots', titulo: 'Bots', texto: 'Solo leen: prueban el ingreso o consultan e-ARCIBA. No crean, no importan ni presentan nada.' },
  ],
  contribuyentes: [
    { objetivo: '', titulo: 'Contribuyentes', texto: 'Los CUIT que aparecieron en los TXT, con su situación en Ingresos Brutos.' },
    {
      objetivo: 'lista-contribuyentes',
      titulo: 'Verificar un CUIT',
      texto: 'Consultalo en AGIP, tocá «Verificar» y cargá la situación. Se usa en todos los períodos.',
      puntos: [
        'Local: los 10 dígitos de la inscripción.',
        'Local que en AGIP figura como RS: elegí «Local (figura RS en AGIP)» y va el CUIT.',
        'Convenio Multilateral: la app pone el CUIT. Si el número empieza con 900, es convenio.',
        'No inscripto: la app pone ceros.',
      ],
    },
  ],
};

const CLAVE_VISTO = 'arciba-recorrido-visto';

/**
 * El recorrido guiado de cada pantalla. Sale solo la primera vez que se entra a
 * cada una en este navegador; después, con el «?» del encabezado.
 */
@Injectable({ providedIn: 'root' })
export class RecorridoService {
  readonly actual = signal<{ pantalla: string; pasos: PasoRecorrido[]; indice: number } | null>(null);
  private espera: ReturnType<typeof setTimeout> | undefined;

  pantallaDe(url: string): string {
    return url.split(/[/?#]/).filter(Boolean)[0] ?? 'periodos';
  }

  /** Al cambiar de pantalla se cierra el abierto y, si la nueva no se vio, sale el suyo. */
  alNavegar(url: string): void {
    this.cerrar();
    clearTimeout(this.espera);
    const pantalla = this.pantallaDe(url);
    const vistos = this.vistos();
    if (!RECORRIDOS[pantalla] || !vistos || vistos.includes(pantalla)) return;
    // Un momento para que la pantalla termine de dibujarse.
    this.espera = setTimeout(() => {
      if (document.querySelector('dialog[open]')) return;
      try {
        localStorage.setItem(CLAVE_VISTO, [...vistos, pantalla].join(','));
      } catch {
        // Sin almacenamiento (modo privado o lleno): se muestra igual, solo que no se recuerda.
      }
      this.iniciar(pantalla);
    }, 900);
  }

  /** null si no se puede recordar: mejor no abrirlo en cada visita. */
  private vistos(): string[] | null {
    try {
      return (localStorage.getItem(CLAVE_VISTO) ?? '').split(',').filter(Boolean);
    } catch {
      return null;
    }
  }

  iniciar(pantalla: string): void {
    const pasos = this.pasosDe(pantalla);
    if (!pasos.length) return;
    this.actual.set({ pantalla, pasos, indice: 0 });
  }

  siguiente(): void {
    const a = this.actual();
    if (!a) return;
    if (a.indice + 1 >= a.pasos.length) this.terminar();
    else this.actual.set({ ...a, indice: a.indice + 1 });
  }

  anterior(): void {
    const a = this.actual();
    if (a && a.indice > 0) this.actual.set({ ...a, indice: a.indice - 1 });
  }

  /** Terminar o saltar. */
  terminar(): void {
    this.cerrar();
  }

  private cerrar(): void {
    this.actual.set(null);
  }

  /** Los pasos que se pueden mostrar ahora: la presentación, lo que está en pantalla y el «?». */
  private pasosDe(pantalla: string): PasoRecorrido[] {
    return [...(RECORRIDOS[pantalla] ?? []), AYUDA].filter((p) => !p.objetivo || this.elemento(p));
  }

  elemento(p: PasoRecorrido): HTMLElement | null {
    if (!p.objetivo) return null;
    return document.querySelector<HTMLElement>(`[data-tour="${p.objetivo}"]`);
  }
}
