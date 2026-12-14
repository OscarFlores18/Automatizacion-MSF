import { registerLocaleData } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import localeEsAr from '@angular/common/locales/es-AR';
import { LOCALE_ID } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { RouteReuseStrategy, provideRouter, withComponentInputBinding } from '@angular/router';
import { ConservarPantallas } from './app/core/conservar-pantallas';
import { App } from './app/app';
import { conexionInterceptor } from './app/core/interceptors/conexion.interceptor';

registerLocaleData(localeEsAr);

const titulo = (t: string) => `${t} · Control Tributario`;

bootstrapApplication(App, {
  providers: [
    provideHttpClient(withInterceptors([conexionInterceptor])),
    { provide: RouteReuseStrategy, useClass: ConservarPantallas },
    provideRouter(
      [
        { path: '', pathMatch: 'full', redirectTo: 'nueva-ejecucion' },
        {
          path: 'nueva-ejecucion',
          loadComponent: () => import('./app/features/nueva-ejecucion/nueva-ejecucion').then((m) => m.NuevaEjecucion),
          title: titulo('ARCIBA'),
        },
        {
          path: 'conciliacion',
          loadComponent: () => import('./app/features/conciliacion/conciliacion').then((m) => m.Conciliacion),
          title: titulo('Archivos y conciliaciones'),
        },
        {
          path: 'validaciones',
          loadComponent: () => import('./app/features/validaciones/validaciones').then((m) => m.Validaciones),
          title: titulo('Validaciones'),
        },
        {
          path: 'retenciones',
          loadComponent: () => import('./app/features/retenciones/retenciones').then((m) => m.Retenciones),
          title: titulo('ARBA Retenciones'),
        },
        {
          path: 'percepciones',
          loadComponent: () => import('./app/features/percepciones/percepciones').then((m) => m.Percepciones),
          title: titulo('ARBA Percepciones'),
        },
        {
          path: 'debito-credito',
          loadComponent: () => import('./app/features/debito-credito/debito-credito').then((m) => m.DebitoCredito),
          title: titulo('Débito y Crédito'),
        },
        {
          path: 'automatizacion',
          loadComponent: () => import('./app/features/automatizacion/automatizacion').then((m) => m.Automatizacion),
          title: titulo('Automatizaciones'),
        },
        {
          path: 'hallazgos',
          loadComponent: () => import('./app/features/hallazgos/hallazgos').then((m) => m.Hallazgos),
          title: titulo('Hallazgos'),
        },
        {
          path: 'historial',
          loadComponent: () => import('./app/features/historial/historial').then((m) => m.Historial),
          title: titulo('Historial'),
        },
        {
          path: 'historial/:id',
          loadComponent: () => import('./app/features/historial/detalle-ejecucion').then((m) => m.DetalleEjecucion),
          title: titulo('Ejecución'),
        },
        {
          path: 'libro-mayor',
          loadComponent: () => import('./app/features/libro-mayor/libro-mayor').then((m) => m.LibroMayor),
          title: titulo('Libro Mayor'),
        },
        { path: 'depuracion', redirectTo: 'arciba/conciliacion' },
        {
          path: 'arciba/conciliacion',
          loadComponent: () => import('./app/features/arciba/conciliacion').then((m) => m.ConciliacionArciba),
          title: titulo('Conciliación'),
        },
        {
          path: 'arciba/calculo',
          loadComponent: () => import('./app/features/arciba/calculo').then((m) => m.CalculoArciba),
          title: titulo('Cálculo del período'),
        },
        {
          path: 'arciba/clasificacion',
          loadComponent: () => import('./app/features/arciba/clasificacion').then((m) => m.ClasificacionArciba),
          title: titulo('Clasificación de contribuyentes'),
        },
        {
          path: 'arciba/archivos',
          loadComponent: () => import('./app/features/arciba/archivos').then((m) => m.ArchivosArciba),
          title: titulo('Archivos finales'),
        },
        {
          path: 'arciba/aprobacion',
          loadComponent: () => import('./app/features/arciba/aprobacion').then((m) => m.AprobacionArciba),
          title: titulo('Aprobación'),
        },
        {
          path: 'arciba/bot',
          loadComponent: () => import('./app/features/arciba/bot').then((m) => m.BotArciba),
          title: titulo('Bot AGIP'),
        },
        {
          path: 'txt',
          loadComponent: () => import('./app/features/txt/txt').then((m) => m.Txt),
          title: titulo('TXT en columnas'),
        },
        {
          path: 'contribuyentes',
          loadComponent: () => import('./app/features/contribuyentes/contribuyentes').then((m) => m.Contribuyentes),
          title: titulo('Contribuyentes'),
        },
        {
          path: 'configuracion',
          loadComponent: () => import('./app/features/configuracion/configuracion').then((m) => m.Configuracion),
          children: [
            { path: '', pathMatch: 'full', redirectTo: 'credenciales' },
            {
              path: 'credenciales',
              loadComponent: () => import('./app/features/configuracion/credenciales').then((m) => m.ConfigCredenciales),
              title: titulo('Credenciales'),
            },
            // Lo demás de Configuración se sacó: solo quedan las credenciales.
            { path: '**', redirectTo: 'credenciales' },
          ],
        },
        // Direcciones de la versión anterior (con el Panel).
        { path: 'periodo/:id', redirectTo: 'validaciones' },
        { path: '**', redirectTo: 'nueva-ejecucion' },
      ],
      withComponentInputBinding(),
    ),
    { provide: LOCALE_ID, useValue: 'es-AR' },
  ],
}).catch((err) => console.error(err));
