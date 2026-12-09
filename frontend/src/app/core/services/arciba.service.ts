import { Injectable, inject } from '@angular/core';
import {
  Ajustes,
  Credencial,
  Deteccion,
  EnEarciba,
  Evidencia,
  Nota,
  Pagina,
  PaginaHallazgos,
  Proceso,
  Representado,
  Resumen,
  Salida,
} from '../../shared/models/modelos';
import { Api } from './api';

/*
 * Servicios por área. Todos hablan con el backend de esta PC (FastAPI); ninguno inventa datos.
 * Rutas reales y las que pedía el diseño original:
 *   POST /api/arciba/upload            -> PUT  /api/periodos/{id}/archivos/{tipo}
 *   POST /api/arciba/validate          -> POST /api/detectar-periodo + GET /api/periodos/{id}
 *   POST /api/arciba/execute           -> POST /api/periodos/{id}/procesar
 *   GET  /api/executions[/{id}]        -> GET  /api/ejecuciones[/{id}]
 *   GET  /api/executions/{id}/progress -> GET  /api/proceso (el que corre ahora)
 *   GET  /api/executions/{id}/findings -> GET  /api/periodos/{id}/problemas
 *   GET  /api/executions/{id}/files    -> GET  /api/periodos/{id}/salidas
 *   POST /api/arciba/automation/start  -> POST /api/bots/agip/probar | /api/bots/earciba/consultar
 *   GET  /api/arciba/automation/status -> GET  /api/proceso + GET /api/evidencias
 */

/** Subir archivos, saber de qué mes son y ejecutar. */
@Injectable({ providedIn: 'root' })
export class EjecucionesService {
  private readonly api = inject(Api);

  detectar(tipo: string, archivo: File) {
    return this.api.post<Deteccion>(`detectar-periodo?tipo=${tipo}`, archivo);
  }
  periodo(id: string) {
    return this.api.get<Resumen>(`periodos/${id}`);
  }
  asegurarPeriodo(id: string) {
    return this.api.put<{ id: string }>(`periodos/${id}`, null);
  }
  subir(periodo: string, tipo: string, archivo: File) {
    return this.api.put<{ lineas: number; ignoradas: number }>(`periodos/${periodo}/archivos/${tipo}`, archivo, { nombre: archivo.name });
  }
  lista(limite = 200) {
    return this.api.get<Proceso[]>('ejecuciones', { limite });
  }
  detalle(id: string) {
    return this.api.get<Proceso>(`ejecuciones/${id}`);
  }
  delPeriodo(periodo: string) {
    return this.api.get<Proceso[]>(`periodos/${periodo}/procesos`);
  }
  salidas(periodo: string) {
    return this.api.get<Salida[]>(`periodos/${periodo}/salidas`);
  }
}

/** Notas de crédito contra sus comprobantes originales. */
@Injectable({ providedIn: 'root' })
export class ConciliacionService {
  private readonly api = inject(Api);

  notas(periodo: string, filtro: string, pagina: number, buscar: string) {
    return this.api.get<Pagina<Nota>>(`periodos/${periodo}/notas`, { filtro, pagina, buscar });
  }
  decidir(periodo: string, ids: number[], decision: 'incluir' | 'excluir' | null, nota: string) {
    return this.api.post<void>(`periodos/${periodo}/notas/decision`, { ids, decision, nota });
  }
}

/** Errores y avisos encontrados en los archivos. */
@Injectable({ providedIn: 'root' })
export class HallazgosService {
  private readonly api = inject(Api);

  lista(periodo: string, filtros: { nivel?: string; tipo?: string; archivo?: string; buscar?: string; pagina?: number }) {
    const params: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(filtros)) if (v !== undefined && v !== '') params[k] = v;
    return this.api.get<PaginaHallazgos>(`periodos/${periodo}/problemas`, params);
  }
  excel(periodo: string) {
    return `/api/periodos/${periodo}/excel`;
  }
}

/** Los bots: estado, evidencias y lo leído en e-ARCIBA. Solo leen. */
@Injectable({ providedIn: 'root' })
export class AutomatizacionService {
  private readonly api = inject(Api);

  procesosDeBots() {
    return this.api.get<Proceso[]>('bots/procesos');
  }
  evidencias(desde?: string, hasta?: string) {
    const params: Record<string, string> = {};
    if (desde) params['desde'] = desde;
    if (hasta) params['hasta'] = hasta;
    return this.api.get<Evidencia[]>('evidencias', params);
  }
  urlEvidencia(e: Evidencia) {
    return `/api/evidencias/${e.carpeta}/${e.archivo}`;
  }
  enEarciba(periodo: string) {
    return this.api.get<EnEarciba>(`periodos/${periodo}/earciba`);
  }
}

/** Credenciales y ajustes. */
@Injectable({ providedIn: 'root' })
export class ConfiguracionService {
  private readonly api = inject(Api);

  credenciales() {
    return this.api.get<Credencial[]>('credenciales');
  }
  ajustes() {
    return this.api.get<Ajustes>('ajustes');
  }
  guardarAjustes(cambios: Partial<Ajustes>) {
    return this.api.put<Ajustes>('ajustes', cambios);
  }
  representados() {
    return this.api.get<{ actualizado: string | null; opciones: Representado[] }>('representados');
  }
}
