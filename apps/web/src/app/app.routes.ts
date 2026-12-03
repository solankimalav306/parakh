import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { Auth } from './core';
import { Shell } from './shell';
import { Login } from './pages/login';
import { Inbox } from './pages/inbox';
import { CasePage } from './pages/case';
import { Vendors } from './pages/vendors';
import { Analytics } from './pages/analytics';
import { Agents } from './pages/agents';
import { Integrations } from './pages/integrations';
import { Team } from './pages/team';
import { Policy } from './pages/policy';
import { Sandbox } from './pages/sandbox';
import { NewCase } from './pages/new-case';
import { Intake } from './pages/intake';

const authed: CanActivateFn = async () => {
  const a = inject(Auth), r = inject(Router);
  if (!a.ready()) await a.load();
  return a.me() ? true : r.createUrlTree(['/login']);
};
const admin: CanActivateFn = () => (inject(Auth).isAdmin() ? true : inject(Router).createUrlTree(['/inbox']));

export const routes: Routes = [
  { path: 'login', component: Login },
  { path: 'intake/:token', component: Intake },
  {
    path: '', component: Shell, canActivate: [authed],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'inbox' },
      { path: 'inbox', component: Inbox },
      { path: 'new', component: NewCase },
      { path: 'cases/:id', component: CasePage },
      { path: 'vendors', component: Vendors },
      { path: 'analytics', component: Analytics },
      { path: 'agents', component: Agents },
      { path: 'integrations', component: Integrations },
      { path: 'sandbox', component: Sandbox },
      { path: 'team', component: Team, canActivate: [admin] },
      { path: 'settings', component: Policy, canActivate: [admin] },
    ],
  },
  { path: '**', redirectTo: '' },
];
