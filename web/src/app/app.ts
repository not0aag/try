import { Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink],
  template: `
    <header>
      <a routerLink="/" class="home">try / alen</a>
      <nav>
        <a href="https://github.com/not0aag">GitHub</a>
      </nav>
    </header>
    <main><router-outlet /></main>
    <footer>
      <p>
        Every demo here runs code from its project's repository. Each page says which parts run in
        your browser and which were computed ahead of time.
        <a href="https://github.com/not0aag/try">Source for this site</a>.
      </p>
    </footer>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 100vh; }
    header {
      display: flex; justify-content: space-between; align-items: center;
      padding: 10px 16px; border-bottom: 2px solid var(--ink-3);
    }
    .home { font-family: var(--pixel); font-size: 16px; color: var(--text); text-decoration: none; }
    .home:hover { color: var(--sun); }
    nav a { font-size: 14px; }
    main { flex: 1; width: 100%; max-width: 960px; margin: 0 auto; padding: 20px 16px 40px; }
    footer { border-top: 2px solid var(--ink-3); padding: 14px 16px; color: var(--dim); font-size: 13px; }
    footer p { max-width: 960px; margin: 0 auto; }
  `,
})
export class App {}
