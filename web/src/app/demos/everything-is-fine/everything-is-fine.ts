import { Component } from '@angular/core';
import { DemoPage } from '../../demo-page';

@Component({
  selector: 'app-everything-is-fine-demo',
  imports: [DemoPage],
  template: `<app-demo-page slug="everything-is-fine" runs="Not built yet." />`,
})
export class FineDemo {}
