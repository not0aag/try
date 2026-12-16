import { Component } from '@angular/core';
import { DemoPage } from '../../demo-page';

@Component({
  selector: 'app-caustics-demo',
  imports: [DemoPage],
  template: `<app-demo-page slug="caustics" runs="Not built yet." />`,
})
export class CausticsDemo {}
