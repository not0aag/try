import { Component } from '@angular/core';
import { DemoPage } from '../../demo-page';

@Component({
  selector: 'app-missed-it-demo',
  imports: [DemoPage],
  template: `<app-demo-page slug="missed-it" runs="Not built yet." />`,
})
export class MissedItDemo {}
