import { CurrencyPipe, DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { explicar } from '../../core/services/api';
import { AutomatizacionService, ConfiguracionService } from '../../core/services/arciba.service';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { ProcesoService } from '../../core/services/proceso.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { Encabezado } from '../../shared/components/encabezado';
import { Esqueleto } from '../../shared/components/esqueleto';
import { Etapas } from '../../shared/components/etapas';
import { Icono } from '../../shared/components/icono';
import { Vacio } from '../../shared/components/vacio';
import { EnEarciba, Evidencia, Proceso, nombrePeriodo } from '../../shared/models/modelos';

const ESTADOS: Record<Proceso['estado'], { texto: string; clase: string }> = {
  corriendo: { texto: 'En curso', clase: 'mf-badge-acento' },
  terminado: { texto: 'Terminado', clase: 'mf-badge-ok' },
  con_pendientes: { texto: 'Con pendientes', clase: 'mf-badge-aviso' },
  error: { texto: 'Con error', clase: 'mf-badge-error' },
  cancelado: { texto: 'Cancelado', clase: 'mf-badge-tenue' },
  cortado: { texto: 'Cortado', clase: 'mf-badge-error' },
};

/**
 * Automatización: lo que está haciendo (o hizo) el sistema. El navegador solo lee en AGIP:
 * importar y presentar no están habilitados y la presentación la hace siempre una persona.
 */
@Component({
  imports: [Alerta, CurrencyPipe, DatePipe, Encabezado, Esqueleto, Etapas, Icono, RouterLink, Vacio],
  styles: `
    .au-estado { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
    .au-dato { display: flex; align-items: center; gap: 12px; padding: 14px 16px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; }
    .au-dato > app-icono { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 9px; background: var(--color-info-suave); color: var(--color-acento-texto); }
    .au-dato small { display: block; color: var(--color-tenue); font-size: 0.75rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
    .au-grilla { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 16px; align-items: start; }
    @media (max-width: 1100px) { .au-grilla { grid-template-columns: minmax(0, 1fr); } }
    .au-bots { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .au-bot { display: flex; flex-direction: column; gap: 6px; padding: 12px; border: 1px solid var(--color-borde); border-radius: 10px; }
    .au-bot h3 { margin: 0; font-size: 0.92rem; }
    .au-capturas { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
    .au-captura { display: flex; flex-direction: column; gap: 4px; padding: 0; border: 1px solid var(--color-borde); border-radius: 8px; background: #fff; overflow: hidden; color: inherit; font: inherit; text-align: left; cursor: zoom-in; }
    .au-captura img { display: block; width: 100%; height: 96px; object-fit: cover; object-position: top; background: var(--color-panel-alt); }
    .au-captura span { padding: 0 8px 6px; font-size: 0.75rem; }
    .au-visor { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; padding: 24px; background: rgba(23, 36, 58, 0.75); }
    .au-visor figure { display: flex; max-width: min(1200px, 100%); max-height: 100%; flex-direction: column; gap: 8px; margin: 0; }
    .au-visor img { max-height: calc(100vh - 120px); border-radius: 8px; background: #fff; object-fit: contain; }
    .au-visor figcaption { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: #fff; font-size: 0.85rem; }
    .au-comp th, .au-comp td { padding: 6px 10px; }
  `,
  template: `
    <app-encabezado titulo="Automatizaciones" bajada="El avance de cada ejecución y lo que hacen los bots en AGIP y ARBA. El único que cambia algo es el que sube el TXT final a e-ARCIBA (desde Depuración). Ninguno presenta nada." />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <section class="au-estado" aria-label="Estado" data-tour="estado-bots">
      <div class="au-dato">
        <app-icono nombre="conexion" />
        <div>
          <small>Conexión con AGIP</small>
          @if (agip() === null) { <span class="sk" style="width: 120px; height: 16px"></span> }
          @else { <span class="pg-punto" [attr.data-estado]="agip() ? 'ok' : 'aviso'">{{ agip() ? 'Cuenta cargada' : 'Falta la cuenta' }}</span> }
        </div>
      </div>
      <div class="au-dato">
        <app-icono nombre="navegador" />
        <div>
          <small>Navegador</small>
          <span class="pg-punto" [attr.data-estado]="botCorriendo() ? 'acento' : ''">
            {{ botCorriendo() ? 'Abierto, trabajando' : 'Cerrado' }}{{ oculto() ? ' · oculto' : '' }}
          </span>
        </div>
      </div>
      <div class="au-dato">
        <app-icono nombre="lista" />
        <div class="min-w-0">
          <small>Etapa actual</small>
          <span class="block truncate text-sm font-semibold" [title]="etapaActual()">{{ etapaActual() }}</span>
        </div>
      </div>
      <div class="au-dato">
        <app-icono nombre="candado" />
        <div>
          <small>Presentación</small>
          <span class="pg-punto" data-estado="aviso">Siempre a mano</span>
        </div>
      </div>
    </section>

    <div class="au-grilla">
      <section class="mf-panel flex flex-col gap-3" aria-labelledby="t-ejecucion" data-tour="seguimiento">
        @if (proceso.actual(); as p) {
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 id="t-ejecucion" class="m-0 text-lg font-bold">{{ p.titulo }}@if (p.periodo !== 'general') { · {{ nombre(p.periodo) }} }</h2>
              <p class="mf-sub m-0 mt-1">
                <span [class]="'mf-badge ' + estados[p.estado].clase">{{ estados[p.estado].texto }}</span>
                Empezó {{ p.inicio | date: 'dd/MM/yyyy HH:mm' }}@if (p.fin) { · terminó {{ p.fin | date: 'HH:mm' }} }
              </p>
            </div>
            <div class="flex gap-2">
              @if (p.estado === 'corriendo') {
                <button type="button" class="mf-btn mf-btn-peligro mf-btn-chico" [disabled]="p.cancelar_pedido" (click)="proceso.cancelar()">{{ p.cancelar_pedido ? 'Cancelando…' : 'Cancelar' }}</button>
              } @else {
                <a class="mf-btn mf-btn-suave mf-btn-chico" [routerLink]="['/historial', p.id]">Ver detalle</a>
              }
            </div>
          </div>

          @if (p.total && p.estado === 'corriendo') {
            <div>
              <div class="mb-1 flex justify-between text-xs"><span class="mf-tenue">{{ p.paso }}</span><span class="font-bold">{{ porcentaje(p) }}%</span></div>
              <div class="pr-barra" role="progressbar" aria-label="Avance" [attr.aria-valuenow]="p.actual" aria-valuemin="0" [attr.aria-valuemax]="p.total"><span [style.width.%]="porcentaje(p)"></span></div>
            </div>
          }
          @if (p.etapas?.length) { <app-etapas [etapas]="p.etapas!" /> }

          @if (errores(p).length) { <app-alerta nivel="error" [mensajes]="errores(p)" /> }

          <details [open]="p.estado === 'corriendo' || !p.etapas?.length">
            <summary class="cursor-pointer text-sm font-semibold">Registro de acciones ({{ p.registro.length }})</summary>
            <ol class="pr-registro mt-2" aria-label="Registro de acciones" aria-live="polite">
              @for (l of p.registro; track $index) { <li [attr.data-nivel]="l.nivel"><time>{{ l.hora }}</time>{{ l.texto }}</li> }
            </ol>
          </details>
        } @else if (proceso.actual() === null && proceso.consultado()) {
          <h2 id="t-ejecucion" class="sr-only">Ejecución</h2>
          <app-vacio titulo="No hay nada en curso" texto="Cuando inicies una ejecución o corras un bot, vas a ver acá cada etapa y lo que va haciendo." icono="automatizacion" accion="Nueva ejecución" ruta="/nueva-ejecucion" />
        } @else {
          <app-esqueleto [cantidad]="6" />
        }
      </section>

      <div class="flex min-w-0 flex-col gap-4">
        <section class="mf-panel flex flex-col gap-3" aria-labelledby="t-bots" data-tour="bots">
          <div class="flex items-start justify-between gap-2">
            <div>
              <h2 id="t-bots" class="m-0 text-lg font-bold">Bots de AGIP</h2>
              <p class="mf-sub m-0 mt-1">Abren Chrome en esta PC. Si AGIP pide un captcha o un código, lo resolvés vos en esa ventana.</p>
            </div>
            <span class="mf-badge mf-badge-ok" title="No crean, no importan ni presentan nada">Solo leen</span>
          </div>
          <div class="au-bots">
            <div class="au-bot">
              <h3>Probar ingreso</h3>
              <p class="mf-sub m-0 flex-1 text-xs">Entra con la cuenta, elige la empresa y guarda una captura.</p>
              <button type="button" class="mf-btn mf-btn-suave mf-btn-chico self-start" [disabled]="!!motivo()" [title]="motivo()" (click)="correr('probar')">Probar</button>
            </div>
            <div class="au-bot">
              <h3>Consultar e-ARCIBA</h3>
              <p class="mf-sub m-0 flex-1 text-xs">Lee el estado y los totales de cada DDJJ. No toca nada.</p>
              <button type="button" class="mf-btn mf-btn-chico self-start" [disabled]="!!motivo()" [title]="motivo()" (click)="correr('earciba')">Consultar</button>
            </div>
          </div>
          @if (agip() === false) { <p class="mf-ayuda m-0">Primero cargá la cuenta de AGIP en <a routerLink="/configuracion/credenciales">Configuración</a>.</p> }
          <p class="mf-ayuda m-0 flex items-center gap-1"><app-icono nombre="candado" [tamano]="13" /> Importar crea un borrador en e-ARCIBA: falta habilitarlo y necesita tu autorización.</p>
        </section>

        @if (periodo.id()) {
          <section class="mf-panel flex flex-col gap-2" aria-labelledby="t-comp">
            <h2 id="t-comp" class="m-0 text-lg font-bold">{{ periodo.nombre() }} en e-ARCIBA</h2>
            @if (enEarciba(); as e) {
              @if (e.ddjj; as d) {
                <p class="mf-sub m-0">Consultado el {{ e.consultado | date: 'dd/MM/yyyy HH:mm' }} · DDJJ {{ d.estado || 'sin estado' }}{{ d.presentada ? ', presentada' : '' }}</p>
                <div class="mf-scroll">
                  <table class="mf-tabla au-comp">
                    <thead><tr><th></th><th class="num">e-ARCIBA</th><th class="num">Nuestro</th></tr></thead>
                    <tbody>
                      <tr><td>Operaciones</td><td class="num">{{ d.operaciones ?? '—' }}</td><td class="num">{{ e.nuestro.operaciones }}</td></tr>
                      <tr><td>Importe operaciones</td><td class="num">{{ d.importe_operaciones !== null ? (d.importe_operaciones | currency: 'ARS' : '$ ') : '—' }}</td><td class="num">{{ e.nuestro.importe_operaciones | currency: 'ARS' : '$ ' }}</td></tr>
                      <tr><td>Notas de crédito</td><td class="num">{{ d.notas ?? '—' }}</td><td class="num">{{ e.nuestro.notas }}</td></tr>
                      <tr><td>A pagar</td><td class="num">{{ d.a_pagar !== null ? (d.a_pagar | currency: 'ARS' : '$ ') : '—' }}</td><td class="num">{{ e.nuestro.a_pagar | currency: 'ARS' : '$ ' }}</td></tr>
                    </tbody>
                  </table>
                </div>
              } @else if (e.consultado) {
                <p class="mf-sub m-0">En la última consulta ({{ e.consultado | date: 'dd/MM/yyyy HH:mm' }}) no había DDJJ de este período.</p>
              } @else {
                <p class="mf-sub m-0">Todavía no se consultó e-ARCIBA. Usá «Consultar» arriba o tildá la comparación al iniciar una ejecución.</p>
              }
            } @else { <app-esqueleto [cantidad]="3" /> }
          </section>
        }
      </div>
    </div>

    <section class="mf-panel" aria-labelledby="t-evidencias" data-tour="evidencias">
      <div class="mf-panel-titulo">
        <h2 id="t-evidencias">Evidencias</h2>
        <span class="mf-sub">Capturas que guardó el navegador en cada paso</span>
      </div>
      @if (evidencias(); as lista) {
        @if (lista.length) {
          <div class="au-capturas">
            @for (c of lista; track c.carpeta + c.archivo) {
              <button type="button" class="au-captura" (click)="ampliada.set(c)" [attr.aria-label]="'Ver captura ' + c.nombre">
                <img [src]="url(c)" alt="" loading="lazy" />
                <span><strong class="block truncate">{{ c.nombre }}</strong><span class="mf-tenue !p-0">{{ c.fecha | date: 'dd/MM HH:mm' }}</span></span>
              </button>
            }
          </div>
        } @else {
          <app-vacio titulo="Sin capturas todavía" texto="Cuando un bot entra a AGIP guarda una captura de cada pantalla importante. Van a aparecer acá." icono="imagen" />
        }
      } @else { <app-esqueleto [cantidad]="2" [alto]="96" /> }
    </section>

    @if (ampliada(); as c) {
      <div class="au-visor" role="dialog" aria-modal="true" [attr.aria-label]="c.nombre" (click)="ampliada.set(null)" (keydown.escape)="ampliada.set(null)" tabindex="-1">
        <figure (click)="$event.stopPropagation()">
          <img [src]="url(c)" [alt]="c.nombre" />
          <figcaption>
            <span>{{ c.nombre }} · {{ c.fecha | date: 'dd/MM/yyyy HH:mm:ss' }}</span>
            <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="ampliada.set(null)">Cerrar</button>
          </figcaption>
        </figure>
      </div>
    }
  `,
})
export class Automatizacion {
  private readonly servicio = inject(AutomatizacionService);
  private readonly config = inject(ConfiguracionService);
  private readonly toast = inject(ToastService);
  protected readonly proceso = inject(ProcesoService);
  protected readonly periodo = inject(PeriodoActivoService);
  protected readonly estados = ESTADOS;
  protected readonly nombre = nombrePeriodo;
  protected readonly error = signal<string[]>([]);
  protected readonly agip = signal<boolean | null>(null);
  protected readonly oculto = signal(false);
  protected readonly evidencias = signal<Evidencia[] | null>(null);
  protected readonly enEarciba = signal<EnEarciba | null>(null);
  protected readonly ampliada = signal<Evidencia | null>(null);

  /** Un bot que abre el navegador: los de AGIP o una ejecución en su etapa de comparación. */
  protected readonly botCorriendo = computed(() => {
    const p = this.proceso.actual();
    if (p?.estado !== 'corriendo') return false;
    return p.periodo === 'general' || p.etapas?.[4]?.estado === 'corriendo';
  });
  protected readonly etapaActual = computed(() => {
    const p = this.proceso.actual();
    if (!p) return 'Sin procesos';
    if (p.estado !== 'corriendo') return ESTADOS[p.estado].texto;
    return p.etapas?.find((e) => e.estado === 'corriendo')?.nombre ?? p.paso;
  });
  protected readonly motivo = computed(() =>
    this.agip() === false ? 'Primero cargá la cuenta de AGIP en Configuración' : this.proceso.corriendo() ? 'Hay otro proceso en curso' : '',
  );

  constructor() {
    Promise.all([this.config.credenciales(), this.config.ajustes()]).then(
      ([c, a]) => {
        this.agip.set(!!c.find((x) => x.sistema === 'agip')?.tiene_clave);
        this.oculto.set(a.navegador_oculto);
      },
      (e) => this.error.set(explicar(e)),
    );
    void this.cargarEvidencias();
    effect(() => {
      const id = this.periodo.id();
      if (id) untracked(() => void this.cargarEarciba(id));
    });
    // Al terminar algo: nuevas capturas y, quizás, una nueva lectura de e-ARCIBA.
    const dejar = this.proceso.escuchar(() => {
      void this.cargarEvidencias();
      const id = this.periodo.id();
      if (id) void this.cargarEarciba(id);
    });
    inject(DestroyRef).onDestroy(dejar);
  }

  protected porcentaje(p: Proceso) {
    return p.total ? Math.round((p.actual / p.total) * 100) : 0;
  }

  protected errores(p: Proceso) {
    return p.registro.filter((l) => l.nivel === 'error').map((l) => l.texto);
  }

  protected url(e: Evidencia) {
    return this.servicio.urlEvidencia(e);
  }

  protected async correr(bot: 'probar' | 'earciba') {
    try {
      await (bot === 'probar' ? this.proceso.probarAgip() : this.proceso.consultarEarciba());
      this.toast.info(bot === 'probar' ? 'Probando el ingreso' : 'Consultando e-ARCIBA', 'Se abre Chrome en esta PC. No cierres la ventana hasta que termine.');
    } catch (e) {
      this.error.set(explicar(e));
    }
  }

  private async cargarEvidencias() {
    try {
      this.evidencias.set((await this.servicio.evidencias()).slice(0, 24));
    } catch {
      this.evidencias.set([]);
    }
  }

  private async cargarEarciba(id: string) {
    this.enEarciba.set(null);
    try {
      this.enEarciba.set(await this.servicio.enEarciba(id));
    } catch (e) {
      this.error.set(explicar(e));
    }
  }
}
