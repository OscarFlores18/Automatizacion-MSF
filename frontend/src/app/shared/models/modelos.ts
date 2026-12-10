/** Percepciones, retenciones y notas de crédito: un cuadro de carga cada una. */
export type TipoArchivo = 'P' | 'R' | 'NC';

export interface Resumen {
  id: string;
  archivos: Partial<Record<TipoArchivo, { nombre: string; cargado: string }>>;
  operaciones: number;
  percepciones: number;
  retenciones: number;
  notas: number;
  notas_por_estado: Record<string, number>;
  notas_pendientes: number;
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
  verificado: string | null;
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
  sistema: 'agip' | 'arba' | 'arca';
  nombre: string;
  etiqueta_usuario: 'CUIT' | 'Usuario';
  uso: string;
  usuario: string | null;
  tiene_clave: boolean;
}

export interface LineaRegistro {
  hora: string;
  texto: string;
  nivel: 'info' | 'ok' | 'aviso' | 'error';
}

export interface Proceso {
  id: string;
  periodo: string;
  titulo: string;
  estado: 'corriendo' | 'terminado' | 'con_pendientes' | 'error' | 'cancelado' | 'cortado';
  paso: string;
  actual: number;
  total: number;
  registro: LineaRegistro[];
  inicio: string;
  fin: string | null;
  resultado: { carpeta?: string; registros?: number; errores?: number; avisos?: number };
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
