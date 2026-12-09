import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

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

export interface Problema {
  archivo: TipoArchivo;
  linea: number;
  documento: string;
  nivel: 'error' | 'aviso';
  campo: string;
  mensaje: string;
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
  resultado: { carpeta?: string };
  cancelar_pedido: boolean;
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

@Injectable({ providedIn: 'root' })
export class Api {
  private http = inject(HttpClient);
  /** Contribuyentes con datos faltantes: el número de la pestaña. */
  readonly incompletos = signal(0);

  async contarIncompletos(): Promise<void> {
    try {
      this.incompletos.set((await this.get<Pagina<Contribuyente>>('contribuyentes', { filtro: 'incompletos' })).total);
    } catch {
      /* es solo un número de ayuda: el error ya lo muestra la pantalla */
    }
  }

  get<T>(ruta: string, params: Record<string, string | number> = {}): Promise<T> {
    return firstValueFrom(this.http.get<T>(`/api/${ruta}`, { params }));
  }
  post<T>(ruta: string, cuerpo: unknown = null): Promise<T> {
    return firstValueFrom(this.http.post<T>(`/api/${ruta}`, cuerpo));
  }
  put<T>(ruta: string, cuerpo: unknown, params: Record<string, string> = {}): Promise<T> {
    return firstValueFrom(this.http.put<T>(`/api/${ruta}`, cuerpo, { params }));
  }
  delete<T>(ruta: string): Promise<T> {
    return firstValueFrom(this.http.delete<T>(`/api/${ruta}`));
  }
}

/** Mensaje para mostrar, con el detalle por línea si lo hay. */
export function explicar(error: unknown): string[] {
  if (error instanceof HttpErrorResponse) {
    const cuerpo = error.error;
    if (typeof cuerpo?.detail === 'string') return [cuerpo.detail, ...(cuerpo.detalles ?? [])];
    if (error.status === 0 || error.status >= 502) return ['No responde el backend. Fijate que siga abierto (backend\\levantar.ps1).'];
  }
  console.error(error);
  return ['Algo falló. Probá de nuevo y, si sigue, mirá la ventana del backend.'];
}

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const nombresMeses = MESES;

/** «2026-10» -> «Octubre 2026» */
export function nombrePeriodo(id: string): string {
  const [anio, mes] = id.split('-');
  return `${MESES[+mes - 1]} ${anio}`;
}
