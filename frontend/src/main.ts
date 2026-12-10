import { registerLocaleData } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import localeEsAr from '@angular/common/locales/es-AR';
import { LOCALE_ID } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { App } from './app/app';
import { conexionInterceptor } from './app/core/interceptors/conexion.interceptor';

registerLocaleData(localeEsAr);

const titulo = (t: string) => `${t} · Control Tributario`;

bootstrapApplication(App, {
  providers: [
    provideHttpClient(withInterceptors([conexionInterceptor])),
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
            {
              path: 'automatizacion',
              loadComponent: () => import('./app/features/configuracion/config-automatizacion').then((m) => m.ConfigAutomatizacion),
              title: titulo('Preferencias de automatización'),
            },
            {
              path: 'navegador',
              loadComponent: () => import('./app/features/configuracion/config-navegador').then((m) => m.ConfigNavegador),
              title: titulo('Navegador'),
            },
            {
              path: 'seguridad',
              loadComponent: () => import('./app/features/configuracion/config-seguridad').then((m) => m.ConfigSeguridad),
              title: titulo('Permisos y seguridad'),
            },
            { path: 'agip', redirectTo: 'automatizacion' },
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
