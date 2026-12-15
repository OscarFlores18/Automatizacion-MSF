import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { explicar } from '../../core/services/api';
import { AutomatizacionService, EjecucionesService } from '../../core/services/arciba.service';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { Alerta } from '../../shared/components/alerta';
import { Esqueleto } from '../../shared/components/esqueleto';
import { Etapas } from '../../shared/components/etapas';
import { Icono } from '../../shared/components/icono';
import { PasosProceso } from '../../shared/components/pasos-proceso';
import { Vacio } from '../../shared/components/vacio';
import { mensajeFinal } from '../../shared/mensaje-proceso';
import { Evidencia, Proceso, Salida, nombrePeriodo } from '../../shared/models/modelos';
import { ESTADOS_EJECUCION, duracion, icono } from './formato';

/** Una ejecución: etapas, archivos generados, hallazgos, evidencias y el registro completo. */
@Component({
  imports: [Alerta, DatePipe, DecimalPipe, Esqueleto, Etapas, Icono, PasosProceso, RouterLink, Vacio],
  styles: `
    .de-grilla { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 16px; align-items: start; }
    @media (max-width: 1100px) { .de-grilla { grid-template-columns: minmax(0, 1fr); } }
    .de-cab { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 16px; padding: 18px 20px; border: 1px solid var(--color-borde); border-radius: 14px; background: #fff; box-shadow: 0 2px 8px rgba(30, 58, 138, 0.06); }
    .de-cab h1 { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin: 0; font-size: 1.35rem; font-weight: 800; letter-spacing: -0.01em; }
    .de-cab p { margin: 2px 0 0; color: var(--color-tenue); font-size: 0.9rem; }
    .de-cab .de-que { max-width: 80ch; margin-top: 10px; color: var(--color-texto); font-size: 0.95rem; overflow-wrap: anywhere; }
    .de-icono { display: grid; flex: none; place-items: center; width: 52px; height: 52px; border-radius: 13px; background: var(--color-panel-alt); color: var(--color-tenue); }
    [data-tono='ok'] .de-icono { background: var(--color-ok-suave); color: var(--color-ok); }
    [data-tono='aviso'] .de-icono { background: var(--color-aviso-suave); color: var(--color-aviso); }
    [data-tono='error'] .de-icono { background: var(--color-error-suave); color: var(--color-error); }
    [data-tono='acento'] .de-icono { background: var(--color-info-suave); color: var(--color-acento); }
    .de-cifras { display: flex; flex-basis: 100%; flex-wrap: wrap; gap: 8px 44px; margin: 0; padding: 14px 0 0 68px; border-top: 1px solid var(--color-borde); }
    .de-cifras dt { color: var(--color-tenue); font-size: 0.84rem; }
    .de-cifras dd { margin: 0; font-size: 1.35rem; font-weight: 800; font-variant-numeric: tabular-nums; }
    .de-cifras .mal dd { color: var(--color-error-texto); }
    .de-titulo { margin: 0 0 14px; font-size: 1.08rem; font-weight: 800; }
    .de-resumen { width: fit-content; color: var(--color-acento-texto); font-weight: 600; cursor: pointer; }
    .de-archivos { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
    .de-archivos a { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--color-borde); border-radius: 8px; color: var(--color-texto); font-size: 0.85rem; text-decoration: none; }
    .de-archivos a:hover { border-color: var(--color-acento); color: var(--color-acento-texto); }
    .de-capturas { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; }
    .de-capturas a { display: block; overflow: hidden; border: 1px solid var(--color-borde); border-radius: 8px; }
    .de-capturas img { display: block; width: 100%; height: 80px; object-fit: cover; object-position: top; }
  `,
  template: `
    <nav class="text-sm" aria-label="Ruta"><a routerLink="/historial">← Historial</a></nav>

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" /> }

    @if (ejecucion(); as p) {
      <header class="de-cab" [attr.data-tono]="estados[p.estado].tono">
        <span class="de-icono"><app-icono [nombre]="icono(p)" [tamano]="26" /></span>
        <div class="min-w-0 flex-1">
          <h1>{{ p.titulo }} <span [class]="'mf-badge ' + estados[p.estado].clase">{{ estados[p.estado].texto }}</span></h1>
          <p>{{ nombre(p.periodo) }} · {{ p.inicio | date: 'dd/MM/yyyy HH:mm' }} · {{ p.fin ? 'tardó ' : 'hace ' }}{{ duracion(p) }}</p>
          @if (mensaje(p); as m) { <p class="de-que">{{ m }}</p> }
        </div>
        @if (p.etapas?.length && p.periodo !== 'general') {
          <div class="pg-acciones">
            <a class="mf-btn mf-btn-suave mf-btn-chico" routerLink="/hallazgos" (click)="elegirPeriodo(p.periodo)">Ver hallazgos</a>
            <a class="mf-btn mf-btn-suave mf-btn-chico" [href]="'/api/periodos/' + p.periodo + '/excel'"><app-icono nombre="descargar" [tamano]="16" /> Excel de revisión</a>
          </div>
        }
        @if (p.resultado.registros !== undefined) {
          <dl class="de-cifras">
            <div><dt>Registros</dt><dd>{{ p.resultado.registros | number }}</dd></div>
            <div [class.mal]="p.resultado.errores"><dt>Errores</dt><dd>{{ p.resultado.errores ?? 0 }}</dd></div>
            <div><dt>Avisos</dt><dd>{{ p.resultado.avisos ?? 0 }}</dd></div>
          </dl>
        }
      </header>

      <div [class.de-grilla]="archivos()?.length || evidencias()?.length">
        <div class="flex min-w-0 flex-col gap-4">
          @if (p.etapas?.length) {
            <section class="mf-panel" aria-labelledby="t-etapas">
              <h2 id="t-etapas" class="de-titulo">Etapas</h2>
              <app-etapas [etapas]="p.etapas!" />
            </section>
            <details class="mf-panel"><summary class="de-resumen">Ver paso a paso</summary><div class="mt-4"><app-pasos-proceso [proceso]="p" /></div></details>
          } @else {
            <section class="mf-panel" aria-labelledby="t-reg">
              <h2 id="t-reg" class="de-titulo">Paso a paso</h2>
              <app-pasos-proceso [proceso]="p" />
            </section>
          }
        </div>

        @if (archivos()?.length || evidencias()?.length) {
          <div class="flex min-w-0 flex-col gap-4">
            @if (archivos()?.length) {
              <section class="mf-panel" aria-labelledby="t-archivos">
                <h2 id="t-archivos" class="de-titulo">Archivos generados</h2>
                <ul class="de-archivos">
                  @for (f of archivos(); track f) {
                    <li><a [href]="'/api/periodos/' + p.periodo + '/salidas/' + p.resultado.carpeta + '/' + f"><app-icono nombre="archivo" [tamano]="16" /> <span class="flex-1 truncate">{{ f }}</span><app-icono nombre="descargar" [tamano]="15" /></a></li>
                  }
                </ul>
              </section>
            }
            @if (evidencias()?.length) {
              <section class="mf-panel" aria-labelledby="t-ev">
                <h2 id="t-ev" class="de-titulo">Capturas del navegador</h2>
                <div class="de-capturas">
                  @for (c of evidencias(); track c.carpeta + c.archivo) {
                    <a [href]="url(c)" target="_blank" rel="noopener" [title]="c.nombre"><img [src]="url(c)" [alt]="c.nombre" loading="lazy" /></a>
                  }
                </div>
              </section>
            }
          </div>
        }
      </div>
    } @else if (noExiste()) {
      <section class="mf-panel"><app-vacio titulo="No se encontró esa ejecución" texto="Puede que se haya borrado la carpeta de datos." icono="historial" accion="Volver al historial" ruta="/historial" /></section>
    } @else {
      <section class="mf-panel"><app-esqueleto [cantidad]="8" /></section>
    }
  `,
})
export class DetalleEjecucion {
  readonly id = input.required<string>();
  private readonly servicio = inject(EjecucionesService);
  private readonly automatizacion = inject(AutomatizacionService);
  private readonly periodoActivo = inject(PeriodoActivoService);
  private readonly titulo = inject(Title);
  protected readonly estados = ESTADOS_EJECUCION;
  protected readonly nombre = nombrePeriodo;
  protected readonly duracion = duracion;
  protected readonly icono = icono;
  protected readonly mensaje = mensajeFinal;
  protected readonly error = signal<string[]>([]);
  protected readonly ejecucion = signal<Proceso | null>(null);
  protected readonly noExiste = signal(false);
  private readonly salidas = signal<Salida[] | null>(null);
  protected readonly evidencias = signal<Evidencia[] | null>(null);

  protected readonly archivos = computed(() => {
    const s = this.salidas();
    if (!s) return null;
    const carpeta = this.ejecucion()?.resultado.carpeta;
    return s.find((x) => x.carpeta === carpeta)?.archivos ?? [];
  });

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
  }

  protected url(e: Evidencia) {
    return this.automatizacion.urlEvidencia(e);
  }

  protected elegirPeriodo(id: string) {
    this.periodoActivo.elegir(id);
  }

  private async cargar(id: string) {
    this.ejecucion.set(null);
    this.noExiste.set(false);
    try {
      const p = await this.servicio.detalle(id);
      this.ejecucion.set(p);
      this.titulo.setTitle(`${p.titulo} · ${nombrePeriodo(p.periodo)} · Control Tributario`);
      const hasta = p.fin ?? undefined;
      const [s, ev] = await Promise.all([
        p.resultado.carpeta && p.periodo !== 'general' ? this.servicio.salidas(p.periodo) : Promise.resolve([] as Salida[]),
        this.automatizacion.evidencias(p.inicio, hasta).catch(() => [] as Evidencia[]),
      ]);
      this.salidas.set(s);
      this.evidencias.set(ev);
    } catch (e) {
      if ((e as { status?: number }).status === 404) this.noExiste.set(true);
      else this.error.set(explicar(e));
    }
  }
}
