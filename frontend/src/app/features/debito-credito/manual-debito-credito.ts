import { CapituloManual } from '../../shared/components/manual';

/** Lo del mes que hace falta para escribir el manual (sale de debito_credito.resumen). */
interface DatosManual {
  periodo: string;
  periodo_nombre: string;
  fecha_desde: string;
  fecha_hasta: string;
  listo: boolean;
  asiento: {
    cuenta_filtro: string;
    filtro_desde: string;
    filtro_hasta: string;
    fecha_anterior: string;
    fecha: string;
    concepto_anterior: string;
    concepto: string;
    ya_hecho: string | null;
    lineas: { cuenta: string; debe: number; haber: number }[];
  } | null;
  compensaciones: { banco: string; debito: number; credito: number; importe: number; hecha: unknown }[];
}

const plata = (n: number) => n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Sin separador de miles, como se escribe en los sitios. */
const pegar = (n: number) => n.toFixed(2).replace('.', ',');

/** El procedimiento de cada mes como lo contó el estudio, con las fechas y los importes ya puestos. */
export function manualDebitoCredito(d: DatosManual, empresa: string): CapituloManual[] {
  const a = d.listo ? d.asiento : null;
  const bancos = d.listo ? d.compensaciones : [];
  const anio = d.periodo.slice(0, 4);
  const quien = empresa || 'la empresa';
  const falta = 'Los importes aparecen acá cuando están cargados los papeles de trabajo y el Libro Mayor.';
  return [
    {
      titulo: 'Papeles de trabajo',
      quien: 'En esta app',
      intro: 'Cargás tu Excel y la app completa el mes.',
      pasos: [
        { texto: 'En *Credenciales*, fijate que estén las cuentas de *Xubio* y de *ARCA*. Se cargan una sola vez.' },
        { texto: 'En la pestaña *Archivos*, arrastrá el Excel de *papeles de trabajo*. El mes se detecta solo: si no es ese, tocá *¿No es ese?*' },
        { texto: 'Esperá a que el bot traiga el *Libro Mayor* de Xubio. No cierres la ventana de Chrome que se abre.' },
        { texto: 'Si algún movimiento quedó *sin banco*, elegilo en la lista *Movimientos del Libro Mayor*.' },
        { texto: 'En *Papeles completos*, tocá *Ver* para revisarlo y *Descargar* para guardarlo. En verde está lo que se completó.' },
      ],
      ojo: 'Si cargaste un Excel equivocado, sacalo con la X y cargá el correcto.',
    },
    {
      titulo: 'Libro Mayor en Xubio',
      quien: 'Lo hace el bot · esto es para controlarlo',
      intro: `De dónde salen los importes de ${d.periodo_nombre}.`,
      sitio: { nombre: 'Xubio', url: 'https://xubio.com/' },
      pasos: [
        { texto: `Entrá a Xubio y elegí *${quien}* como empresa.` },
        { texto: 'Andá a *Contabilidad → Libro Mayor*.' },
        {
          texto: 'Abrí *Filtros* y completá:',
          datos: [
            { etiqueta: 'Desde', valor: d.fecha_desde, copiar: d.fecha_desde },
            { etiqueta: 'Hasta', valor: d.fecha_hasta, copiar: d.fecha_hasta },
            { etiqueta: 'Cuenta', valor: 'Impuesto al débito e Impuesto al crédito' },
          ],
        },
        { texto: 'Para bajarlo: *Acciones → Exportar Excel*.' },
      ],
      listo: 'Los totales de la columna Debe tienen que ser los mismos que muestra la app en «Papeles completos».',
    },
    {
      titulo: 'Asiento en Xubio',
      quien: 'Lo hacés vos · el bot lo controla',
      intro: a?.ya_hecho ? 'Este mes ya figura hecho en Xubio: no lo cargues de nuevo. Así se hace:' : 'El asiento de reclasificación, que deja las dos cuentas en cero.',
      sitio: { nombre: 'Xubio', url: 'https://xubio.com/' },
      pasos: [
        {
          texto: 'En *Contabilidad → Libro Mayor*, abrí *Filtros* y completá:',
          datos: a ? [
            { etiqueta: 'Cuenta', valor: a.cuenta_filtro, copiar: a.cuenta_filtro },
            { etiqueta: 'Desde', valor: a.filtro_desde, copiar: a.filtro_desde },
            { etiqueta: 'Hasta', valor: a.filtro_hasta, copiar: a.filtro_hasta },
          ] : [],
        },
        { texto: a ? `Abrí el asiento manual del *${a.fecha_anterior}*, «${a.concepto_anterior}», y tocá *Duplicar*.` : 'Abrí el asiento manual de reclasificación del mes anterior y tocá *Duplicar*.' },
        {
          texto: 'Cambiá la fecha y el concepto. El concepto va también en la *descripción de los 3 renglones*.',
          datos: a ? [{ etiqueta: 'Fecha', valor: a.fecha, copiar: a.fecha }, { etiqueta: 'Concepto', valor: a.concepto, copiar: a.concepto }] : [],
        },
        {
          texto: a ? 'Poné los importes:' : `Poné los importes: los dos impuestos al *Haber* y el total al *Debe* de Impuesto Ley Computable. ${falta}`,
          datos: a?.lineas.map((l) => ({ etiqueta: l.cuenta, valor: `${l.debe ? 'Debe' : 'Haber'}  ${plata(l.debe || l.haber)}`, copiar: pegar(l.debe || l.haber) })) ?? [],
        },
        { texto: 'Controlá que el Debe y el Haber den lo mismo y tocá *Guardar*.' },
        { texto: 'En la pestaña *Asiento en Xubio* de esta app, tocá *Controlar con el bot*: lee los saldos en Xubio y te deja el Libro Mayor abierto. Cuando termines de mirarlo, cerrá esa ventana de Chrome.' },
        {
          texto: 'Para controlarlo sin el bot, filtrá el *Libro Mayor* así. El último *Saldo* de cada cuenta tiene que ser *0,00*. Después tocá *Sí, las dos en cero*.',
          datos: [
            { etiqueta: 'Desde', valor: d.fecha_desde, copiar: d.fecha_desde },
            { etiqueta: 'Hasta', valor: d.fecha_hasta, copiar: d.fecha_hasta },
            { etiqueta: 'Cuenta', valor: 'Impuesto al débito e Impuesto al crédito' },
          ],
        },
      ],
      ojo: a?.ya_hecho ? undefined : 'Antes de duplicar, fijate que el asiento de este mes no esté ya cargado.',
    },
    {
      titulo: 'Compensación en ARCA',
      quien: 'El bot te deja en la pantalla · confirmás vos',
      intro: 'Una compensación por banco. Se hace todo el recorrido cada vez.',
      sitio: { nombre: 'ARCA', url: 'https://auth.afip.gob.ar/contribuyente_/login.xhtml' },
      pasos: [
        { texto: `Entrá con la clave fiscal de *${quien}* y buscá *Sistema de Cuentas Tributarias*. Si tocás *Abrir ARCA con el bot*, esto y el paso que sigue los hace él.` },
        { texto: `Elegí *${quien}* y andá a *Transacciones → Utilización de Créditos Especiales*.` },
        {
          texto: 'En *Selección de origen*:',
          datos: [
            { etiqueta: 'Impuesto', valor: 'Impuesto sobre los débitos y créditos' },
            { etiqueta: 'Período fiscal', valor: d.periodo.replace('-', '') + '00', copiar: d.periodo.replace('-', '') + '00' },
            { etiqueta: 'Anticipo/cuota', valor: '0', copiar: '0' },
          ],
        },
        {
          texto: 'En *Selección de destino*, y después *Siguiente*:',
          datos: [
            { etiqueta: 'Impuesto', valor: '10 - Ganancias Sociedades' },
            { etiqueta: 'Año', valor: anio, copiar: anio },
            { etiqueta: 'Establecimiento', valor: '0', copiar: '0' },
          ],
        },
        { texto: 'Elegí el *anticipo/cuota más bajo* de la lista: si figuran 7, 8 y 9, va el *7*.' },
        {
          texto: bancos.length ? 'Poné el importe de *un solo banco* (débito + crédito):' : `Poné el importe de *un solo banco* (débito + crédito). ${falta}`,
          datos: bancos.map((c) => ({ etiqueta: c.banco, valor: plata(c.importe) + (c.hecha ? ' · ya registrada' : ''), copiar: c.hecha ? undefined : pegar(c.importe) })),
        },
        { texto: 'Tocá *Siguiente*, revisá todo y tocá *Confirmar*. Descargá el *comprobante*.' },
        { texto: 'En la pestaña *ARCA* de esta app, anotá el anticipo y el número de comprobante, tocá *Ya la confirmé en ARCA* y guardá el PDF.' },
        { texto: 'Repetí todo desde *Transacciones* con el banco que sigue.' },
      ],
      ojo: 'ARCA es lenta. Si no carga, volvé a cargar la página. Pero si se colgó justo al confirmar, antes de repetir fijate si la compensación ya quedó registrada: una confirmada no se deshace.',
    },
    {
      titulo: 'Aviso por Gmail',
      quien: 'Lo hacés vos',
      intro: 'El último paso, con todas las compensaciones hechas.',
      pasos: [
        { texto: 'Bajá los *comprobantes* de cada banco desde la pestaña *ARCA*.' },
        { texto: 'Mandá el *Gmail* con los comprobantes y el *saldo pendiente de Ganancias*.' },
      ],
      listo: 'En «Meses cargados», el mes tiene que figurar como Completo.',
    },
  ];
}
