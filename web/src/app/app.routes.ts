import { Routes } from '@angular/router';
import { Home } from './home';

export const routes: Routes = [
  { path: '', component: Home, title: 'Try my projects in the browser' },
  {
    path: 'umbra',
    loadComponent: () => import('./demos/umbra/umbra').then((m) => m.UmbraDemo),
    title: 'umbra: eclipses in the browser',
  },
  {
    path: 'everything-is-fine',
    loadComponent: () =>
      import('./demos/everything-is-fine/everything-is-fine').then((m) => m.FineDemo),
    title: 'everything-is-fine: a Raft cluster in the browser',
  },
  {
    path: 'missed-it',
    loadComponent: () => import('./demos/missed-it/missed-it').then((m) => m.MissedItDemo),
    title: 'missed-it: bus transfers in the browser',
  },
  {
    path: 'caustics',
    loadComponent: () => import('./demos/caustics/caustics').then((m) => m.CausticsDemo),
    title: 'caustics: lens design in the browser',
  },
  {
    path: 'deja-view',
    loadComponent: () => import('./demos/deja-view/deja-view').then((m) => m.DejaViewDemo),
    title: 'deja-view: photo copy finder in the browser',
  },
  { path: '**', redirectTo: '' },
];
