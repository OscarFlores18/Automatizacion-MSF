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
  'nueva-ejecucion': [
    { objetivo: '', titulo: 'Nueva ejecución', texto: 'Desde acá se procesa cada mes de punta a punta. No hace falta crear el período antes.' },
    {
      objetivo: 'archivos',
      titulo: 'Los archivos',
      texto: 'Arrastrá el TXT de SAP a su cuadro (o hacé clic para elegirlo). Las notas de crédito son opcionales.',
      puntos: ['Ves el nombre, el tamaño y cuántas líneas tiene cada uno.', 'Podés reemplazarlo o quitarlo antes de iniciar.'],
    },
    { objetivo: 'periodo', titulo: 'El período', texto: 'Se completa solo con las fechas del archivo. Si no coincide o trae varios meses, te avisa: no decide sola.' },
    { objetivo: 'resumen', titulo: 'Resumen e inicio', texto: 'Revisá qué se va a cargar y tocá «Procesar archivos». Después seguís los pasos: Conciliación, Cálculo, Clasificación, Archivos finales y Aprobación.' },
    { objetivo: '', titulo: 'Después', texto: 'Notas de crédito, Contribuyentes, Validaciones y Hallazgos (debajo de ARCIBA en el menú) muestran el último período procesado.' },
  ],
  conciliacion: [
    { objetivo: '', titulo: 'Conciliación', texto: 'Cada nota de crédito contra su comprobante original. Nunca se cruza por importe.' },
    {
      objetivo: 'notas',
      titulo: 'Estados',
      texto: 'Filtrá por estado o buscá por CUIT o número.',
      puntos: [
        'Conciliado: está el mismo comprobante.',
        'Coincidencia parcial: existe, pero con otra norma o fecha.',
        'No conciliado: el original no está en ningún período cargado.',
        'Requiere revisión: alguien tiene que decidir si va o no en el TXT.',
      ],
    },
  ],
  validaciones: [
    { objetivo: '', titulo: 'Validaciones', texto: 'Los controles que hace el sistema sobre los archivos del período.' },
    { objetivo: 'controles', titulo: 'Cada control', texto: 'Dice qué revisa y qué encontró. «Ver detalle» muestra los primeros casos; el enlace lleva a donde se resuelve.' },
  ],
  automatizacion: [
    { objetivo: '', titulo: 'Automatización', texto: 'El avance de cada ejecución y lo que hace el navegador en AGIP.' },
    { objetivo: 'estado-bots', titulo: 'Estado', texto: 'Si está la cuenta de AGIP, si el navegador está trabajando y en qué etapa va.' },
    { objetivo: 'seguimiento', titulo: 'Seguimiento', texto: 'Cada etapa con su resultado y el registro de lo que se hizo. Si algo falla, frena y lo muestra: no reintenta solo.' },
    { objetivo: 'bots', titulo: 'Bots', texto: 'Solo leen: prueban el ingreso o consultan e-ARCIBA. No importan ni presentan nada.' },
    { objetivo: 'evidencias', titulo: 'Evidencias', texto: 'Las capturas que guardó el navegador. Tocá una para verla grande.' },
  ],
  'debito-credito': [
    { objetivo: '', titulo: 'Débito y Crédito', texto: 'De los papeles de trabajo salen los importes por banco, el asiento de Xubio y las compensaciones de ARCA.' },
    { objetivo: 'dc-manual', titulo: 'Manual', texto: 'Cómo hacer cada parte en Xubio y en ARCA, con los datos del mes para copiar.' },
    { objetivo: 'dc-papeles', titulo: 'Papeles de trabajo', texto: 'Cargá tu Excel acá. El mes se detecta solo y el bot trae el Libro Mayor de Xubio.', puntos: ['Tu Excel no se modifica: se completa una copia.', 'El bot en Xubio solo lee.'] },
    { objetivo: 'dc-mayor', titulo: 'El bot', texto: 'Acá ves qué está haciendo. En ARCA te deja en la pantalla y confirmás vos.' },
    { objetivo: 'dc-listo', titulo: 'Papeles completos', texto: 'Tu Excel con el mes completo, para verlo o descargarlo.' },
    { objetivo: 'dc-asiento', titulo: 'El asiento', texto: 'Qué poner en cada lugar de Xubio. Lo cargás y guardás vos, y después el bot controla que quede en cero.' },
    { objetivo: 'dc-arca', titulo: 'ARCA', texto: 'El importe de cada banco para copiar. Cuando lo confirmás en ARCA, anotalo acá.' },
    { objetivo: 'dc-historial', titulo: 'Meses cargados', texto: 'Para volver a cualquier mes.' },
  ],
  hallazgos: [
    { objetivo: '', titulo: 'Hallazgos', texto: 'Todos los errores y avisos del período, con lo que conviene hacer con cada uno.' },
    { objetivo: 'filtros', titulo: 'Filtros', texto: 'Por gravedad, tipo, archivo o buscando un CUIT o comprobante.', puntos: ['Error: impide generar el TXT.', 'Aviso: para revisar antes de presentar.'] },
    { objetivo: 'excel', titulo: 'Excel', texto: 'Baja todo en una planilla: operaciones, notas de crédito y hallazgos.' },
  ],
  historial: [{ objetivo: '', titulo: 'Historial', texto: 'Cada ejecución completa que se hizo. Abrí una para ver sus archivos, hallazgos, evidencias y el registro.' }],
  configuracion: [
    { objetivo: '', titulo: 'Credenciales', texto: 'Las cuentas con las que entran los bots.' },
    {
      objetivo: 'credenciales',
      titulo: 'Credenciales',
      texto: 'Cargá la cuenta de cada sitio con «Cargar». AGIP usa la cuenta miBA: CUIL o correo y contraseña.',
      puntos: ['La clave queda en el Administrador de credenciales de Windows, no en la base.', 'La página no la vuelve a mostrar: para cambiarla, tocá «Cambiar».'],
    },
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
    return url.split(/[/?#]/).filter(Boolean)[0] ?? 'nueva-ejecucion';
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
