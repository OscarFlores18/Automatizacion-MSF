import { ActivatedRouteSnapshot, DetachedRouteHandle, RouteReuseStrategy } from '@angular/router';

/** Pantallas donde se cargan archivos o se edita: al ir a otra sección quedan como estaban. */
const CONSERVAR = new Set(['nueva-ejecucion', 'percepciones', 'retenciones']);

/**
 * En lugar de destruir estas pantallas al cambiar de sección, Angular las guarda y las vuelve
 * a mostrar tal cual (archivos elegidos, filas editadas, filtros). Se pierden solo al recargar.
 */
export class ConservarPantallas implements RouteReuseStrategy {
  private readonly guardadas = new Map<string, DetachedRouteHandle>();

  private clave(ruta: ActivatedRouteSnapshot): string | null {
    const camino = ruta.routeConfig?.path;
    return camino && CONSERVAR.has(camino) && !ruta.routeConfig?.children ? camino : null;
  }

  shouldDetach(ruta: ActivatedRouteSnapshot): boolean {
    return this.clave(ruta) !== null;
  }

  store(ruta: ActivatedRouteSnapshot, pantalla: DetachedRouteHandle | null): void {
    const clave = this.clave(ruta);
    if (!clave) return;
    if (pantalla) this.guardadas.set(clave, pantalla);
    else this.guardadas.delete(clave);
  }

  shouldAttach(ruta: ActivatedRouteSnapshot): boolean {
    const clave = this.clave(ruta);
    return !!clave && this.guardadas.has(clave);
  }

  retrieve(ruta: ActivatedRouteSnapshot): DetachedRouteHandle | null {
    const clave = this.clave(ruta);
    return clave ? (this.guardadas.get(clave) ?? null) : null;
  }

  shouldReuseRoute(futura: ActivatedRouteSnapshot, actual: ActivatedRouteSnapshot): boolean {
    return futura.routeConfig === actual.routeConfig;
  }
}
