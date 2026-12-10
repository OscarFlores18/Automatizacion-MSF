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
import { Vacio } from '../../shared/components/vacio';
import { Evidencia, Proceso, Salida, nombrePeriodo } from '../../shared/models/modelos';
import { ESTADOS_EJECUCION, duracion } from './formato';

/** Una ejecución: etapas, archivos generados, hallazgos, evidencias y el registro completo. */
@Component({
  imports: [Alerta, DatePipe, DecimalPipe, Esqueleto, Etapas, Icono, RouterLink, Vacio],
  styles: `
    .de-grilla { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 16px; align-items: start; }
    @media (max-width: 1100px) { .de-grilla { grid-template-columns: minmax(0, 1fr); } }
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
      <header class="pg-cabecera">
        <div>
          <h1>{{ p.titulo }} · {{ nombre(p.periodo) }}</h1>
          <p class="mono">{{ p.id }}</p>
        </div>
        <div class="pg-acciones">
          @if (p.periodo !== 'general') {
            <a class="mf-btn mf-btn-suave" routerLink="/hallazgos" (click)="elegirPeriodo(p.periodo)">Ver hallazgos</a>
            <a class="mf-btn mf-btn-suave" [href]="'/api/periodos/' + p.periodo + '/excel'"><app-icono nombre="descargar" [tamano]="16" /> Excel de revisión</a>
          }
        </div>
      </header>

      <section class="mf-cards" aria-label="Resumen de la ejecución">
        <div class="mf-card"><span class="mf-card-etiq">Estado</span><span><span [class]="'mf-badge ' + estados[p.estado].clase">{{ estados[p.estado].texto }}</span></span></div>
        <div class="mf-card"><span class="mf-card-etiq">Inicio</span><span class="font-bold">{{ p.inicio | date: 'dd/MM/yyyy HH:mm:ss' }}</span></div>
        <div class="mf-card"><span class="mf-card-etiq">Duración</span><span class="font-bold">{{ duracion(p) }}</span></div>
        <div class="mf-card"><span class="mf-card-etiq">Registros</span><span class="mf-card-num">{{ p.resultado.registros !== undefined ? (p.resultado.registros | number) : '—' }}</span></div>
        <div class="mf-card" [class.mf-card-alerta]="p.resultado.errores"><span class="mf-card-etiq">Errores</span><span class="mf-card-num">{{ p.resultado.errores ?? '—' }}</span></div>
        <div class="mf-card"><span class="mf-card-etiq">Avisos</span><span class="mf-card-num">{{ p.resultado.avisos ?? '—' }}</span></div>
      </section>

      <div class="de-grilla">
        <section class="mf-panel flex flex-col gap-3" aria-labelledby="t-etapas">
          <h2 id="t-etapas" class="m-0 text-lg font-bold">Etapas</h2>
          @if (p.etapas?.length) { <app-etapas [etapas]="p.etapas!" /> }
          @else { <p class="mf-sub m-0">{{ p.paso }}</p> }
        </section>

        <div class="flex min-w-0 flex-col gap-4">
          <section class="mf-panel flex flex-col gap-2" aria-labelledby="t-archivos">
            <h2 id="t-archivos" class="m-0 text-lg font-bold">Archivos generados</h2>
            @if (archivos(); as a) {
              @if (a.length) {
                <ul class="de-archivos">
                  @for (f of a; track f) {
                    <li><a [href]="'/api/periodos/' + p.periodo + '/salidas/' + p.resultado.carpeta + '/' + f"><app-icono nombre="archivo" [tamano]="16" /> <span class="flex-1 truncate">{{ f }}</span><app-icono nombre="descargar" [tamano]="15" /></a></li>
                  }
                </ul>
              } @else {
                <p class="mf-sub m-0">Esta ejecución no generó archivos{{ p.estado === 'con_pendientes' || p.estado === 'error' ? ': se frenó antes por lo que había que resolver.' : '.' }}</p>
              }
            } @else { <app-esqueleto [cantidad]="2" /> }
          </section>

          <section class="mf-panel flex flex-col gap-2" aria-labelledby="t-ev">
            <h2 id="t-ev" class="m-0 text-lg font-bold">Evidencias</h2>
            @if (evidencias(); as ev) {
              @if (ev.length) {
                <div class="de-capturas">
                  @for (c of ev; track c.carpeta + c.archivo) {
                    <a [href]="url(c)" target="_blank" rel="noopener" [title]="c.nombre"><img [src]="url(c)" [alt]="c.nombre" loading="lazy" /></a>
                  }
                </div>
              } @else { <p class="mf-sub m-0">Sin capturas: en esta ejecución no se abrió el navegador.</p> }
            } @else { <app-esqueleto [cantidad]="2" /> }
          </section>
        </div>
      </div>

      <section class="mf-panel flex flex-col gap-2" aria-labelledby="t-reg">
        <h2 id="t-reg" class="m-0 text-lg font-bold">Registro completo</h2>
        <ol class="pr-registro !max-h-[28rem]" aria-label="Registro de la ejecución">
          @for (l of p.registro; track $index) { <li [attr.data-nivel]="l.nivel"><time>{{ l.hora }}</time>{{ l.texto }}</li> }
        </ol>
      </section>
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
