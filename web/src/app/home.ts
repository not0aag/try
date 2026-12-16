import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DEMOS } from './demos';

@Component({
  selector: 'app-home',
  imports: [RouterLink],
  template: `
    <h1>Try my projects</h1>
    <p class="intro">
      I'm Alen, a software engineer in Toronto. These are five of my side projects, cut down to
      something you can poke at on a phone. The Rust ones are the same library code as in their
      repos, compiled to WebAssembly, so the numbers you get here are the ones the command line
      gives.
    </p>
    <ul class="grid">
      @for (d of demos; track d.slug) {
        <li>
          <a [routerLink]="['/', d.slug]" class="card">
            <img [src]="d.card" [alt]="d.cardAlt" width="400" height="200" loading="lazy" />
            <span class="name">{{ d.name }}</span>
            <span class="line">{{ d.line }}</span>
          </a>
        </li>
      }
    </ul>
  `,
  styles: `
    .intro { max-width: 640px; color: var(--muted); }
    .grid {
      list-style: none; padding: 0; margin: 24px 0 0;
      display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    }
    .card {
      display: flex; flex-direction: column; height: 100%;
      background: var(--ink-2); border: 2px solid var(--ink-3);
      color: var(--text); text-decoration: none;
    }
    .card:hover { border-color: var(--sun); }
    .card img { width: 100%; height: auto; aspect-ratio: 2 / 1; object-fit: cover; display: block; background: var(--ink-3); }
    .name { font-family: var(--pixel); font-size: 16px; padding: 10px 12px 2px; color: var(--sun); }
    .line { padding: 0 12px 12px; font-size: 14px; color: var(--muted); }
  `,
})
export class Home {
  protected readonly demos = DEMOS;
}
