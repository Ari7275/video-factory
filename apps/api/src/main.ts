import 'reflect-metadata';
import { Logger, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { AppModule } from './app.module';
import { WorkspaceService } from './common/workspace.service';
import { JobsService } from './pipeline/jobs.service';

const HOST = '127.0.0.1';
const PORT = Number(process.env.VF_API_PORT ?? 4317);
const WEB_PORT = Number(process.env.VF_WEB_PORT ?? 5317);

/** Rejects requests whose Host header is not local (DNS-rebinding protection). */
function localHostGuard(req: Request, res: Response, next: NextFunction) {
  const host = (req.headers.host ?? '').toLowerCase();
  const allowed = [`127.0.0.1:${PORT}`, `localhost:${PORT}`, `127.0.0.1:${WEB_PORT}`, `localhost:${WEB_PORT}`];
  if (!allowed.includes(host)) {
    res.status(403).json({ statusCode: 403, message: 'Video Factory only accepts local requests.' });
    return;
  }
  next();
}

function serveWebApp(app: NestExpressApplication, ws: WorkspaceService) {
  const dist = path.join(ws.repoRoot, 'apps', 'web', 'dist');
  if (!existsSync(path.join(dist, 'index.html'))) return false;
  const express = require('express') as typeof import('express');
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(dist, 'index.html'));
  });
  return true;
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['log', 'warn', 'error'] });
  app.use(localHostGuard);
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: '5mb' });
  app.enableShutdownHooks();
  const ws = app.get(WorkspaceService);
  const servingWeb = serveWebApp(app, ws);
  app.get(JobsService).apiOrigin = `http://${HOST}:${PORT}`;
  await app.listen(PORT, HOST);
  const logger = new Logger('VideoFactory');
  logger.log(`API listening on http://${HOST}:${PORT}/api (workspace: ${ws.root})`);
  if (servingWeb) logger.log(`Web app available at http://${HOST}:${PORT}`);
  return app as INestApplication;
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
