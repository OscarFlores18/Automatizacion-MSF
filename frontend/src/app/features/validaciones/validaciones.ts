import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { explicar } from '../../core/services/api';
import { EjecucionesService, HallazgosService } from '../../core/services/arciba.service';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Esqueleto } from '../../shared/components/esqueleto';
import { Icono } from '../../shared/components/icono';
import { Vacio } from '../../shared/components/vacio';
import { PaginaHallazgos, Proceso, Problema, Salida } from '../../shared/models/modelos';
import { CuitPipe } from '../../shared/pipes/cuit.pipe';
import { Trazabilidad } from './trazabilidad';

type Resultado = 'ok' | 'aviso' | 'error' | 'sin_datos';

interface Control {
  id: string;
  titulo: string;
  que: string;
  resultado: Resultado;
  resumen: string;
  /** Tipo de hallazgo para mostrar el detalle (los primeros 5). */
  tipo?: string;
  enlace?: { ruta: string; params?: Record<string, string>; texto: string };
}

const TEXTOS: Record<Resultado, string> = { ok: 'Correcto', aviso: 'Para revisar', error: 'Con errores', sin_datos: 'Sin datos' };
const CLASES: Record<Resultado, string> = { ok: 'mf-badge-ok', aviso: 'mf-badge-aviso', error: 'mf-badge-error', sin_datos: 'mf-badge-tenue' };

/**
 * Validaciones: cada control que hace el sistema sobre el período, con su resultado.
 * Todo sale del backend (el resumen del período, los hallazgos y la última ejecución).
 */
@Component({
  imports: [Alerta, CuitPipe, Encabezado, Esqueleto, Icono, RouterLink, Trazabilidad, Vacio],
  styles: `
    .vl-lista { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 420px), 1fr)); gap: 12px; }
    .vl-control { display: flex; flex-direction: column; gap: 8px; padding: 16px; border: 1px solid var(--color-borde); border-left-width: 4px; border-radius: 10px; background: #fff; }
    .vl-control[data-r='ok'] { border-left-color: var(--color-ok); }
    .vl-control[data-r='aviso'] { border-left-color: var(--color-aviso); }
    .vl-control[data-r='error'] { border-left-color: var(--color-error); }
    .vl-cab { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
    .vl-cab h2 { margin: 0; font-size: 0.98rem; font-weight: 800; }
    .vl-que { margin: 0; color: var(--color-tenue); font-size: 0.8rem; }
    .vl-resumen { margin: 0; font-size: 0.88rem; }
    .vl-pie { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: auto; padding-top: 4px; font-size: 0.85rem; }
    .vl-ver { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: none; color: var(--color-acento-texto); font: inherit; font-weight: 700; cursor: pointer; }
    .vl-ver app-icono { transition: transform 0.15s ease; }
    .vl-ver[aria-expanded='true'] app-icono { transform: rotate(90deg); }
    .vl-detalle { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--color-borde); }
    .vl-detalle li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 10px; padding: 8px 0; border-bottom: 1px solid var(--color-borde); font-size: 0.8rem; }
    .vl-detalle li span:first-child { color: var(--color-tenue); white-space: nowrap; }
  `,
  template: `
    <app-encabezado titulo="Validaciones" bajada="Los controles que hace el sistema sobre los archivos del período. Cada uno dice qué revisa y qué encontró.">
      @if (periodo.id(); as id) {
        <a class="mf-btn mf-btn-suave" [href]="'/api/periodos/' + id + '/clientes-a-corregir'" title="Planilla para corregir los datos de los clientes en SAP">
          <app-icono nombre="descargar" [tamano]="16" /> Clientes mal cargados en SAP
        </a>
      }
    </app-encabezado>

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    @if (!periodo.id()) {
      <section class="mf-panel">
        @if (periodo.lista()) {
          <app-vacio titulo="Todavía no hay períodos" texto="Cuando cargues los archivos de un mes, acá vas a ver cada control y su resultado." icono="validaciones" accion="Nueva ejecución" ruta="/nueva-ejecucion" />
        } @else { <app-esqueleto [cantidad]="6" /> }
      </section>
    } @else if (!hallazgos()) {
      <div class="vl-lista">@for (i of [1, 2, 3, 4]; track i) { <div class="vl-control"><app-esqueleto [cantidad]="3" /></div> }</div>
    } @else {
      @if (periodo.resumen()?.impedimento; as i) { <app-alerta nivel="error" [mensajes]="['No se puede generar el TXT: ' + i]" /> }
      <div class="vl-lista" data-tour="controles">
        @for (c of controles(); track c.id) {
          <section class="vl-control" [attr.data-r]="c.resultado" [attr.aria-labelledby]="'vl-' + c.id">
            <div class="vl-cab">
              <h2 [id]="'vl-' + c.id">{{ c.titulo }}</h2>
              <span [class]="'mf-badge ' + clases[c.resultado]">{{ textos[c.resultado] }}</span>
            </div>
            <p class="vl-que">{{ c.que }}</p>
            <p class="vl-resumen">{{ c.resumen }}</p>
            @if (abierto() === c.id) {
              @if (detalle(); as d) {
                @if (d.length) {
                  <ul class="vl-detalle">
                    @for (p of d; track $index) {
                      <li>
                        <span>Línea {{ p.linea }} · {{ p.documento | cuit }}</span>
                        <span><strong [class]="p.nivel === 'error' ? 'text-[var(--color-error-texto)]' : 'text-[var(--color-aviso-texto)]'">{{ p.nivel === 'error' ? 'Error' : 'Aviso' }}:</strong> {{ p.mensaje }}</span>
                      </li>
                    }
                  </ul>
                } @else { <p class="mf-sub m-0">Nada para mostrar.</p> }
              } @else { <app-esqueleto [cantidad]="3" /> }
            }
            <div class="vl-pie">
              @if (c.tipo && (hallazgos()!.por_tipo[c.tipo] ?? 0) > 0) {
                <button type="button" class="vl-ver" [attr.aria-expanded]="abierto() === c.id" (click)="verDetalle(c)">
                  <app-icono nombre="derecha" [tamano]="15" /> {{ abierto() === c.id ? 'Ocultar detalle' : 'Ver detalle' }}
                </button>
              }
              @if (c.enlace; as e) { <a class="font-semibold text-[var(--color-acento-texto)]" [routerLink]="e.ruta" [queryParams]="e.params">{{ e.texto }} →</a> }
            </div>
          </section>
        }
      </div>
      @if (periodo.id(); as id) { <app-trazabilidad [periodo]="id" /> }
    }
  `,
})
export class Validaciones {
  private readonly hallazgosServicio = inject(HallazgosService);
  private readonly ejecuciones = inject(EjecucionesService);
  protected readonly periodo = inject(PeriodoActivoService);
  protected readonly textos = TEXTOS;
  protected readonly clases = CLASES;
  protected readonly error = signal<string[]>([]);
  protected readonly hallazgos = signal<PaginaHallazgos | null>(null);
  private readonly ultima = signal<Proceso | null>(null);
  /** El control que quedó guardado con la última versión generada (manifiesto). */
  private readonly ultimaSalida = signal<Salida | null>(null);
  protected readonly abierto = signal<string | null>(null);
  protected readonly detalle = signal<Problema[] | null>(null);

  protected readonly controles = computed<Control[]>(() => {
    const r = this.periodo.resumen();
    const h = this.hallazgos();
    if (!r || !h) return [];
    const cuenta = (tipo: string) => h.por_tipo[tipo] ?? 0;
    const hayArchivos = r.operaciones > 0 || r.notas > 0;
    const porTipo = (tipo: string, nombre: string): Pick<Control, 'resultado' | 'resumen'> => {
      if (!hayArchivos) return { resultado: 'sin_datos', resumen: 'El período no tiene archivos cargados.' };
      const n = cuenta(tipo);
      const e = h.errores_por_tipo[tipo] ?? 0;
      if (!n) return { resultado: 'ok', resumen: `Sin problemas de ${nombre}.` };
      return { resultado: e ? 'error' : 'aviso', resumen: `${e} ${e === 1 ? 'error' : 'errores'} y ${n - e} ${n - e === 1 ? 'aviso' : 'avisos'} de ${nombre}.` };
    };
    
    const generacion = this.ultima()?.etapas?.[3];
    const m = this.ultimaSalida()?.manifiesto;
    const control: Pick<Control, 'resultado' | 'resumen'> =
      generacion && !['pendiente', 'omitida'].includes(generacion.estado)
        ? { resultado: generacion.estado === 'ok' ? 'ok' : generacion.estado === 'aviso' ? 'aviso' : 'error', resumen: generacion.detalle || '' }
        : m
          ? m.bloqueado
            ? { resultado: 'error', resumen: `La versión ${this.ultimaSalida()!.carpeta} quedó bloqueada: ${m.control.join(' ')}` }
            : { resultado: 'ok', resumen: `La versión ${this.ultimaSalida()!.carpeta} se releyó y coincide con lo revisado (${m.cambios} ${m.cambios === 1 ? 'cambio' : 'cambios'} registrados).` }
          : { resultado: 'sin_datos', resumen: r.generado ? 'Se generó antes de que se guardara el control.' : 'Todavía no se generó el TXT de este período.' };
    const nc = r.notas_por_estado;
    const lista: Control[] = [
      {
        id: 'estructura',
        titulo: 'Estructura del TXT',
        que: 'Largo de cada línea, campos obligatorios y formato de fechas y números según el diseño de registro de AGIP.',
        tipo: 'formato',
        ...porTipo('formato', 'formato'),
        enlace: { ruta: '/hallazgos', params: { tipo: 'formato' }, texto: 'Ver en Hallazgos' },
      },
      {
        id: 'notas',
        titulo: 'Validación de notas de crédito',
        que: 'Cada NC tiene que tener su comprobante original (mismo número, CUIT, norma y fecha) en algún período cargado.',
        resultado: !r.notas ? 'sin_datos' : r.notas_pendientes ? 'error' : (nc['con_diferencias'] ?? 0) || (nc['no_encontrada'] ?? 0) ? 'aviso' : 'ok',
        resumen: !r.notas
          ? 'El período no tiene notas de crédito.'
          : `${nc['encontrada'] ?? 0} conciliadas, ${nc['con_diferencias'] ?? 0} con diferencias y ${nc['no_encontrada'] ?? 0} sin su original. ${r.notas_pendientes ? r.notas_pendientes + ' esperan una decisión.' : 'Ninguna espera una decisión.'}`,
        enlace: { ruta: '/conciliacion', params: r.notas_pendientes ? { filtro: 'pendientes' } : {}, texto: 'Ir a Conciliación' },
      },
      {
        id: 'contribuyentes',
        titulo: 'Clasificación de contribuyentes',
        que: 'Cada CUIT necesita su situación frente a IIBB (local, convenio multilateral, exento…) para armar el TXT.',
        tipo: 'contribuyente',
        resultado: !r.contribuyentes ? 'sin_datos' : r.contribuyentes_incompletos ? 'error' : r.contribuyentes_sin_verificar ? 'aviso' : 'ok',
        resumen: !r.contribuyentes
          ? 'Todavía no hay contribuyentes en el período.'
          : `${r.contribuyentes} contribuyentes: ${r.contribuyentes_incompletos} sin situación y ${r.contribuyentes_sin_verificar} sin aprobar en el padrón.`,
        enlace: { ruta: '/contribuyentes', params: r.contribuyentes_incompletos ? { filtro: 'incompletos' } : {}, texto: 'Ir a Contribuyentes' },
      },
      {
        id: 'inscripcion',
        titulo: 'Números de inscripción y CUIT',
        que: 'CUIT con dígito verificador válido y número de inscripción en IIBB cuando la situación lo pide.',
        tipo: 'cuit',
        ...porTipo('cuit', 'CUIT o inscripción'),
        enlace: { ruta: '/hallazgos', params: { tipo: 'cuit' }, texto: 'Ver en Hallazgos' },
      },
      {
        id: 'importes',
        titulo: 'Importes',
        que: 'Montos, alícuotas e importes de las notas de crédito coherentes entre sí.',
        tipo: 'importe',
        ...porTipo('importe', 'importes'),
        enlace: { ruta: '/hallazgos', params: { tipo: 'importe' }, texto: 'Ver en Hallazgos' },
      },
      {
        id: 'inconsistencias',
        titulo: 'Fechas y comprobantes',
        que: 'Fechas dentro del período, comprobantes repetidos o con datos que no cierran.',
        tipo: cuenta('fecha') ? 'fecha' : 'comprobante',
        ...(() => {
          if (!hayArchivos) return { resultado: 'sin_datos' as Resultado, resumen: 'El período no tiene archivos cargados.' };
          const f = cuenta('fecha');
          const c = cuenta('comprobante');
          const e = (h.errores_por_tipo['fecha'] ?? 0) + (h.errores_por_tipo['comprobante'] ?? 0);
          return f + c ? { resultado: (e ? 'error' : 'aviso') as Resultado, resumen: `${f} de fechas y ${c} de comprobantes.` } : { resultado: 'ok' as Resultado, resumen: 'Sin problemas de fechas ni comprobantes.' };
        })(),
        enlace: { ruta: '/hallazgos', params: { tipo: cuenta('fecha') ? 'fecha' : 'comprobante' }, texto: 'Ver en Hallazgos' },
      },
      {
        id: 'control',
        titulo: 'Control del TXT generado',
        que: 'Después de generarlo, el sistema lo vuelve a leer y compara línea por línea y los totales.',
        ...control,
        enlace: this.ultima() ? { ruta: '/historial/' + this.ultima()!.id, texto: 'Ver la ejecución' } : undefined,
      },
    ];
    return lista;
  });

  constructor() {
    effect(() => {
      const id = this.periodo.id();
      if (id) untracked(() => void this.cargar(id));
    });
  }

  protected async verDetalle(c: Control) {
    if (this.abierto() === c.id) {
      this.abierto.set(null);
      return;
    }
    this.abierto.set(c.id);
    this.detalle.set(null);
    try {
      const d = await this.hallazgosServicio.lista(this.periodo.id()!, { tipo: c.tipo });
      if (this.abierto() === c.id) this.detalle.set(d.filas.slice(0, 5));
    } catch (e) {
      this.error.set(explicar(e));
      this.abierto.set(null);
    }
  }

  private async cargar(id: string) {
    this.hallazgos.set(null);
    this.abierto.set(null);
    try {
      const [h, procesos, salidas] = await Promise.all([
        this.hallazgosServicio.lista(id, {}),
        this.ejecuciones.delPeriodo(id),
        this.ejecuciones.salidas(id),
      ]);
      this.hallazgos.set(h);
      this.ultimaSalida.set(salidas[0] ?? null);
      this.ultima.set(procesos.find((p) => p.etapas?.length) ?? null);
      this.error.set([]);
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
