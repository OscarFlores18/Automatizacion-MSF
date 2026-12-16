/** Percepciones, retenciones y notas de crédito: un cuadro de carga cada una. */
export type TipoArchivo = 'P' | 'R' | 'NC' | 'LM';

/** Un archivo tal como se cargó: con su huella para saber después cuál se usó. */
export interface ArchivoCargado {
  id: number;
  nombre: string;
  cargado: string;
  sha256: string | null;
  tamanio: number | null;
  usuario: string | null;
}

/** Un campo del TXT que se corrige al generar. */
export interface CambioTxt {
  archivo: TipoArchivo;
  linea: number;
  documento: string;
  comprobante: string;
  campo: string;
  original: string;
  corregido: string;
  motivo: string;
}

/** Una entrada del historial del padrón. */
export interface CambioPadron {
  fecha: string;
  usuario: string | null;
  campo: string;
  anterior: string | null;
  nuevo: string | null;
  motivo: string | null;
  fuente: string | null;
}

/** Lo que se guarda junto a cada versión generada. */
export interface Manifiesto {
  generado: string;
  usuario: string;
  originales: { tipo: string; nombre: string; sha256: string | null }[];
  archivos: Record<string, { sha256: string; bytes: number; registros: number | null }>;
  cambios: number;
  control: string[];
  bloqueado: boolean;
  anterior: string | null;
  diferencias: Record<string, { agregadas: number; quitadas: number }>;
}

export interface Resumen {
  id: string;
  archivos: Partial<Record<TipoArchivo, ArchivoCargado>>;
  operaciones: number;
  percepciones: number;
  retenciones: number;
  notas: number;
  notas_por_estado: Record<string, number>;
  notas_pendientes: number;
  notas_por_antiguedad: Record<string, number>;
  errores: number;
  avisos: number;
  reemplazos: number;
  contribuyentes: number;
  contribuyentes_incompletos: number;
  contribuyentes_sin_verificar: number;
  /** CUIT con la situación o la inscripción mal cargadas en SAP. */
  clientes_a_corregir: number;
  totales: Record<'percepciones' | 'retenciones' | 'notas_incluidas' | 'notas_no_encontradas' | 'estimado', string>;
  anterior: { id: string; estimado: string | null };
  impedimento: string | null;
  /** Cuándo se generaron los TXT por última vez (ISO). */
  generado: string | null;
}

export interface Nota {
  id: number;
  /** Del contribuyente, si está en la base. */
  razon_social?: string;
  linea: number;
  estado: 'encontrada' | 'con_diferencias' | 'no_encontrada';
  detalle: string;
  decision: 'incluir' | 'excluir' | null;
  nota: string | null;
  incluida: boolean | null;
  /** De qué período es la operación que anula, contra el que se presenta. */
  antiguedad: 'mismo' | 'anterior' | 'antigua' | 'posterior' | null;
  periodo_factura: string | null;
  nro_nc: string;
  fecha_nc: string;
  documento: string;
  letra: string;
  nro_comprobante: string;
  fecha: string;
  a_deducir: string;
}

/** Un hallazgo: un error o aviso encontrado en los archivos. */
export interface Problema {
  archivo: TipoArchivo;
  linea: number;
  documento: string;
  /** «A 100001234» o el número de la NC. */
  comprobante: string;
  importe: string | null;
  nivel: 'error' | 'aviso';
  campo: string;
  /** contribuyente | importe | fecha | comprobante | cuit | formato */
  tipo: string;
  mensaje: string;
  recomendacion: string;
}

export interface PaginaHallazgos extends Pagina<Problema> {
  por_tipo: Record<string, number>;
  por_nivel: Partial<Record<'error' | 'aviso', number>>;
  /** Cuántos de cada tipo son errores (el resto son avisos). */
  errores_por_tipo: Record<string, number>;
  tipos: Record<string, string>;
}

/** Una captura de pantalla que guardó un bot (evidencia). */
export interface Evidencia {
  carpeta: string;
  archivo: string;
  nombre: string;
  fecha: string;
}

export interface Ajustes {
  /** Débito y Crédito: la empresa en Xubio y ARCA. */
  empresa_debito_credito: string;
  pausa_agip_s: number;
  representado: string;
  navegador_oculto: boolean;
  comparar_earciba: boolean;
  /** CUIT de Materiales San Fernando como agente de ARBA (va en el nombre del lote). */
  cuit_agente_arba: string;
  /** Alícuotas de percepción que acepta ARBA, separadas por espacio («0,10 0,20 0,70»). */
  alicuotas_percepcion_arba: string;
}

export interface RevisionRetenciones {
  periodo: string | null;
  periodo_nombre: string | null;
  lineas: number;
  total_importe: string;
  total_retencion: string;
  avisos: string[];
  filas: { linea: number; comprobante: string; codigo: string; fecha: string; alicuota: string; importe: string; retencion: string }[];
}

export interface GeneradoRetenciones extends RevisionRetenciones {
  carpeta: string;
  txt: string;
  zip: string;
}

export interface Representado {
  cuit: string;
  nombre: string;
}

export interface Contribuyente {
  documento: string;
  razon_social: string;
  situacion: string | null;
  inscripcion: string | null;
  /** Cuándo lo aprobó una persona; null = sin aprobar. */
  verificado: string | null;
  fuente: string | null;
  responsable: string | null;
  consultado: string | null;
  modificado: string | null;
}

/** Lo que se muestra de una credencial: nunca la clave. */
/** Lo presentado en e-ARCIBA para un período (última consulta del bot) contra lo nuestro. */
export interface EnEarciba {
  consultado: string | null;
  ddjj: {
    estado: string | null;
    tipo: string | null;
    presentada: boolean;
    fecha_presentacion: string | null;
    vencimiento: string | null;
    importada: boolean;
    operaciones: number | null;
    importe_operaciones: number | null;
    notas: number | null;
    importe_notas: number | null;
    a_pagar: number | null;
  } | null;
  nuestro: { operaciones: number; importe_operaciones: string; notas: number; importe_notas: string; a_pagar: string };
}

export interface Credencial {
  sistema: 'agip' | 'arba' | 'arca' | 'xubio';
  nombre: string;
  etiqueta_usuario: string;
  uso: string;
  usuario: string | null;
  tiene_clave: boolean;
}

export interface LineaRegistro {
  hora: string;
  texto: string;
  /** «paso»: empieza un paso; las que siguen son de ese paso. */
  nivel: 'info' | 'ok' | 'aviso' | 'error' | 'paso';
}

/** La sección del menú donde se ve un proceso. */
export type SeccionProceso = 'arciba' | 'retenciones' | 'percepciones' | 'debito-credito';

export interface Proceso {
  id: string;
  /** Los guardados antes de que existiera no la tienen. */
  seccion?: SeccionProceso;
  periodo: string;
  titulo: string;
  estado: 'corriendo' | 'terminado' | 'con_pendientes' | 'error' | 'cancelado' | 'cortado';
  paso: string;
  actual: number;
  total: number;
  registro: LineaRegistro[];
  inicio: string;
  fin: string | null;
  resultado: {
    carpeta?: string; registros?: number; errores?: number; avisos?: number;
    /** Bot de consulta de CUIT en AGIP: se va completando mientras busca. */
    busqueda?: { hechos: number; total: number; documento: string; razon_social: string };
    corregidos?: { documento: string; razon_social: string; en: string; situacion: string; inscripcion: string | null }[];
    /** Control del asiento de Xubio: nulo si el bot no lo pudo asegurar. */
    en_cero?: boolean | null;
    sin_resolver?: { documento: string; razon_social: string; leido: string; motivo: string }[];
  };
  cancelar_pedido: boolean;
  /** Las etapas de una ejecución completa (vacío en los demás procesos). */
  etapas?: Etapa[];
}

export interface Etapa {
  nombre: string;
  estado: 'pendiente' | 'corriendo' | 'ok' | 'aviso' | 'error' | 'omitida' | 'bloqueada';
  detalle: string;
}

/** De qué mes es un archivo, por las fechas de sus líneas. */
export interface Deteccion {
  lineas: number;
  periodo: string | null;
  meses: { periodo: string; lineas: number }[];
  sin_fecha: number;
}

export interface Salida {
  carpeta: string;
  archivos: string[];
  manifiesto: Manifiesto | null;
}

export interface Pagina<T> {
  total: number;
  por_pagina: number;
  filas: T[];
}

export const paginaVacia = { total: 0, por_pagina: 50, filas: [] };

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const nombresMeses = MESES;

/** «2026-10» -> «Octubre 2026» */
export function nombrePeriodo(id: string): string {
  const [anio, mes] = id.split('-');
  return `${MESES[+mes - 1]} ${anio}`;
}

/** Libro Mayor de ARCIBA contra el TXT (GET /api/periodos/{id}/mayor). */
export interface MovimientoMayor {
  fila: number;
  fecha: string;
  descripcion: string;
  comprobante: string;
  cargo: string;
  abono: string;
  saldo: string | null;
  en_txt: boolean;
  txt: { archivo: 'RP' | 'NC'; linea: number; documento: string; comprobante: string; por_numero: boolean } | null;
  tipo: 'pago' | 'operacion' | 'nota' | 'neutralizada' | 'cargo' | 'abono' | 'fuera';
  del_mes: boolean;
  /** Fila con la que se anula dentro del mismo mayor (63.000 y −63.000). */
  neutraliza_con: number | null;
  /** Está en el TXT o se neutraliza: va en amarillo. */
  amarillo: boolean;
  /** La fila ya venía pintada de amarillo en el Excel. */
  marcado_original: boolean;
  candidato_pago: string[] | null;
}

export interface VistaMayor {
  cargado: boolean;
  archivo?: { id: number; nombre: string; cargado: string; sha256: string | null; usuario: string | null };
  error?: string | null;
  detalles?: string[];
  titulos?: string[];
  columnas?: Record<string, string>;
  fila_titulos?: number;
  salteadas?: string[];
  movimientos_del_mes?: number;
  movimientos_fuera?: number;
  saldo_anterior?: string | null;
  pago?: {
    elegido: number | null;
    sugerido: number | null;
    candidatos: { fila: number; fecha: string; descripcion: string; importe: string; motivos: string[] }[];
    importe: string | null;
    diferencia_con_saldo: string | null;
  };
  a_pagar?: {
    segun_txt: string; percepciones_y_retenciones_txt: string; notas_txt: string;
    segun_mayor: string; abonos_mayor: string; cargos_mayor: string; diferencia: string;
  };
  cruce?: {
    en_los_dos: number; solo_mayor: number; solo_txt_operaciones: number; solo_txt_notas: number;
    neutralizadas: number; amarillas: number; marcadas_original: number; distintas_del_original: number;
  };
  notas_en_mayor?: MovimientoMayor[];
  pagina?: Pagina<MovimientoMayor>;
}

/** Una línea del TXT separada en sus campos (GET /api/periodos/{id}/txt). */
export interface FilaTxt {
  linea: number;
  registro: Record<string, string>;
  en_mayor: boolean | null;
  incluida?: boolean | null;
}

/** Movimiento del mayor con el color de la depuración. */
export interface MovimientoDepurado extends MovimientoMayor {
  color: 'amarillo' | 'naranja' | null;
  motivo: string | null;
  se_saca: boolean;
}

export interface LineaCliente {
  indice: number;
  linea: number;
  fecha: string;
  documento: string;
  razon_social: string;
  comprobante: string;
  total: string;
  elegida: boolean;
  fila_mayor: number | null;
}

export interface VistaDepuracion {
  cliente: string;
  avisos: string[];
  /** Por qué todavía no se puede subir el TXT final a e-ARCIBA. */
  impedimentos: string[];
  pago: { elegido: number | null; sugerido: number | null; importe: string | null;
    candidatos: { fila: number; fecha: string; descripcion: string; importe: string; motivos: string[] }[] };
  notas_no_encontradas: { filas: number[]; cantidad: number; total: string };
  descuento: {
    estado: 'exacta' | 'manual' | 'sin_combinacion' | 'sin_lineas' | 'nada_que_descontar';
    objetivo: string;
    elegidas: number[];
    suma_elegidas: string;
    diferencia: string;
    total_cliente: string;
    lineas: LineaCliente[];
    /** Una persona aceptó seguir con esta diferencia. */
    diferencia_aceptada: boolean;
    /** Las líneas que más se acercan sin pasarse (null = no hace falta o no hay). */
    propuesta: { indices: number[]; lineas: number[]; suma: string; diferencia: string } | null;
  };
  lineas_con_error: LineaConError[];
  conteo_mayor: { amarillo: number; naranja: number; quedan: number };
  eliminadas: {
    archivo: 'RP' | 'NC'; indice: number; linea: number; color: 'amarillo' | 'naranja'; motivo: string;
    documento: string; razon_social: string; comprobante: string; fecha: string; importe: string;
  }[];
  correcciones: { linea: number; documento: string; razon_social: string; campo: string; antes: string; despues: string; motivo: string }[];
  a_verificar: { documento: string; razon_social: string; inscripcion: string; lineas: number; importe: string }[];
  /** Los que el bot ya buscó en AGIP: se pueden volver a buscar. */
  ya_buscados: { documento: string; razon_social: string }[];
  totales: {
    txt_rp: string; txt_nc: string; txt_a_pagar: string;
    sacado_amarillo_rp: string; sacado_amarillo_nc: string; sacado_naranja: string;
    final_rp: string; final_nc: string; final_a_pagar: string;
    lineas_rp: number; lineas_nc: number; notas_pendientes: number;
  };
  pagina: Pagina<MovimientoDepurado>;
  /** Los cuatro indicadores de la conciliación. */
  conteo: { registros_txt: number; movimientos_mayor: number; nc_detectadas: number; neutralizaciones: number; no_encontradas: number };
  /** Lo que dice el mayor por su cuenta (control del cálculo). */
  control_mayor: { segun_mayor: string; abonos_mayor: string; cargos_mayor: string; diferencia: string; saldo_anterior: string | null };
  /** Líneas del TXT final con la categoría o el código cambiados. */
  cambiadas: number;
  aprobacion: Aprobacion;
  /** El OK de una persona en cada paso: habilita el siguiente. */
  revision: Record<PasoRevision, EstadoPaso>;
}

/** Una línea del TXT final con un error de formato, y qué decidió la persona (null = falta decidir). */
export interface LineaConError {
  clave: string; linea: number; campo: string; mensaje: string; decision: 'mover' | 'dejar' | null;
  documento: string; razon_social: string; comprobante: string; operacion: string;
  monto: string; iva: string; otros: string; total: string; se_puede_mover: boolean;
}

export type PasoRevision = 'conciliacion' | 'calculo' | 'clasificacion' | 'archivos';

export interface EstadoPaso {
  ok: boolean;
  /** Sigue valiendo: no cambió nada de ese paso ni de los anteriores desde el OK. */
  vigente: boolean;
  fecha: string | null;
  usuario: string | null;
}

/** Una celda de la vista previa del Excel: valor como se ve, fondo, color de letra y negrita. */
export interface CeldaExcel { v: string; f?: string; l?: string; b?: boolean }
export interface FilaExcel { n: number; celdas: CeldaExcel[] }

/** El Excel de un paso: sus hojas («Libro Mayor» y «TXT»), enteras. */
export interface LibroExcel { nombre: string; hojas: VistaExcel[] }

/** El TXT final tal cual se baja, línea por línea (RP y, si hay, NC). */
export interface TxtFinalVista { archivos: { tipo: 'RP' | 'NC'; nombre: string; lineas: string[]; largo: number;
  /** Dónde está cada campo en la línea. */
  campos: CampoTxt[];
  /** Qué línea era cada una en el TXT de SAP. */
  sap: number[] }[] }
export interface CampoTxt { titulo: string; desde: number; largo: number }

export interface VistaExcel {
  hoja: string;
  letras: string[];
  titulos: FilaExcel | null;
  fila_titulos: number;
  filas: FilaExcel[];
  total: number;
  colores: Partial<Record<'amarillo' | 'naranja' | 'verde' | 'celeste', number>>;
}

export interface Aprobacion {
  aprobada: boolean;
  /** La aprobación sigue valiendo: el TXT final no cambió desde que se aprobó. */
  vigente: boolean;
  fecha: string | null;
  usuario: string | null;
  huella: string;
  lineas: number | null;
  total: string | null;
}

export type EstadoAgip = 'pendiente' | 'no_hace_falta' | 'IB' | 'CM' | 'RS' | 'NI' | 'CM_RS' | 'verificado';

/** Una línea del TXT final: categoría y código antes y después, y qué dice AGIP. */
export interface LineaTxtFinal {
  linea: number;
  indice: number;
  documento: string;
  razon_social: string;
  comprobante: string;
  fecha: string;
  total: string;
  situacion_antes: string;
  situacion: string;
  inscripcion_antes: string;
  inscripcion: string;
  motivo: string | null;
  agip: EstadoAgip;
  estado: 'corregido' | 'revisar' | 'ok';
}

/** Versión nueva en GitHub Releases. */
export interface InfoActualizacion { actual: string; ultima: string | null; hay_nueva: boolean; notas: string; pagina: string | null; tamano: number; puede_instalar: boolean }
export interface EstadoActualizacion { estado: 'inactivo' | 'bajando' | 'instalando' | 'error'; porcentaje: number; mensaje: string }
