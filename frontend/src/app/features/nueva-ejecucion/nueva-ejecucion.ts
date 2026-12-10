import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { explicar } from '../../core/services/api';
import { ConfiguracionService, EjecucionesService } from '../../core/services/arciba.service';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { ProcesoService } from '../../core/services/proceso.service';
import { ToastService } from '../../core/services/toast.service';
import { Alerta } from '../../shared/components/alerta';
import { ConfirmModal } from '../../shared/components/confirm-modal';
import { Encabezado } from '../../shared/components/encabezado';
import { Icono } from '../../shared/components/icono';
import { Deteccion, Resumen, nombrePeriodo, nombresMeses } from '../../shared/models/modelos';

type Tipo = 'RP' | 'NC' | 'P' | 'R';

interface Ranura {
  tipo: Tipo;
  titulo: string;
  nota: string;
  excel: boolean;
}

const RANURAS: Ranura[] = [
  { tipo: 'RP', titulo: 'TXT de operaciones', nota: 'El TXT de SAP con percepciones y retenciones, en formato AGIP (226 caracteres por línea).', excel: false },
  { tipo: 'NC', titulo: 'Notas de crédito', nota: 'TXT de notas de crédito en formato AGIP (119 caracteres por línea). Opcional.', excel: false },
  { tipo: 'P', titulo: 'Percepciones en Excel', nota: 'Solo si no vinieron en el TXT.', excel: true },
  { tipo: 'R', titulo: 'Retenciones en Excel', nota: 'Solo si no vinieron en el TXT.', excel: true },
];

const ETAPAS = [
  'Lectura de archivos',
  'Conciliación de notas de crédito',
  'Clasificación de contribuyentes',
  'Generación y control del TXT',
  'Comparación con e-ARCIBA (solo lee)',
];

/**
 * Nueva ejecución: elegir el período, cargar los archivos, ver el resumen e iniciar.
 * Crea el período si no existe, sube los archivos y arranca la ejecución completa.
 */
@Component({
  imports: [Alerta, ConfirmModal, DecimalPipe, Encabezado, FormsModule, Icono, RouterLink],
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
    .ne-lista li { display: flex; align-items: center; gap: 8px; }
    .ne-lista .si { color: var(--color-ok); }
    .ne-lista .no { color: var(--color-tenue); }
    .ne-etapas { margin: 0; padding-left: 20px; color: var(--color-tenue); font-size: 0.82rem; }
    .ne-sep { height: 1px; margin: 0; border: 0; background: var(--color-borde); }
  `,
  template: `
    <app-encabezado titulo="ARCIBA · Nueva ejecución" bajada="AGIP: cargá los archivos del mes. El período sale de las fechas del archivo y el proceso corre solo hasta donde falte una decisión." />

    @if (error().length) { <app-alerta nivel="error" [mensajes]="error()" [descartable]="true" (cerrado)="error.set([])" /> }

    <div class="ne-grilla">
      <div class="flex min-w-0 flex-col gap-4">
        <section class="mf-panel" aria-labelledby="t-archivos" data-tour="archivos">
          <h2 id="t-archivos" class="ne-paso"><span class="ne-num">1</span> Archivos</h2>
          <div class="ne-ranuras">
            @for (r of ranuras; track r.tipo) {
              @if (r.tipo === 'RP' || r.tipo === 'NC' || conExcel()) {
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
                      <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [attr.aria-label]="'Quitar ' + r.titulo" (click)="quitar(r.tipo)"><app-icono nombre="basura" [tamano]="15" /> Quitar</button>
                    </div>
                    <input #entrada type="file" hidden [attr.accept]="r.excel ? '.xlsx,.txt' : '.txt,text/plain'" (change)="elegir($event, r)" />
                  </div>
                } @else {
                  <div class="ne-zona" [class.encima]="encima() === r.tipo" role="button" tabindex="0" [attr.aria-label]="'Cargar ' + r.titulo"
                    (click)="entrada.click()" (keydown.enter)="entrada.click()" (keydown.space)="$event.preventDefault(); entrada.click()"
                    (dragover)="sobre($event, r.tipo)" (dragleave)="encima.set(null)" (drop)="soltar($event, r)">
                    <app-icono class="ic" [nombre]="r.excel ? 'planilla' : 'subir'" [tamano]="28" [trazo]="1.75" />
                    <strong>{{ r.titulo }}@if (r.tipo === 'RP' && !conExcel()) { <span class="text-[var(--color-error)]" title="Obligatorio"> *</span> }</strong>
                    <p>{{ r.nota }}</p>
                    <p><span class="text-[var(--color-acento-texto)] font-semibold">Arrastralo acá</span> o hacé clic para elegirlo</p>
                    <input #entrada type="file" hidden [attr.accept]="r.excel ? '.xlsx,.txt' : '.txt,text/plain'" (change)="elegir($event, r)" />
                  </div>
                }
              }
            }
            <div class="ne-zona deshabilitada" aria-disabled="true" title="Todavía no disponible">
              <app-icono class="ic" nombre="planilla" [tamano]="28" [trazo]="1.75" />
              <strong>Excel del mayor contable</strong>
              <p>Todavía no se puede usar: falta un ejemplo real para conocer sus columnas.</p>
              <span class="mf-badge mf-badge-tenue">Próximamente</span>
            </div>
          </div>
          <label class="mf-check mt-3">
            <input type="checkbox" [ngModel]="conExcel()" (ngModelChange)="conExcel.set($event)" />
            <span>Las percepciones o retenciones vinieron en Excel</span>
          </label>
        </section>

        <section class="mf-panel" aria-labelledby="t-periodo" data-tour="periodo">
          <h2 id="t-periodo" class="ne-paso"><span class="ne-num">2</span> Período fiscal</h2>
          <div class="grid max-w-md grid-cols-[1fr_7rem] gap-3">
            <label class="mf-campo"><span>Mes</span>
              <select class="mf-select" [ngModel]="mes()" (ngModelChange)="mes.set(+$event); aMano = true">
                @for (m of meses; track m) { <option [ngValue]="$index + 1" [disabled]="anio() === anioMax && $index + 1 > mesMax">{{ m }}</option> }
              </select>
            </label>
            <label class="mf-campo"><span>Año</span>
              <input class="mf-input" type="number" min="2022" [max]="anioMax" [ngModel]="anio()" (ngModelChange)="anio.set(+$event); aMano = true" />
            </label>
          </div>
          @if (detectado(); as d) {
            <p class="m-0 mt-3 flex flex-wrap items-center gap-2 text-sm">
              <span class="mf-badge mf-badge-acento">Detectado</span> Las fechas de los archivos son de <strong>{{ nombre(d) }}</strong>.
            </p>
          } @else {
            <p class="mf-sub m-0 mt-3">Al cargar un archivo, el período se completa solo con las fechas de sus líneas.</p>
          }
          @for (a of avisos(); track a) { <div class="mt-2"><app-alerta nivel="aviso" [mensajes]="[a]" /></div> }
        </section>

        <section class="mf-panel" aria-labelledby="t-opciones">
          <h2 id="t-opciones" class="ne-paso"><span class="ne-num">3</span> Opciones</h2>
          <label class="mf-check items-start">
            <input type="checkbox" class="mt-1" [ngModel]="comparar()" (ngModelChange)="comparar.set($event)" [disabled]="!agip()" />
            <span>
              Comparar con lo presentado en e-ARCIBA
              <small class="mf-tenue block">
                @if (agip()) { Abre Chrome, entra con la cuenta de AGIP y solo lee la DDJJ del mes. No importa ni presenta nada. }
                @else { Falta la cuenta de AGIP: cargala en <a routerLink="/configuracion/credenciales">Configuración</a>. }
              </small>
            </span>
          </label>
        </section>
      </div>

      <aside class="mf-panel ne-resumen" aria-labelledby="t-resumen" data-tour="resumen">
        <h2 id="t-resumen" class="m-0 text-base font-extrabold">Resumen antes de iniciar</h2>
        <dl class="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt class="mf-tenue">Período</dt><dd class="m-0 font-bold">{{ nombre(periodoId()) }}</dd>
          <dt class="mf-tenue">Comparar</dt><dd class="m-0">{{ comparar() && agip() ? 'Sí, con e-ARCIBA' : 'No' }}</dd>
          @if (existente(); as e) { <dt class="mf-tenue">Ya existe</dt><dd class="m-0">Con archivos: se reemplazan</dd> }
        </dl>
        <hr class="ne-sep" />
        <ul class="ne-lista" aria-label="Archivos">
          @for (r of ranurasVisibles(); track r.tipo) {
            <li>
              @if (archivo(r.tipo)) { <app-icono class="si" nombre="ok" [tamano]="16" /> } @else { <app-icono class="no" nombre="cerrar" [tamano]="16" /> }
              <span class="flex-1">{{ r.titulo }}</span>
              @if (detecciones()[r.tipo]; as d) { <span class="mf-tenue">{{ d.lineas | number }} líneas</span> }
              @else if (!archivo(r.tipo)) { <span class="mf-tenue">{{ r.tipo === 'RP' && !obligatoriosOk() ? 'Falta' : 'Opcional' }}</span> }
            </li>
          }
        </ul>
        @if (!obligatoriosOk()) {
          <app-alerta nivel="aviso" [mensajes]="[conExcel() ? 'Falta el TXT de operaciones o algún Excel.' : 'Falta el TXT de operaciones.']" />
        }
        <hr class="ne-sep" />
        <div>
          <p class="m-0 mb-1 text-sm font-bold">Qué va a hacer</p>
          <ol class="ne-etapas">@for (e of etapas; track e) { <li>{{ e }}</li> }</ol>
          <p class="mf-ayuda m-0 mt-2">La importación y la presentación en e-ARCIBA no se hacen solas.</p>
        </div>
        <button type="button" class="mf-btn mf-btn-grande w-full" [disabled]="!listo()" (click)="pedirConfirmacion()">
          <app-icono nombre="iniciar" [tamano]="16" />
          {{ trabajando() ? 'Cargando los archivos…' : proceso.corriendo() ? 'Hay un proceso en curso' : 'Iniciar ejecución' }}
        </button>
      </aside>
    </div>

    <app-confirm-modal [(abierto)]="confirmar" [titulo]="'¿Iniciar la ejecución de ' + nombre(periodoId()) + '?'" textoConfirmar="Iniciar" (confirmado)="ejecutar()">
      Se van a cargar {{ cantidad() }} {{ cantidad() === 1 ? 'archivo' : 'archivos' }} y correr todas las etapas.
      @if (existente()) {
        <strong class="mt-2 block text-[var(--color-aviso-texto)]">
          {{ nombre(periodoId()) }} ya tiene archivos: los de este tipo se reemplazan{{ archivo('NC') ? ' y se pierden las decisiones tomadas sobre las notas de crédito' : '' }}.
        </strong>
      }
    </app-confirm-modal>
  `,
})
export class NuevaEjecucion {
  private readonly servicio = inject(EjecucionesService);
  private readonly config = inject(ConfiguracionService);
  private readonly periodos = inject(PeriodoActivoService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  protected readonly proceso = inject(ProcesoService);

  protected readonly ranuras = RANURAS;
  protected readonly etapas = ETAPAS;
  protected readonly meses = nombresMeses;
  protected readonly nombre = nombrePeriodo;
  protected readonly error = signal<string[]>([]);
  protected readonly archivos = signal<Partial<Record<Tipo, File>>>({});
  protected readonly detecciones = signal<Partial<Record<Tipo, Deteccion>>>({});
  protected readonly fallas = signal<Partial<Record<Tipo, string>>>({});
  protected readonly encima = signal<Tipo | null>(null);
  protected readonly conExcel = signal(false);
  protected readonly trabajando = signal(false);
  protected readonly confirmar = signal(false);
  protected readonly agip = signal(false);
  protected readonly comparar = signal(true);
  protected readonly existente = signal<Resumen | null>(null);

  private readonly hoy = new Date();
  protected readonly anioMax = this.hoy.getFullYear();
  protected readonly mesMax = this.hoy.getMonth() + 1;
  private readonly cerrado = new Date(this.anioMax, this.mesMax - 2, 1);
  protected readonly mes = signal(this.cerrado.getMonth() + 1);
  protected readonly anio = signal(this.cerrado.getFullYear());
  /** El mes lo cambió la persona: los archivos que lleguen después ya no lo pisan. */
  protected aMano = false;

  protected readonly periodoId = computed(() => `${this.anio()}-${String(this.mes()).padStart(2, '0')}`);
  protected readonly ranurasVisibles = computed(() => RANURAS.filter((r) => !r.excel || this.conExcel()));
  protected readonly cantidad = computed(() => Object.keys(this.archivos()).length);
  protected readonly obligatoriosOk = computed(() => {
    const a = this.archivos();
    return !!(a.RP || (this.conExcel() && (a.P || a.R)));
  });
  protected readonly listo = computed(
    () =>
      this.obligatoriosOk() &&
      !this.trabajando() &&
      !this.proceso.corriendo() &&
      Object.keys(this.archivos()).every((t) => this.estado(t as Tipo) === 'listo'),
  );
  protected readonly detectado = computed(() => {
    const d = this.detecciones();
    return (['RP', 'P', 'R', 'NC'] as Tipo[]).map((t) => d[t]?.periodo).find((p) => !!p) ?? null;
  });
  /** Lo que no cierra: fechas de varios meses o un mes distinto al elegido. No se decide sola. */
  protected readonly avisos = computed(() => {
    const avisos: string[] = [];
    for (const r of RANURAS) {
      const d = this.detecciones()[r.tipo];
      if (!d) continue;
      if (d.meses.length > 1) {
        const lista = d.meses.map((m) => `${nombrePeriodo(m.periodo)} (${m.lineas})`).join(', ');
        avisos.push(`${r.titulo}: trae fechas de ${d.meses.length} meses (${lista}). Revisá que el período elegido sea el correcto.`);
      } else if (d.periodo && d.periodo !== this.periodoId()) {
        avisos.push(`${r.titulo} es de ${nombrePeriodo(d.periodo)} y elegiste ${nombrePeriodo(this.periodoId())}.`);
      }
    }
    return avisos;
  });

  constructor() {
    Promise.all([this.config.credenciales(), this.config.ajustes()]).then(
      ([c, a]) => {
        const si = !!c.find((x) => x.sistema === 'agip')?.tiene_clave;
        this.agip.set(si);
        this.comparar.set(si && a.comparar_earciba);
      },
      () => {},
    );
  }

  protected archivo(tipo: Tipo): File | undefined {
    return this.archivos()[tipo];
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
    const valido = r.excel ? /\.(txt|xlsx)$/i : /\.txt$/i;
    if (!valido.test(archivo.name)) {
      this.toast.error(r.excel ? 'Tiene que ser .xlsx o .txt' : 'Tiene que ser un .txt', `«${archivo.name}» no sirve para ${r.titulo}.`);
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
      const p = this.detectado();
      if (p && !this.aMano) {
        this.anio.set(+p.slice(0, 4));
        this.mes.set(+p.slice(5));
      }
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
    const pisa = !!e && ((!!(a.RP || a.P || a.R) && !!(e.archivos.P || e.archivos.R)) || (!!a.NC && !!e.archivos.NC));
    this.existente.set(pisa ? e : null);
    this.confirmar.set(true);
  }

  protected async ejecutar() {
    const id = this.periodoId();
    this.trabajando.set(true);
    try {
      await this.servicio.asegurarPeriodo(id);
      for (const tipo of ['RP', 'P', 'R', 'NC'] as Tipo[]) {
        const archivo = this.archivos()[tipo];
        if (archivo) await this.servicio.subir(id, tipo, archivo);
      }
      // Sin cuenta de AGIP se pide igual: así la etapa explica por qué no se comparó.
      await this.proceso.iniciar(id, this.comparar() || !this.agip());
      this.periodos.elegir(id);
      void this.periodos.refrescar();
      this.toast.info(`Ejecutando ${nombrePeriodo(id)}`, 'Seguí cada etapa en Automatización.');
      await this.router.navigate(['/automatizacion']);
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.trabajando.set(false);
    }
  }
}
