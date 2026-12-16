import { CapituloManual, DatoManual } from './components/manual';

/** Lo que cambia entre un mes y otro. Los nombres salen de lo generado o, si falta, de lo elegido en la página. */
export interface DatosManualArba {
  /** AAAAMMQ, como en el nombre del lote. */
  periodo: string;
  periodo_nombre: string;
  /** El ZIP que se sube; vacío si todavía no se generó. */
  zip: string;
  /** Cómo empieza el nombre del ZIP, para cuando todavía no se generó. */
  nombre: string;
  lineas?: number;
  total?: string;
}

const ARBA = { nombre: 'ARBA', url: 'https://www.arba.gov.ar/' };
const plata = (t: string) => Number(t).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const archivo = (d: DatosManualArba): DatoManual[] =>
  d.zip ? [{ etiqueta: 'Archivo', valor: d.zip, copiar: d.zip }] : [{ etiqueta: 'Nombre', valor: `${d.nombre}… (falta generarlo)` }];

const control = (d: DatosManualArba, que: string): DatoManual[] => [
  ...(d.lineas ? [{ etiqueta: 'Líneas', valor: d.lineas.toLocaleString('es-AR') }] : []),
  ...(d.total ? [{ etiqueta: que, valor: plata(d.total) }] : []),
];

const periodo = (d: DatosManualArba): DatoManual[] => {
  const anio = d.periodo.slice(0, 4);
  return [{ etiqueta: 'Año', valor: anio, copiar: anio }, { etiqueta: 'Mes', valor: String(+d.periodo.slice(4, 6)) }];
};

/** El pago se arma siempre en la Presentación Web, también para las retenciones. */
const pago = (actividad: string, camino: string): CapituloManual => ({
  titulo: 'Generar el pago',
  quien: 'Lo hacés vos',
  intro: 'La boleta de lo que se declaró.',
  sitio: ARBA,
  pasos: [
    { texto: camino },
    {
      texto: 'Buscá la declaración por *número de comprobante*, o por *período y actividad*, y tocá *Consultar*:',
      datos: [{ etiqueta: 'Impuesto', valor: 'sobre los Ingresos Brutos' }, { etiqueta: 'Actividad', valor: actividad }],
    },
    { texto: 'Poné la *fecha de pago*. Si ya venció, ARBA acepta como mucho el día siguiente.' },
    { texto: 'Elegí *Pago Electrónico* y tocá *Liquidar*. La liquidación en PDF puede no aparecer: depende del importe.' },
  ],
  ojo: 'Antes de liquidar, fijate que el total sea el mismo que declaraste.',
});

/** Retenciones, actividad 6, por quincena: aplicación de Comprobantes de Retención (A-122R). */
export function manualRetenciones(d: DatosManualArba): CapituloManual[] {
  const quincena = d.periodo.slice(6);
  return [
    {
      titulo: 'Preparar el archivo',
      quien: 'En esta app',
      intro: `El ZIP de la ${d.periodo_nombre}.`,
      pasos: [
        { texto: 'Cargá el *TXT de retenciones* y revisá las líneas y las fechas.' },
        { texto: 'Controlá el *mes*, la *quincena* y el *lote*, y tocá *Generar Excel, TXT y ZIP*.' },
        { texto: 'Abrí el *Excel* y controlá el total. Después descargá el *ZIP*:', datos: [...archivo(d), ...control(d, 'Total retención')] },
      ],
      ojo: 'No le cambies el nombre al ZIP ni le pongas hash: acá ARBA los rechaza con hash.',
    },
    {
      titulo: 'Entrar a ARBA',
      quien: 'Lo hacés vos',
      intro: 'Con el CUIT y la CIT de Materiales San Fernando.',
      sitio: ARBA,
      pasos: [
        { texto: 'Tocá *Ingresá* y poné el *CUIT* y la *CIT*.' },
        { texto: 'Andá a *DDJJ Agentes → Agentes de Recaudación → Presentación de DDJJ*.' },
        { texto: 'En *Comprobantes de Retención (A-122R)*, tocá *Presentación DDJJ*.' },
        { texto: 'ARBA pide el *CUIT* y la *CIT* otra vez: es otra aplicación.' },
      ],
    },
    {
      titulo: 'Iniciar la declaración',
      quien: 'Lo hacés vos',
      intro: 'Se elige la actividad y la quincena.',
      pasos: [
        { texto: 'Andá a *Presentaciones → Iniciar DDJJ*.' },
        {
          texto: 'En *Actividades en las que está inscripto*, completá:',
          datos: [{ etiqueta: 'Actividad', valor: '6 - Régimen general de retenciones - Quincenal' }, ...periodo(d), { etiqueta: 'Quincena', valor: quincena }],
        },
        { texto: 'Revisá el período y tocá *Iniciar DDJJ*.' },
      ],
      ojo: 'Si ARBA avisa que es una rectificativa, esa quincena ya está presentada. Frená y consultalo antes de seguir.',
    },
    {
      titulo: 'Subir el lote',
      quien: 'Lo hacés vos',
      intro: 'Acá se sube el ZIP que generó la app.',
      pasos: [
        { texto: 'Tocá *Carga por Lote*. Si saliste, volvés desde *Presentaciones → Carga por lote* y elegís la declaración.' },
        { texto: 'Tocá *Seleccionar archivo* y elegí el ZIP:', datos: archivo(d) },
        { texto: 'Fijate que sea el archivo correcto y tocá *Enviar Lote*. Anotá el *número de lote* que te da.' },
        { texto: 'Cuando se procese, mirá *Consultas → Lotes Rechazados*. Si hay errores, descargá el detalle.' },
        { texto: 'Si hay *observaciones*, revisalas y elegí *Aceptar* o *Rechazar* en cada una.' },
      ],
      ojo: 'Cada retención que entra genera un comprobante. Si después lo eliminás, ARBA le avisa al contribuyente: revisá el archivo antes de enviarlo. Para subir otro ZIP, generalo con un número de lote nuevo: no acepta dos con el mismo nombre.',
      listo: 'ARBA muestra «Carga exitosa» con el número de lote, y en Lotes Rechazados no queda nada pendiente.',
    },
    {
      titulo: 'Presentar',
      quien: 'Lo hacés vos',
      intro: 'El cierre de la declaración.',
      pasos: [
        { texto: 'Andá a *Presentaciones → Presentación DDJJ*.' },
        { texto: 'Elegí la declaración de la quincena. Si no aparece, sacá la tilde del filtro: todavía tiene lotes u observaciones pendientes.' },
        { texto: d.total ? 'Compará los totales con los de la app:' : 'Compará los totales con los del *Excel* que generó la app.', datos: control(d, 'Total retención') },
        { texto: 'Si está todo bien, cerrá la declaración y guardá la *constancia* que te ofrece.' },
      ],
      ojo: 'Si algo no coincide, no la cierres. Eliminar la declaración entera da de baja todos los comprobantes y les avisa a los contribuyentes.',
    },
    pago('6 - Régimen general de retenciones', 'Volvé a *Agentes de Recaudación → Presentación de DDJJ → Presentación Web* y andá a *Liquidación → Obligación Principal → Formulario de pago*.'),
  ];
}

/** Percepciones, actividad 7, por mes: aplicación de Presentación Web. */
export function manualPercepciones(d: DatosManualArba): CapituloManual[] {
  return [
    {
      titulo: 'Preparar el archivo',
      quien: 'En esta app',
      intro: `El ZIP de ${d.periodo_nombre}, con el hash en el nombre.`,
      pasos: [
        { texto: 'Cargá el *TXT de SAP* y el *Excel*: la alícuota de la columna G reemplaza la del TXT.' },
        { texto: 'Revisá las *alícuotas que ARBA no acepta* y las líneas con observaciones.' },
        { texto: 'Controlá el *mes* y el *lote*, y tocá *Generar TXT, ZIP y Excel*.' },
        { texto: 'Descargá el *ZIP para cargar en ARBA*:', datos: [...archivo(d), ...control(d, 'Total percepción')] },
      ],
      ojo: 'No le cambies el nombre al ZIP ni lo vuelvas a comprimir: ARBA lo controla con el hash y lo rechaza.',
    },
    {
      titulo: 'Entrar a ARBA',
      quien: 'Lo hacés vos',
      intro: 'Con el CUIT y la CIT de Materiales San Fernando.',
      sitio: ARBA,
      pasos: [
        { texto: 'Tocá *Ingresá* y poné el *CUIT* y la *CIT*.' },
        { texto: 'Andá a *DDJJ Agentes → Agentes de Recaudación → Presentación de DDJJ*.' },
        { texto: 'En *DDJJ Periódicas Web IIBB*, tocá *Presentación Web*. Si pide el CUIT y la CIT otra vez, ponelos.' },
      ],
    },
    {
      titulo: 'Iniciar la declaración',
      quien: 'Lo hacés vos',
      intro: 'Se elige la actividad y el mes.',
      pasos: [
        { texto: 'Andá a *Presentación → Obligación Principal → Declaración DDJJ → Inicio*.' },
        {
          texto: 'En *Actividades en las que está inscripto*, completá:',
          datos: [
            { etiqueta: 'Impuesto', valor: 'sobre los Ingresos Brutos' },
            { etiqueta: 'Actividad', valor: `7 - Régimen general de percepciones - Mensual - ${d.nombre.includes('-D7-') ? 'Devengado' : 'Percibido'}` },
            ...periodo(d),
          ],
        },
        { texto: 'Revisá el período y tocá *Iniciar DDJJ*. Anotá el *número de comprobante*: sirve para el pago.' },
      ],
      ojo: 'Si ARBA avisa que es una rectificativa, ese mes ya está presentado. Frená y consultalo antes de seguir.',
    },
    {
      titulo: 'Subir el lote',
      quien: 'Lo hacés vos',
      intro: 'Acá se sube el ZIP que generó la app.',
      pasos: [
        { texto: 'Tocá *Carga por Lote*. Si saliste, volvés desde *Declaración DDJJ → Carga por Lote* y elegís la declaración.' },
        { texto: 'Tocá *Seleccionar archivo* y elegí el ZIP con hash:', datos: archivo(d) },
        { texto: 'Fijate que sea el archivo correcto y tocá *Enviar Lote*.' },
        { texto: 'Esperá a que se procese: ARBA pide *unas dos horas*.' },
      ],
      ojo: 'Si dice «Error de integridad», descargá el ZIP sin hash, sacale «(sin hash)» del nombre, pasalo por GenHash y subí ese. Si dice «El lote ya existe», generalo con otro número de lote.',
      listo: 'ARBA muestra «El archivo se ingresó correctamente».',
    },
    {
      titulo: 'Controlar y enviar',
      quien: 'Lo hacés vos',
      intro: 'Se cierra cuando el lote está procesado y sin rechazos.',
      pasos: [
        { texto: 'Andá a *Declaración DDJJ → Envío*. En *Lotes pendientes* tiene que decir *No*.' },
        { texto: 'Mirá la columna *Validación*. Si dice *Hay operaciones rechazadas*, descargá el archivo y pegá el texto en *Rechazos de ARBA*, en esta app: marca las líneas.' },
        { texto: 'Corregí esas líneas y volvé a cargarlas en ARBA. Las rechazadas *no entran* en la declaración.' },
        { texto: 'Para poder cerrar, ARBA pide borrar el archivo de rechazos con el *cesto*. Hacelo recién cuando ya lo descargaste.' },
        { texto: `Tocá *Cerrar* y compará la *Vista Previa* con ${d.total ? 'los totales de la app:' : 'el total del *Excel* que generó la app.'}`, datos: control(d, 'Total percepción') },
        { texto: 'Si está todo bien, tocá *Enviar* y descargá la *Constancia*.' },
      ],
      ojo: 'Enviar presenta la declaración. Si el total no coincide, no la envíes. Si hay compensaciones, se cargan antes, en «Carga de Compensaciones».',
    },
    pago('7 - Régimen general de percepciones', 'Después de enviar, tocá *Liquidar*. Más tarde se entra por *Liquidación → Obligación Principal → Formulario de pago*.'),
  ];
}
