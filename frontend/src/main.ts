import { registerLocaleData } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import localeEsAr from '@angular/common/locales/es-AR';
import { LOCALE_ID } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { App } from './app/app';
import { Contribuyentes } from './app/contribuyentes';
import { PeriodoDetalle } from './app/periodo';
import { Periodos } from './app/periodos';

registerLocaleData(localeEsAr);

bootstrapApplication(App, {
  providers: [
    provideHttpClient(),
    provideRouter(
      [
        { path: '', component: Periodos },
        { path: 'periodo/:id', component: PeriodoDetalle },
        { path: 'contribuyentes', component: Contribuyentes },
        { path: '**', redirectTo: '' },
      ],
      withComponentInputBinding(),
    ),
    { provide: LOCALE_ID, useValue: 'es-AR' },
  ],
}).catch((err) => console.error(err));
