import { registerLocaleData } from '@angular/common';
import localeEs from '@angular/common/locales/es';
import { ApplicationConfig, LOCALE_ID, provideBrowserGlobalErrorListeners } from '@angular/core';

registerLocaleData(localeEs);

// Sin zone.js: Angular solo se actualiza cuando cambia un signal, de modo que
// el renderizado de Three.js nunca dispara detección de cambios.
export const appConfig: ApplicationConfig = {
  providers: [provideBrowserGlobalErrorListeners(), { provide: LOCALE_ID, useValue: 'es' }],
};
