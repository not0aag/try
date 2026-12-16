import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { demo } from './demos';

/**
 * Header and footer shared by every demo page. `runs` says, in one or two sentences,
 * what executes in the browser and what was computed ahead of time.
 */
@Component({
  selector: 'app-demo-page',
  imports: [RouterLink],
  template: `
    <p class="crumb"><a routerLink="/">all demos</a></p>
    <h1>{{ d().name }}</h1>
    <p class="line">{{ d().line }}</p>
    <ng-content />
    <section class="runs panel small">
      <h3>What runs where</h3>
      <p>{{ runs() }}</p>
      <p><a [href]="d().repo">{{ d().repo.replace('https://', '') }}</a></p>
    </section>
  `,
  styles: `
    .crumb { font-size: 14px; margin-bottom: 6px; }
    .line { color: var(--muted); max-width: 680px; }
    .runs { margin-top: 32px; }
    .runs h3 { margin-top: 0; }
    .runs p:last-child { margin: 0; }
  `,
})
export class DemoPage {
  readonly slug = input.required<string>();
  readonly runs = input.required<string>();
  protected readonly d = computed(() => demo(this.slug()));
}
