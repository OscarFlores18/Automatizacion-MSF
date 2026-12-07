import { CurrencyPipe } from '@angular/common';
import { Component, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, Nota, Pagina, Problema, Resumen, Salida, TipoArchivo, explicar, nombrePeriodo, paginaVacia } from './api';
import { Alerta } from './alerta';
import { Ayuda } from './ayuda';
import { CargaArchivo } from './carga-archivo';
import { ConfirmModal } from './confirm-modal';
import { CuitPipe } from './cuit.pipe';
import { Encabezado } from './encabezado';
import { Paginador } from './paginador';
import { ToastService } from './toast';

type FiltroNotas = 'todas' | 'pendientes' | 'no_encontradas';

@Component({
  imports: [Alerta, Ayuda, CargaArchivo, ConfirmModal, CuitPipe, CurrencyPipe, Encabezado, FormsModule, Paginador, RouterLink],
  template: `
    <app-encabezado [titulo]="nombre(id())" bajada="Cargá los archivos del mes, revisá lo que falta y generá los archivos para e-ARCIBA.">
      <a class="mf-btn mf-btn-suave" routerLink="/">← Períodos</a>
    </app-encabezado>

    @if (error().length) {
      <app-alerta nivel="error" [titulo]="error()[0]" [mensajes]="error().slice(1)" [descartable]="true" (cerrado)="error.set([])" />
    }

    @if (resumen(); as r) {
      <div class="fx-grilla fx-tres" data-tour="cargar">
        @for (a of archivos; track a.tipo) {
          <app-carga-archivo
            [titulo]="a.titulo"
            [bajada]="a.bajada"
            [ayuda]="a.ayuda"
            [largo]="a.largo"
            [excel]="a.tipo !== 'NC'"
            [plantilla]="a.tipo !== 'NC' ? '/api/plantillas/' + a.tipo : undefined"
            [nombre]="r.archivos[a.tipo]?.nombre"
            [cargado]="r.archivos[a.tipo]?.cargado"
            [lineas]="a.tipo === 'P' ? r.percepciones : a.tipo === 'R' ? r.retenciones : r.notas"
            [ocupado]="ocupado()"
            [subiendo]="subiendo() === a.tipo"
            (archivo)="recibir(a.tipo, $event)"
          />
        }
      </div>

      @if (r.operaciones || r.notas) {
        <section class="mf-cards" aria-label="Totales del período">
          <div class="mf-card"><span class="mf-card-etiq">Percepciones</span><span class="mf-card-num">{{ r.totales.percepciones | currency: 'ARS' : '$ ' }}</span></div>
          <div class="mf-card"><span class="mf-card-etiq">Retenciones</span><span class="mf-card-num">{{ r.totales.retenciones | currency: 'ARS' : '$ ' }}</span></div>
          <div class="mf-card"><span class="mf-card-etiq">NC incluidas</span><span class="mf-card-num">− {{ r.totales.notas_incluidas | currency: 'ARS' : '$ ' }}</span></div>
          <div class="mf-card mf-card-acento">
            <span class="mf-card-etiq">Estimado a pagar<app-ayuda texto="Percepciones + retenciones − notas de crédito incluidas. Falta confirmar esta cuenta con quien liquida." /></span>
            <span class="mf-card-num">{{ r.totales.estimado | currency: 'ARS' : '$ ' }}</span>
          </div>
          <div class="mf-card">
            <span class="mf-card-etiq">{{ nombre(r.anterior.id) }}</span>
            @if (r.anterior.estimado !== null) { <span class="mf-card-num">{{ r.anterior.estimado | currency: 'ARS' : '$ ' }}</span> }
            @else { <span class="mf-tenue my-auto">Sin cargar</span> }
          </div>
        </section>

        <div class="fx-grilla">
          <section class="mf-panel" aria-labelledby="t-revisar" data-tour="revisar">
            <div>
              <h2 id="t-revisar" class="m-0 text-lg font-bold">Revisá</h2>
              <p class="mf-sub m-0 mt-1">Lo rojo impide generar. Lo amarillo es para mirar.</p>
            </div>
            <div class="fx-cuerpo">
              <ul class="ar-controles">
                <li>
                  <span class="mf-badge" [class]="r.contribuyentes_incompletos ? 'mf-badge-error' : 'mf-badge-ok'">{{ r.contribuyentes_incompletos }}</span>
                  <span class="flex-1">Contribuyentes con datos faltantes, de {{ r.contribuyentes }}</span>
                  @if (r.contribuyentes_incompletos) { <a class="mf-btn mf-btn-chico" routerLink="/contribuyentes" [queryParams]="{ filtro: 'incompletos' }">Completar</a> }
                </li>
                <li>
                  <span class="mf-badge" [class]="r.notas_pendientes ? 'mf-badge-error' : 'mf-badge-ok'">{{ r.notas_pendientes }}</span>
                  <span class="flex-1">Notas de crédito por decidir</span>
                  @if (r.notas_pendientes) { <button type="button" class="mf-btn mf-btn-chico" (click)="filtrar('pendientes'); irA('notas')">Decidir</button> }
                </li>
                <li>
                  <span class="mf-badge" [class]="r.errores ? 'mf-badge-error' : 'mf-badge-ok'">{{ r.errores }}</span>
                  <span class="flex-1">Errores en los datos</span>
                  @if (r.errores) { <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="irA('problemas')">Ver</button> }
                </li>
                <li>
                  <span class="mf-badge" [class]="r.avisos ? 'mf-badge-aviso' : 'mf-badge-ok'">{{ r.avisos }}</span>
                  <span class="flex-1">Avisos</span>
                  @if (r.avisos) { <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="irA('problemas')">Ver</button> }
                </li>
                <li>
                  <span class="mf-badge" [class]="r.contribuyentes_sin_verificar ? 'mf-badge-aviso' : 'mf-badge-ok'">{{ r.contribuyentes_sin_verificar }}</span>
                  <span class="flex-1">Contribuyentes sin verificar en AGIP</span>
                  @if (r.contribuyentes_sin_verificar) { <a class="mf-btn mf-btn-suave mf-btn-chico" routerLink="/contribuyentes" [queryParams]="{ filtro: 'sin_verificar' }">Ver</a> }
                </li>
              </ul>
            </div>
          </section>

          <section class="mf-panel" aria-labelledby="t-generar" data-tour="generar">
            <div>
              <h2 id="t-generar" class="m-0 text-lg font-bold">Generá los archivos</h2>
              <p class="mf-sub m-0 mt-1">
                {{ r.reemplazos }} {{ r.reemplazos === 1 ? 'identificación corregida' : 'identificaciones corregidas' }} respecto del TXT original.
              </p>
            </div>
            <div class="fx-cuerpo gap-3">
              @if (r.impedimento) { <app-alerta nivel="aviso" [mensajes]="[r.impedimento]" /> }
              @else { <app-alerta nivel="ok" [mensajes]="['Todo listo para generar.']" /> }
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" class="mf-btn" [disabled]="ocupado() || !!r.impedimento" [attr.aria-busy]="generando()" (click)="generar()">
                  @if (generando()) { <span class="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true"></span> }
                  {{ generando() ? 'Generando…' : 'Generar TXT para AGIP' }}
                </button>
                <a class="mf-btn mf-btn-suave" [href]="'/api/periodos/' + id() + '/excel'" (click)="avisarExcel()">Descargar Excel de revisión</a>
              </div>
              @if (generando()) { <p class="mf-ayuda m-0" role="status">Con archivos grandes puede tardar unos minutos.</p> }
              @for (s of salidas(); track s.carpeta; let ultima = $first) {
                <div class="border-t border-borde pt-3">
                  <p class="m-0 mb-2 text-sm font-semibold">
                    Generado el {{ fechaSalida(s.carpeta) }}
                    @if (ultima) { <span class="mf-badge mf-badge-acento ml-1">Último</span> }
                  </p>
                  <div class="mf-chips">
                    @for (a of s.archivos; track a) {
                      <a class="mf-btn mf-btn-suave mf-btn-mini" [href]="'/api/periodos/' + id() + '/salidas/' + s.carpeta + '/' + a">{{ a }}</a>
                    }
                  </div>
                </div>
              }
            </div>
          </section>
        </div>

        @if (r.notas) {
          <section class="mf-panel" id="notas" aria-labelledby="t-notas" data-tour="notas">
            <div class="mf-panel-titulo">
              <h2 id="t-notas">Notas de crédito</h2>
              <span class="mf-sub">
                No encontradas o con diferencias: {{ r.totales.notas_no_encontradas | currency: 'ARS' : '$ ' }}
                <app-ayuda texto="Se busca el mismo comprobante, CUIT, norma y fecha en todos los períodos cargados. Nunca se cruza por importe." />
              </span>
            </div>
            <div class="cl-filtros" role="group" aria-label="Filtrar notas de crédito">
              @for (f of filtros(r); track f.id) {
                <button type="button" class="cl-filtro" [class.activo]="filtro() === f.id" [class.cl-filtro-alerta]="f.alerta && f.cantidad > 0" [attr.aria-pressed]="filtro() === f.id" (click)="filtrar(f.id)">
                  {{ f.texto }} <span class="cl-filtro-num">{{ f.cantidad }}</span>
                </button>
              }
            </div>
            @if (elegidas().size) {
              <div class="mf-aviso mb-3 flex flex-wrap items-center gap-2">
                <strong>{{ elegidas().size }} {{ elegidas().size === 1 ? 'elegida' : 'elegidas' }}</strong>
                <input class="mf-input !w-auto min-w-48 flex-1" aria-label="Motivo" placeholder="Motivo (opcional)" maxlength="300" [(ngModel)]="motivo" />
                <button type="button" class="mf-btn mf-btn-chico" [disabled]="ocupado()" (click)="decidir('incluir')">Incluir en el TXT</button>
                <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" [disabled]="ocupado()" (click)="decidir('excluir')">Excluir</button>
                <button type="button" class="mf-btn-link" [disabled]="ocupado()" (click)="decidir(null)">Quitar decisión</button>
              </div>
            }
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead>
                  <tr>
                    <th><input type="checkbox" aria-label="Elegir toda la página" [checked]="todasElegidas()" (change)="elegirPagina()" /></th>
                    <th>NC</th><th>Fecha</th><th>CUIT</th><th>Comprobante original</th><th class="num">A deducir</th><th>Búsqueda</th><th>En el TXT</th>
                  </tr>
                </thead>
                <tbody>
                  @for (n of notas().filas; track n.id) {
                    <tr class="mf-fila" [class.mf-fila-activa]="elegidas().has(n.id)" (click)="elegir(n.id)">
                      <td><input type="checkbox" [attr.aria-label]="'Elegir NC ' + corto(n.nro_nc)" [checked]="elegidas().has(n.id)" (click)="$event.stopPropagation()" (change)="elegir(n.id)" /></td>
                      <td class="mono font-semibold">{{ corto(n.nro_nc) }}</td>
                      <td>{{ n.fecha_nc }}</td>
                      <td class="mono">{{ n.documento | cuit }}</td>
                      <td><span class="mono">{{ n.letra }} {{ corto(n.nro_comprobante) }}</span>&ngsp;<span class="mf-tenue">del {{ n.fecha }}</span></td>
                      <td class="num">{{ n.a_deducir | currency: 'ARS' : '$ ' }}</td>
                      <td class="ar-detalle">
                        <span class="mf-badge" [class]="n.estado === 'encontrada' ? 'mf-badge-ok' : 'mf-badge-aviso'">{{ estados[n.estado] }}</span>
                        @if (n.detalle) { <p>{{ n.detalle }}</p> }
                      </td>
                      <td>
                        <span class="mf-badge" [class]="n.incluida === null ? 'mf-badge-error' : n.incluida ? 'mf-badge-acento' : ''">
                          {{ n.incluida === null ? 'Por decidir' : n.incluida ? 'Incluida' : 'Excluida' }}
                        </span>
                        @if (n.nota) { <p class="mf-ayuda m-0 mt-1 max-w-56 truncate" [title]="n.nota">{{ n.nota }}</p> }
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="8" class="mf-tenue">Ninguna nota de crédito con este filtro.</td></tr>
                  }
                </tbody>
              </table>
            </div>
            <app-paginador [total]="notas().total" [porPagina]="notas().por_pagina" [pagina]="paginaNotas()" (cambiar)="verNotas($event)" />
          </section>
        }

        @if (problemas().total) {
          <section class="mf-panel" id="problemas" aria-labelledby="t-problemas">
            <div class="mf-panel-titulo">
              <h2 id="t-problemas">Errores y avisos</h2>
              <span class="mf-sub">Los datos del contribuyente se completan en la página. Lo demás se corrige en el archivo y se vuelve a cargar.</span>
            </div>
            <div class="mf-scroll">
              <table class="mf-tabla">
                <thead><tr><th>Nivel</th><th>Archivo</th><th class="num">Línea o fila</th><th>CUIT</th><th>Problema</th></tr></thead>
                <tbody>
                  @for (p of problemas().filas; track $index) {
                    <tr>
                      <td><span class="mf-badge" [class]="p.nivel === 'error' ? 'mf-badge-error' : 'mf-badge-aviso'">{{ p.nivel === 'error' ? 'Error' : 'Aviso' }}</span></td>
                      <td>{{ nombres[p.archivo] }}</td>
                      <td class="num">{{ p.linea }}</td>
                      <td class="mono">{{ p.documento | cuit }}</td>
                      <td class="ar-detalle w-full">{{ p.mensaje }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <app-paginador [total]="problemas().total" [porPagina]="problemas().por_pagina" [pagina]="paginaProblemas()" (cambiar)="verProblemas($event)" />
          </section>
        }
      }
    } @else if (!error().length) {
      <p class="mf-vacio">Cargando…</p>
    }

    <app-confirm-modal
      [(abierto)]="confirmarNC"
      titulo="¿Reemplazar las notas de crédito?"
      textoConfirmar="Reemplazar"
      [peligro]="true"
      (confirmado)="confirmarReemplazoNC()"
    >
      Se guarda el TXT nuevo y se pierden las decisiones tomadas sobre las notas de crédito de este período. Esta acción no se puede deshacer.
    </app-confirm-modal>
`,
})
export class PeriodoDetalle {
  private api = inject(Api);
  private toast = inject(ToastService);
  id = input.required<string>();

  archivos: { tipo: TipoArchivo; titulo: string; bajada: string; ayuda: string; largo: number }[] = [
    {
      tipo: 'P',
      titulo: 'Percepciones',
      bajada: 'Las percepciones del mes.',
      ayuda:
        'El Excel de percepciones: una fila por operación, con los títulos de las columnas en la primera fila (bajá la plantilla para verlos). También sirve el TXT de AGIP: se toman solo sus percepciones.',
      largo: 226,
    },
    {
      tipo: 'R',
      titulo: 'Retenciones',
      bajada: 'Las retenciones del mes.',
      ayuda:
        'El Excel de retenciones: una fila por operación, con los títulos de las columnas en la primera fila (bajá la plantilla para verlos). También sirve el TXT de AGIP: se toman solo sus retenciones.',
      largo: 226,
    },
    {
      tipo: 'NC',
      titulo: 'Notas de crédito',
      bajada: 'Se cruzan con los comprobantes de todos los períodos cargados.',
      ayuda: 'El TXT con el diseño de registro de notas de crédito de e-ARCIBA. Si lo reemplazás, se pierden las decisiones tomadas.',
      largo: 119,
    },
  ];
  nombres: Record<TipoArchivo, string> = { P: 'Percepciones', R: 'Retenciones', NC: 'Notas de crédito' };
  estados = { encontrada: 'Encontrada', con_diferencias: 'Con diferencias', no_encontrada: 'No encontrada' };
  nombre = nombrePeriodo;

  resumen = signal<Resumen | null>(null);
  notas = signal<Pagina<Nota>>(paginaVacia);
  problemas = signal<Pagina<Problema>>(paginaVacia);
  salidas = signal<Salida[]>([]);
  paginaNotas = signal(1);
  paginaProblemas = signal(1);
  elegidas = signal<ReadonlySet<number>>(new Set());
  ocupado = signal(false);
  generando = signal(false);
  /** Qué panel está subiendo (muestra el spinner). */
  subiendo = signal<TipoArchivo | null>(null);
  /** Confirmación antes de pisar las NC ya decididas. */
  confirmarNC = signal(false);
  private pendiente: { tipo: TipoArchivo; archivo: File } | null = null;
  error = signal<string[]>([]);
  filtro = signal<FiltroNotas>('todas');
  motivo = '';

  constructor() {
    effect(() => {
      this.id();
      this.hacer(() => this.refrescar());
    });
  }

  corto(numero: string) {
    return numero.replace(/^0+(?=.)/, '');
  }

  /** «2026-12-04_153000» -> «04/12/2026 15:30:00» */
  fechaSalida(carpeta: string) {
    const [, a, m, d, hh, mm, ss] = /(\d+)-(\d+)-(\d+)_(\d\d)(\d\d)(\d\d)/.exec(carpeta) ?? [];
    return a ? `${d}/${m}/${a} ${hh}:${mm}:${ss}` : carpeta;
  }

  todasElegidas() {
    const filas = this.notas().filas;
    return filas.length > 0 && filas.every((n) => this.elegidas().has(n.id));
  }

  elegir(id: number) {
    const nuevas = new Set(this.elegidas());
    if (!nuevas.delete(id)) nuevas.add(id);
    this.elegidas.set(nuevas);
  }

  elegirPagina() {
    this.elegidas.set(this.todasElegidas() ? new Set() : new Set(this.notas().filas.map((n) => n.id)));
  }

  filtros(r: Resumen): { id: FiltroNotas; texto: string; cantidad: number; alerta: boolean }[] {
    return [
      { id: 'todas', texto: 'Todas', cantidad: r.notas, alerta: false },
      { id: 'pendientes', texto: 'Por decidir', cantidad: r.notas_pendientes, alerta: true },
      { id: 'no_encontradas', texto: 'No encontradas o con diferencias', cantidad: r.notas - (r.notas_por_estado['encontrada'] ?? 0), alerta: false },
    ];
  }

  filtrar(filtro: FiltroNotas) {
    this.filtro.set(filtro);
    this.verNotas(1);
  }

  irA(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** El cuadro ya controló la extensión y que tenga contenido. Si pisa NC decididas, confirma antes. */
  recibir(tipo: TipoArchivo, archivo: File) {
    if (tipo === 'NC' && this.resumen()?.archivos.NC) {
      this.pendiente = { tipo, archivo };
      this.confirmarNC.set(true);
      return;
    }
    void this.subir(tipo, archivo);
  }

  confirmarReemplazoNC() {
    const pendiente = this.pendiente;
    this.pendiente = null;
    if (pendiente) void this.subir(pendiente.tipo, pendiente.archivo);
  }

  private async subir(tipo: TipoArchivo, archivo: File) {
    this.subiendo.set(tipo);
    try {
      await this.hacer(async () => {
        const ruta = `periodos/${this.id()}/archivos/${tipo}`;
        const { lineas, ignoradas } = await this.api.put<{ lineas: number; ignoradas: number }>(ruta, archivo, { nombre: archivo.name });
        await this.refrescar();
        void this.api.contarIncompletos();
        const unidad = /\.xlsx$/i.test(archivo.name) ? (lineas === 1 ? 'fila' : 'filas') : lineas === 1 ? 'línea' : 'líneas';
        this.toast.ok(`${this.nombres[tipo]} cargadas`, `${archivo.name}: ${lineas} ${unidad}.`);
        if (ignoradas) {
          const otras = tipo === 'P' ? 'retenciones' : 'percepciones';
          this.toast.aviso(`El TXT también trae ${otras}`, `Se dejaron de lado ${ignoradas}. Cargá el mismo TXT en el cuadro de ${otras}.`);
        }
      });
    } finally {
      this.subiendo.set(null);
    }
  }

  decidir(decision: 'incluir' | 'excluir' | null) {
    const cantidad = this.elegidas().size;
    this.hacer(async () => {
      await this.api.post(`periodos/${this.id()}/notas/decision`, { ids: [...this.elegidas()], decision, nota: this.motivo });
      this.motivo = '';
      await this.refrescar();
      this.toast.ok('Decisión guardada', `${cantidad} ${cantidad === 1 ? 'nota de crédito' : 'notas de crédito'}.`);
    });
  }

  generar() {
    this.generando.set(true);
    void this.hacer(async () => {
      const { carpeta } = await this.api.post<{ carpeta: string }>(`periodos/${this.id()}/generar`);
      this.salidas.set(await this.api.get(`periodos/${this.id()}/salidas`));
      this.toast.ok('TXT para AGIP generados', `Carpeta ${carpeta}.`);
    }).finally(() => this.generando.set(false));
  }

  avisarExcel() {
    this.toast.info('Bajando el Excel de revisión', 'Se guarda en la carpeta de descargas del navegador.');
  }

  verNotas(pagina: number) {
    this.hacer(() => this.cargarNotas(pagina));
  }

  verProblemas(pagina: number) {
    this.hacer(() => this.cargarProblemas(pagina));
  }

  private async cargarNotas(pagina: number) {
    this.notas.set(await this.api.get(`periodos/${this.id()}/notas`, { pagina, filtro: this.filtro() }));
    this.paginaNotas.set(pagina);
    this.elegidas.set(new Set());
  }

  private async cargarProblemas(pagina: number) {
    this.problemas.set(await this.api.get(`periodos/${this.id()}/problemas`, { pagina }));
    this.paginaProblemas.set(pagina);
  }

  private async refrescar() {
    this.resumen.set(await this.api.get<Resumen>(`periodos/${this.id()}`));
    await Promise.all([
      this.cargarNotas(1),
      this.cargarProblemas(1),
      this.api.get<Salida[]>(`periodos/${this.id()}/salidas`).then((s) => this.salidas.set(s)),
    ]);
  }

  private async hacer(accion: () => Promise<void>) {
    this.ocupado.set(true);
    this.error.set([]);
    try {
      await accion();
    } catch (e) {
      this.error.set(explicar(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
