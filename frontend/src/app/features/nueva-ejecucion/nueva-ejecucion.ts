import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { explicar } from '../../core/services/api';
import { EjecucionesService } from '../../core/services/arciba.service';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { ProcesoService } from '../../core/services/proceso.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { ArcibaService } from '../arciba/arciba.service';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { Resumen, nombrePeriodo } from '../../shared/models/modelos';
import { NuevaEjecucionEstado, Tipo } from './nueva-ejecucion.estado';

interface Ranura {
  tipo: Tipo;
  titulo: string;
  nota: string;
  /** Solo Excel (.xlsx): el Libro Mayor. */
  soloXlsx?: boolean;
}

const RANURAS: Ranura[] = [
  { tipo: 'RP', titulo: 'TXT de SAP', nota: 'El TXT de SAP con percepciones y retenciones, en formato AGIP (226 caracteres por línea).' },
  { tipo: 'LM', titulo: 'Libro Mayor ARCIBA', nota: 'El Excel del mayor que se exporta de SAP. De acá salen las notas de crédito: no hace falta otro archivo.', soloXlsx: true },
];

const ETAPAS = [
  'Lectura de archivos',
  'Notas de crédito del Libro Mayor',
  'Clasificación de contribuyentes',
  'Generación y control del TXT',
];

/**
 * Nueva ejecución: elegir el período, cargar los archivos, ver el resumen e iniciar.
 * Crea el período si no existe, sube los archivos y arranca la ejecución completa.
 */
@Component({
  imports: [Alerta, ConfirmModal, DecimalPipe, Encabezado, Icono],
  styles: `
    .ne-grilla { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 18px; align-items: start; }
    @media (max-width: 1100px) { .ne-grilla { grid-template-columns: minmax(0, 1fr); } }
    .ne-paso { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; font-size: 1rem; font-weight: 800; }
    .ne-num { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--color-marino); color: #fff; font-size: 0.78rem; }
    .ne-ranuras { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 760px) { .ne-ranuras { grid-template-columns: minmax(0, 1fr); } }
    .ne-zona { display: flex; min-height: 150px; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 16px; border: 2px dashed #c6d2e1; border-radius: 10px; background: #fafbfd; text-align: center; cursor: pointer; }
    .ne-zona:hover, .ne-zona.encima { border-color: var(--color-acento); background: var(--color-info-suave); }
    .ne-zona:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
    .ne-zona strong { font-size: 0.95rem; }
    .ne-zona p { margin: 0; color: var(--color-tenue); font-size: 0.8rem; }
    .ne-zona .ic { color: var(--color-acento); }
    .ne-zona.deshabilitada { cursor: not-allowed; opacity: 0.75; background: var(--color-panel-alt); }
    .ne-zona.deshabilitada:hover { border-color: #c6d2e1; background: var(--color-panel-alt); }
    .ne-zona.deshabilitada .ic { color: var(--color-tenue); }
    .ne-archivo { display: flex; min-height: 150px; flex-direction: column; gap: 10px; padding: 14px; border: 1px solid var(--color-borde); border-radius: 10px; background: #fff; }
    .ne-archivo.error { border-color: var(--color-error-borde); background: var(--color-error-suave); }
    .ne-archivo-cab { display: flex; align-items: flex-start; gap: 10px; }
    .ne-ext { display: grid; flex: none; place-items: center; width: 42px; height: 42px; border-radius: 8px; background: var(--color-info-suave); color: var(--color-acento-texto); font-size: 0.7rem; font-weight: 800; }
    .ne-archivo-nombre { min-width: 0; flex: 1; }
    .ne-archivo-nombre strong { display: block; overflow: hidden; font-size: 0.9rem; text-overflow: ellipsis; white-space: nowrap; }
    .ne-archivo-nombre span { color: var(--color-tenue); font-size: 0.78rem; }
    .ne-datos { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 0; color: var(--color-tenue); font-size: 0.8rem; }
    .ne-datos b { color: var(--color-texto); font-weight: 700; }
    .ne-botones { display: flex; gap: 8px; margin-top: auto; }
    .ne-resumen { position: sticky; top: 0; display: flex; flex-direction: column; gap: 14px; }
    .ne-lista { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; font-size: 0.86rem; }
    .ne-lista li { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border: 1px solid var(--color-borde); border-radius: 8px; background: var(--color-panel-alt); font-weight: 600; }
    .ne-marca { display: grid; flex: none; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--color-borde); color: var(--color-tenue); }
    .ne-marca.si { background: var(--color-ok-suave); color: var(--color-ok); }
    .ne-marca.no { background: var(--color-error-suave); color: var(--color-error); }
    .ne-falta { color: var(--color-error-texto); font-size: 0.8rem; font-weight: 700; }
    .ne-etapas { display: flex; flex-direction: column; gap: 7px; margin: 0; padding: 0; list-style: none; color: var(--color-texto); font-size: 0.84rem; }
    .ne-etapas li { display: flex; align-items: center; gap: 10px; }
    .ne-etapas span { display: grid; flex: none; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--color-info-suave); color: var(--color-acento-texto); font-size: 0.72rem; font-weight: 800; }
    .ne-sep { height: 1px; margin: 0; border: 0; background: var(--color-borde); }
  `,
  template: `
    <app-encabezado titulo="ARCIBA · Carga de archivos" bajada="AGIP · Materiales San Fernando. Cargá el TXT de SAP y el Libro Mayor del mes: el período sale de las fechas de los dos. Lo elegido queda guardado aunque vayas a otra sección." />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <div class="ne-grilla">
      <div class="flex min-w-0 flex-col gap-4">
        <section class="mf-panel" aria-labelledby="t-archivos" data-tour="archivos">
          <h2 id="t-archivos" class="ne-paso"><span class="ne-num">1</span> Archivos</h2>
          <div class="ne-ranuras">
            @for (r of ranuras; track r.tipo) {
                @if (archivo(r.tipo); as f) {
                  <div class="ne-archivo" [class.error]="estado(r.tipo) === 'error'" role="group" [attr.aria-label]="r.titulo">
                    <div class="ne-archivo-cab">
                      <span class="ne-ext" aria-hidden="true">{{ extension(f) }}</span>
                      <span class="ne-archivo-nombre">
                        <span>{{ r.titulo }}</span>
                        <strong [title]="f.name">{{ f.name }}</strong>
                      </span>
                      @switch (estado(r.tipo)) {
                        @case ('leyendo') { <span class="mf-badge mf-badge-acento">Leyendo…</span> }
                        @case ('listo') { <span class="mf-badge mf-badge-ok">Listo</span> }
                        @case ('error') { <span class="mf-badge mf-badge-error">Con error</span> }
                      }
                      <button type="button" class="mf-x" [attr.aria-label]="'Quitar ' + r.titulo" title="Quitar" (click)="quitar(r.tipo)">×</button>
                    </div>
                    <p class="ne-datos">
                      <span>Tamaño <b>{{ tamano(f) }}</b></span>
                      @if (detecciones()[r.tipo]; as d) {
                        <span>Líneas <b>{{ d.lineas | number }}</b></span>
                        @if (d.periodo) { <span>Período <b>{{ nombre(d.periodo) }}</b></span> }
                      }
                    </p>
                    @if (fallas()[r.tipo]; as m) { <p class="m-0 text-sm text-[var(--color-error-texto)]">{{ m }}</p> }
                    <div class="ne-botones">
                      <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="entrada.click()"><app-icono nombre="refrescar" [tamano]="15" /> Reemplazar</button>
                    </div>
                    <input #entrada type="file" hidden [attr.accept]="acepta(r)" (change)="elegir($event, r)" />
                  </div>
                } @else {
                  <div class="ne-zona" [class.encima]="encima() === r.tipo" role="button" tabindex="0" [attr.aria-label]="'Cargar ' + r.titulo"
                    (click)="entrada.click()" (keydown.enter)="entrada.click()" (keydown.space)="$event.preventDefault(); entrada.click()"
                    (dragover)="sobre($event, r.tipo)" (dragleave)="encima.set(null)" (drop)="soltar($event, r)">
                    <app-icono class="ic" [nombre]="r.soloXlsx ? 'planilla' : 'subir'" [tamano]="28" [trazo]="1.75" />
                    <strong>{{ r.titulo }}<span class="text-[var(--color-error)]" title="Obligatorio"> *</span></strong>
                    <p>{{ r.nota }}</p>
                    <p><span class="text-[var(--color-acento-texto)] font-semibold">Arrastralo acá</span> o hacé clic para elegirlo</p>
                    <input #entrada type="file" hidden [attr.accept]="acepta(r)" (change)="elegir($event, r)" />
                  </div>
                }
            }
          </div>
        </section>

        <section class="mf-panel" aria-labelledby="t-periodo" data-tour="periodo">
          <h2 id="t-periodo" class="ne-paso"><span class="ne-num">2</span> Período fiscal</h2>
          @if (periodoDetectado(); as d) {
            <p class="m-0 flex flex-wrap items-center gap-2"><strong class="text-lg">{{ nombre(d) }}</strong>
              <span class="mf-sub">sale de las fechas {{ fuentes() }}</span></p>
          } @else {
            <p class="mf-sub m-0">Cargá el TXT de SAP y el Libro Mayor: el período sale de sus fechas.</p>
          }
          @for (a of avisos(); track a) { <div class="mt-2"><app-alerta nivel="aviso" [mensajes]="[a]" /></div> }
        </section>

      </div>

      <aside class="mf-panel ne-resumen" aria-labelledby="t-resumen" data-tour="resumen">
        <h2 id="t-resumen" class="m-0 text-base font-extrabold">Resumen antes de iniciar</h2>
        <dl class="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt class="mf-tenue">Cliente</dt><dd class="m-0 font-bold">Materiales San Fernando</dd>
          <dt class="mf-tenue">Período</dt><dd class="m-0 font-bold">{{ periodoDetectado() ? nombre(periodoId()) : 'Sale de los archivos' }}</dd>
          @if (existente(); as e) { <dt class="mf-tenue">Ya existe</dt><dd class="m-0">Con archivos: se reemplazan</dd> }
        </dl>
        <hr class="ne-sep" />
        <ul class="ne-lista" aria-label="Archivos">
          @for (r of ranuras; track r.tipo) {
            <li>
              @let e = archivo(r.tipo) ? estado(r.tipo) : 'falta';
              <span class="ne-marca" [class.si]="e === 'listo'" [class.no]="e === 'falta' || e === 'error'" aria-hidden="true">
                @if (e === 'leyendo') { … } @else { <app-icono [nombre]="e === 'listo' ? 'ok' : 'cerrar'" [tamano]="13" [trazo]="3" /> }</span>
              <span class="flex-1">{{ r.titulo }}</span>
              @switch (e) {
                @case ('falta') { <span class="ne-falta">Falta</span> }
                @case ('error') { <span class="ne-falta">Con error</span> }
                @case ('leyendo') { <span class="mf-tenue">Leyendo…</span> }
                @default { <span class="mf-tenue">{{ detecciones()[r.tipo]?.lineas | number }} líneas</span> }
              }
            </li>
          }
        </ul>
        <hr class="ne-sep" />
        <div>
          <p class="m-0 mb-2 text-sm font-bold">Qué va a hacer</p>
          <ol class="ne-etapas">@for (e of etapas; track e) { <li><span aria-hidden="true">{{ $index + 1 }}</span>{{ e }}</li> }</ol>
          <p class="mf-ayuda m-0 mt-3">Después revisás y aprobás, y recién ahí el bot sube el TXT. La presentación la hace siempre una persona.</p>
        </div>
        <button type="button" class="mf-btn mf-btn-grande w-full" [disabled]="!listo()" (click)="pedirConfirmacion()">
          <app-icono nombre="iniciar" [tamano]="16" />
          {{ trabajando() ? 'Cargando los archivos…' : proceso.corriendo() ? 'Hay un proceso en curso' : 'Procesar archivos' }}
        </button>
      </aside>
    </div>

    <app-confirm-modal [(abierto)]="confirmar" [titulo]="'¿Procesar los archivos de ' + nombre(periodoId()) + '?'" textoConfirmar="Procesar" (confirmado)="ejecutar()">
      Se van a cargar {{ cantidad() }} {{ cantidad() === 1 ? 'archivo' : 'archivos' }} y correr todas las etapas.
      @if (existente()) {
        <strong class="mt-2 block text-[var(--color-aviso-texto)]">
          {{ nombre(periodoId()) }} ya tiene archivos: se reemplazan.
        </strong>
      }
    </app-confirm-modal>
  `,
})
export class NuevaEjecucion {
  private readonly servicio = inject(EjecucionesService);
  private readonly periodos = inject(PeriodoActivoService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly arciba = inject(ArcibaService);
  protected readonly proceso = inject(ProcesoService);

  protected readonly ranuras = RANURAS;
  protected readonly etapas = ETAPAS;
  protected readonly nombre = nombrePeriodo;
  protected readonly error = signal<string[]>([]);
  private readonly guardado = inject(NuevaEjecucionEstado);
  protected readonly archivos = this.guardado.archivos;
  protected readonly detecciones = this.guardado.detecciones;
  protected readonly fallas = this.guardado.fallas;
  protected readonly encima = signal<Tipo | null>(null);
  protected readonly trabajando = signal(false);
  protected readonly confirmar = signal(false);
  protected readonly existente = signal<Resumen | null>(null);

  private readonly hoy = new Date();
  protected readonly anioMax = this.hoy.getFullYear();
  protected readonly mesMax = this.hoy.getMonth() + 1;

  /** El período de los archivos: el del TXT de SAP o, si no está, el del Libro Mayor. */
  protected readonly periodoDetectado = computed(() => this.detecciones().RP?.periodo ?? this.detecciones().LM?.periodo ?? null);
  protected readonly periodoId = computed(() => this.periodoDetectado() ?? '');
  protected readonly fuentes = computed(() => {
    const d = this.detecciones();
    return [d.RP?.periodo && 'del TXT de SAP', d.LM?.periodo && 'del Libro Mayor'].filter(Boolean).join(' y ');
  });
  /** El TXT y el mayor de meses distintos: no se decide sola. */
  protected readonly distintos = computed(() => {
    const d = this.detecciones();
    return !!(d.RP?.periodo && d.LM?.periodo && d.RP.periodo !== d.LM.periodo);
  });
  protected readonly cantidad = computed(() => Object.keys(this.archivos()).length);
  protected readonly obligatoriosOk = computed(() => {
    const a = this.archivos();
    return !!(a.RP && a.LM);
  });
  protected readonly listo = computed(
    () =>
      this.obligatoriosOk() &&
      !!this.periodoDetectado() &&
      !this.distintos() &&
      !this.trabajando() &&
      !this.proceso.corriendo() &&
      Object.keys(this.archivos()).every((t) => this.estado(t as Tipo) === 'listo'),
  );
  /** Lo que no cierra: fechas de varios meses o un mes distinto al elegido. No se decide sola. */
  protected readonly avisos = computed(() => {
    const avisos: string[] = [];
    if (this.distintos()) {
      const d = this.detecciones();
      avisos.push(`El TXT de SAP es de ${nombrePeriodo(d.RP!.periodo!)} y el Libro Mayor de ${nombrePeriodo(d.LM!.periodo!)}: tienen que ser del mismo mes.`);
    }
    for (const r of RANURAS) {
      const d = this.detecciones()[r.tipo];
      if (!d) continue;
      if (d.meses.length > 1) {
        const lista = d.meses.map((m) => `${nombrePeriodo(m.periodo)} (${m.lineas})`).join(', ');
        if (r.tipo === 'RP') avisos.push(`${r.titulo}: trae fechas de ${d.meses.length} meses (${lista}). Se toma ${nombrePeriodo(d.periodo!)}.`);
      }
    }
    return avisos;
  });

  protected archivo(tipo: Tipo): File | undefined {
    return this.archivos()[tipo];
  }

  protected acepta(r: Ranura) {
    return r.soloXlsx ? '.xlsx' : '.txt,text/plain';
  }

  protected estado(tipo: Tipo): 'leyendo' | 'listo' | 'error' {
    if (this.fallas()[tipo]) return 'error';
    return this.detecciones()[tipo] ? 'listo' : 'leyendo';
  }

  protected extension(f: File) {
    return /\.xlsx$/i.test(f.name) ? 'XLSX' : 'TXT';
  }

  protected tamano(f: File) {
    if (f.size < 1024) return `${f.size} B`;
    if (f.size < 1024 * 1024) return `${(f.size / 1024).toFixed(1).replace('.', ',')} KB`;
    return `${(f.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  }

  protected sobre(evento: DragEvent, tipo: Tipo) {
    evento.preventDefault();
    if (evento.dataTransfer?.types.includes('Files')) this.encima.set(tipo);
  }

  protected soltar(evento: DragEvent, r: Ranura) {
    evento.preventDefault();
    this.encima.set(null);
    const archivos = Array.from(evento.dataTransfer?.files ?? []);
    if (archivos.length > 1) {
      this.toast.aviso('Soltá un solo archivo', 'Cada cuadro lleva un archivo.');
      return;
    }
    if (archivos[0]) void this.poner(r, archivos[0]);
  }

  protected elegir(evento: Event, r: Ranura) {
    const control = evento.target as HTMLInputElement;
    const archivo = control.files?.[0];
    control.value = '';
    if (archivo) void this.poner(r, archivo);
  }

  protected quitar(tipo: Tipo) {
    const sin = <T,>(o: Partial<Record<Tipo, T>>) => {
      const { [tipo]: _, ...resto } = o;
      return resto as Partial<Record<Tipo, T>>;
    };
    this.archivos.update(sin);
    this.detecciones.update(sin);
    this.fallas.update(sin);
  }

  private async poner(r: Ranura, archivo: File) {
    const valido = r.soloXlsx ? /\.xlsx$/i : /\.txt$/i;
    if (!valido.test(archivo.name)) {
      const pide = r.soloXlsx ? 'Tiene que ser un Excel .xlsx' : 'Tiene que ser un .txt';
      this.toast.error(pide, `«${archivo.name}» no sirve para ${r.titulo}.`);
      return;
    }
    if (!archivo.size) {
      this.toast.error('El archivo está vacío', `«${archivo.name}» no tiene contenido.`);
      return;
    }
    this.quitar(r.tipo);
    this.archivos.update((a) => ({ ...a, [r.tipo]: archivo }));
    try {
      const d = await this.servicio.detectar(r.tipo, archivo);
      if (this.archivos()[r.tipo] !== archivo) return; // lo quitaron o reemplazaron mientras se leía
      this.detecciones.update((x) => ({ ...x, [r.tipo]: d }));
    } catch (e) {
      if (this.archivos()[r.tipo] === archivo) this.fallas.update((x) => ({ ...x, [r.tipo]: explicar(e).join(' ') }));
    }
  }

  protected async pedirConfirmacion() {
    this.error.set([]);
    if (this.periodoId() > `${this.anioMax}-${String(this.mesMax).padStart(2, '0')}`) {
      this.error.set(['No se puede procesar un mes futuro.']);
      return;
    }
    const e = await this.servicio.periodo(this.periodoId()).catch(() => null);
    const a = this.archivos();
    const pisa = !!e && !!(a.RP && (e.archivos.P || e.archivos.R));
    this.existente.set(pisa ? e : null);
    this.confirmar.set(true);
  }

  protected async ejecutar() {
    const id = this.periodoId();
    this.trabajando.set(true);
    try {
      await this.servicio.asegurarPeriodo(id);
      // El Libro Mayor va último: se cruza contra lo que ya está cargado.
      for (const tipo of ['RP', 'LM'] as Tipo[]) {
        const archivo = this.archivos()[tipo];
        if (archivo) await this.servicio.subir(id, tipo, archivo);
      }
      await this.proceso.iniciar(id, false);
      this.guardado.limpiar();
      this.periodos.elegir(id);
      void this.periodos.refrescar();
      void this.arciba.cargar(1);
      this.toast.info(`Archivos de ${nombrePeriodo(id)} procesados`, 'Revisá lo que encontró en Conciliación.');
      await this.router.navigate(['/arciba/conciliacion']);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.trabajando.set(false);
    }
  }
}
