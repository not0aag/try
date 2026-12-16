import { Component } from '@angular/core';
import { DemoPage } from '../../demo-page';

@Component({
  selector: 'app-deja-view-demo',
  imports: [DemoPage],
  template: `<app-demo-page slug="deja-view" runs="Not built yet." />`,
})
export class DejaViewDemo {}
