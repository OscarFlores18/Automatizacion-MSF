import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { Api, explicar } from '../../core/services/api';
import { PeriodoActivoService } from '../../core/services/periodo-activo.service';
import { ToastService } from '../../core/services/toast.service';
import { LibroExcel, PasoRevision, TxtFinalVista, VistaDepuracion } from '../../shared/models/modelos';
import { PASOS_ARCIBA } from './pasos';

export type VerMayor = 'mes' | 'amarillo' | 'naranja' | 'quedan' | 'todos';
export type EnAgip = 'IB' | 'CM' | 'RS' | 'NI';

/** El resultado de ARCIBA del período elegido, compartido por Conciliación, Cálculo, Clasificación,
 *  Archivos finales, Aprobación y Bot. Cualquier cambio vuelve a pedirlo, así todas ven lo mismo. */
@Injectable({ providedIn: 'root' })
export class ArcibaService {
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);
  readonly periodo = inject(PeriodoActivoService);

  readonly datos = signal<VistaDepuracion | null>(null);
  /** Falta el Libro Mayor (o no se pudo leer): el mensaje para mostrar. */
  readonly sinMayor = signal<string | null>(null);
  readonly error = signal<string[]>([]);
  readonly cargando = signal(false);
  readonly ver = signal<VerMayor>('mes');
  readonly pagina = signal(1);
  /** Sube cada vez que algo cambió: las pantallas con listas propias se recargan. */
  readonly version = signal(0);

  constructor() {
    effect(() => {
      const id = this.periodo.id();
      untracked(() => {
        this.datos.set(null);
        if (id) void this.cargar(1);
      });
    });
  }

  async cargar(pagina = this.pagina()): Promise<void> {
    const id = this.periodo.id();
    if (!id) return;
    this.cargando.set(true);
    try {
      const d = await this.api.get<VistaDepuracion>(`periodos/${id}/depuracion`, { pagina, ver: this.ver() });
      this.sinMayor.set(null);
      this.datos.set(d);
      this.pagina.set(pagina);
      this.error.set([]);
    } catch (e) {
      const mensajes = explicar(e);
      if (mensajes.some((m) => /Libro Mayor/.test(m))) this.sinMayor.set(mensajes[0]);
      else this.error.set(mensajes);
    } finally {
      this.cargando.set(false);
    }
  }

  verMayor(ver: VerMayor): void {
    this.ver.set(ver);
    void this.cargar(1);
  }

  /** Hace un cambio y vuelve a pedir todo. Devuelve si salió bien. */
  async cambiar(accion: () => Promise<unknown>, aviso?: string): Promise<boolean> {
    try {
      await accion();
      if (aviso) this.toast.info('Guardado', aviso);
      this.version.update((v) => v + 1);
      await this.cargar();
      return true;
    } catch (e) {
      this.error.set(explicar(e));
      return false;
    }
  }

  private get base(): string {
    return `periodos/${this.periodo.id()}`;
  }

  elegirPago(fila: number | null) {
    return this.cambiar(() => this.api.put(`${this.base}/mayor/pago`, { fila }));
  }

  elegirDescuento(indices: number[] | null) {
    return this.cambiar(() => this.api.put(`${this.base}/depuracion/descuento`, { indices }));
  }

  cambiarCliente(cliente: string) {
    return this.cambiar(() => this.api.put('depuracion/cliente', { cliente }));
  }

  /** Lo que figura en AGIP para un CUIT: CM o RS = 2 con el CUIT; IB = 1 con su número; NI = 4 con ceros. */
  verificar(documento: string, en: EnAgip, nro = '') {
    const cuerpo =
      en === 'IB' ? { situacion: '1', inscripcion: nro.trim() }
      : en === 'NI' ? { situacion: '4', inscripcion: null }
      : { situacion: '2', inscripcion: documento };
    return this.cambiar(
      () => this.api.put(`contribuyentes/${documento}`, {
        ...cuerpo,
        fuente: `AGIP e-ARCIBA (consulta manual) · ${en}`,
        motivo: `En AGIP figura ${en === 'NI' ? 'No inscripto' : en}`,
      }),
      'Se actualizó el contribuyente y el TXT final.',
    );
  }

  /** Una línea con error de formato: pasar el IVA a Otros conceptos, dejarla como está o deshacer (null). */
  resolverLinea(clave: string, accion: 'mover' | 'dejar' | null) {
    return this.cambiar(() => this.api.put(`${this.base}/depuracion/resolver/linea`, { clave, accion }));
  }

  resolverDescuento(accion: 'propuesta' | 'nada' | 'actual' | 'deshacer') {
    return this.cambiar(() => this.api.put(`${this.base}/depuracion/resolver/descuento`, { accion }));
  }

  aprobar() {
    return this.cambiar(() => this.api.post(`${this.base}/depuracion/aprobar`, {}), 'El TXT final quedó aprobado.');
  }

  retirarAprobacion() {
    return this.cambiar(() => this.api.delete(`${this.base}/depuracion/aprobar`));
  }

  async lanzarBot(ensayo: boolean): Promise<boolean> {
    try {
      await this.api.post(`${this.base}/earciba/cargar`, { ensayo });
      this.toast.info(ensayo ? 'Ensayo iniciado' : 'Carga iniciada', 'El avance se ve abajo y en Automatizaciones.');
      return true;
    } catch (e) {
      this.error.set(explicar(e));
      return false;
    }
  }

  /** Por qué un paso todavía no se puede abrir (null = se puede). Se abren en orden: hacen falta los
   *  dos archivos y el OK del paso anterior. */
  bloqueo(ruta: string): string | null {
    const i = PASOS_ARCIBA.findIndex((p) => p.ruta === ruta);
    if (i <= 0 || ruta === '/historial') return null;
    const d = this.datos();
    if (!d) return this.sinMayor() ?? 'Se habilita cuando cargues el TXT de SAP y el Libro Mayor.';
    const anterior = PASOS_ARCIBA[i - 1];
    if (anterior.revision && !d.revision[anterior.revision].vigente) return `Primero revisá ${anterior.nombre} y dale el OK.`;
    if (ruta === '/arciba/bot' && !d.aprobacion.vigente) return 'Primero aprobá el TXT final.';
    return null;
  }

  darOk(paso: PasoRevision) {
    return this.cambiar(() => this.api.post(`${this.base}/depuracion/revision/${paso}`, {}));
  }

  retirarOk(paso: PasoRevision) {
    return this.cambiar(() => this.api.delete(`${this.base}/depuracion/revision/${paso}`));
  }

  /** El Excel del paso: hoja «Libro Mayor» con colores y hoja «TXT». */
  excel(paso: PasoRevision): string {
    return `/api/${this.base}/depuracion/excel/${paso}`;
  }

  /** El Excel del paso entero, con sus dos hojas, para la vista previa. */
  vistaExcel(paso: PasoRevision): Promise<LibroExcel> {
    return this.api.get<LibroExcel>(`${this.base}/depuracion/excel/${paso}/vista`);
  }

  /** El TXT final tal cual se baja, para la vista previa. */
  vistaTxt(): Promise<TxtFinalVista> {
    return this.api.get<TxtFinalVista>(`${this.base}/depuracion/txt-final-vista`);
  }

  /** El bot busca en AGIP los CUIT de los 1. */
  async consultarAgip(aunqueHayaDdjj = false, deNuevo = false): Promise<boolean> {
    try {
      await this.api.post(`${this.base}/earciba/consultar-cuit`, { aunque_haya_ddjj: aunqueHayaDdjj, de_nuevo: deNuevo });
      this.toast.info('Búsqueda en AGIP iniciada', 'Mirá en esta pantalla cómo va.');
      return true;
    } catch (e) {
      this.error.set(explicar(e));
      return false;
    }
  }

  archivo(cual: 'txt' | 'txt_nc' | 'excel_final' | 'eliminados' | 'mayor'): string {
    return `/api/${this.base}/depuracion/archivo/${cual}`;
  }
}
