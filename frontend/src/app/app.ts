import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <header class="bg-marino text-white">
      <nav class="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 gap-y-2 px-5 py-3">
        <span class="text-lg font-semibold">ARCIBA · Materiales San Fernando</span>
        <a routerLink="/" routerLinkActive="underline" [routerLinkActiveOptions]="{ exact: true }" class="underline-offset-8">Períodos</a>
        <a routerLink="/contribuyentes" routerLinkActive="underline" class="underline-offset-8">Contribuyentes</a>
      </nav>
    </header>
    <main class="mx-auto max-w-7xl px-5 py-6"><router-outlet /></main>
  `,
})
export class App {}
