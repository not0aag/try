import { Component } from '@angular/core';
import { DemoPage } from '../../demo-page';

@Component({
  selector: 'app-umbra-demo',
  imports: [DemoPage],
  template: `<app-demo-page slug="umbra" runs="Not built yet." />`,
})
export class UmbraDemo {}
