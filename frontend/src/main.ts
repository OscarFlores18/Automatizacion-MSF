import { registerLocaleData } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import localeEsAr from '@angular/common/locales/es-AR';
import { LOCALE_ID } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { App } from './app/app';
import { ConfigAgip } from './app/config-agip';
import { ConfigCredenciales } from './app/config-credenciales';
import { Configuracion } from './app/configuracion';
import { Contribuyentes } from './app/contribuyentes';
import { PeriodoDetalle } from './app/periodo';
import { Periodos } from './app/periodos';

registerLocaleData(localeEsAr);

bootstrapApplication(App, {
  providers: [
    provideHttpClient(),
    provideRouter(
      [
        { path: '', component: Periodos, title: 'Períodos · ARCIBA' },
        // El título de cada período lo pone la pantalla («Octubre 2026 · ARCIBA»).
        { path: 'periodo/:id', component: PeriodoDetalle, title: 'Período · ARCIBA' },
        { path: 'contribuyentes', component: Contribuyentes, title: 'Contribuyentes · ARCIBA' },
        {
          path: 'configuracion',
          component: Configuracion,
          children: [
            { path: '', pathMatch: 'full', redirectTo: 'credenciales' },
            { path: 'credenciales', component: ConfigCredenciales, title: 'Credenciales · Configuración · ARCIBA' },
            { path: 'agip', component: ConfigAgip, title: 'AGIP y bots · Configuración · ARCIBA' },
          ],
        },
        { path: '**', redirectTo: '' },
      ],
      withComponentInputBinding(),
    ),
    { provide: LOCALE_ID, useValue: 'es-AR' },
  ],
}).catch((err) => console.error(err));
