import { NestFactory } from '@nestjs/core';
import * as fs from 'fs';
import * as path from 'path';
import * as express from 'express';
import { AppModule } from './app.module';
import { config } from './core/config';
import { migrate } from './core/db';
import { embed, crossScore } from './matching/semantic';
import { loadLlmSettings } from './llm/settings';
import { q1 } from './core/db';
import { seedSandbox, ensureDemoDocs } from './seed/seed';

async function bootstrap() {
  if (process.env.NODE_ENV === 'production' && (!process.env.PARAKH_SECRET || process.env.PARAKH_SECRET.length < 24 || /change-me/.test(process.env.PARAKH_SECRET))) {
    throw new Error('Set PARAKH_SECRET to a long random value (24+ characters) before running in production.');
  }
  await migrate();
  await loadLlmSettings();
  await ensureDemoDocs();
  // a fresh deployment has an empty sandbox: load its sample vendors once
  if (!(await q1(`SELECT 1 x FROM vendors_cache WHERE source='sandbox' LIMIT 1`))) await seedSandbox().catch((e) => console.warn('sandbox seed skipped:', e.message));
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  app.setGlobalPrefix('api');
  // same-origin app: no open CORS. Security headers on everything.
  const server0 = app.getHttpAdapter().getInstance();
  if (process.env.TRUST_PROXY) server0.set('trust proxy', 1);
  server0.disable('x-powered-by');
  server0.use((_req: any, res: any, next: any) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  // Serve the built Angular app from the same origin: one URL, no CORS, easy to deploy.
  const web = path.join(config.root, 'apps/web/dist/web/browser');
  if (fs.existsSync(web)) {
    const server = app.getHttpAdapter().getInstance();
    server.use(express.static(web));
    server.get(/^\/(?!api).*/, (_req: any, res: any) => res.sendFile(path.join(web, 'index.html')));
  }
  await app.listen(config.port);
  // warm the local neural models so the first live run isn't slow
  if (process.env.WARM_MODELS === '1') embed('warm up').then(() => crossScore('acme ltd', 'acme limited')).then(() => console.log('local bi-encoder + cross-encoder ready'));
  console.log(`Parakh API on http://localhost:${config.port}/api  (llm=${config.llm.provider}, external=${process.env.EXTERNAL_MODE === 'replay' ? 'recorded' : 'live (real cases) / recorded (sandbox)'})`);
}
bootstrap();
