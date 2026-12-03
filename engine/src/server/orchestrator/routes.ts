import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { OrchestratorRunner } from './runner';
import { configuredCLI } from './launcher';
import { command } from '../workflow/process';
import { availableCodexModels, availableModels } from '../workflow/agents';

export function registerOrchestrator(parent: Hono, runner: OrchestratorRunner) {
  const app = new Hono();
  app.onError((e, c) => c.json({ error: e.message }, 409));
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method !== 'GET') {
      const origin = c.req.header('Origin');
      if ((origin && origin !== new URL(c.req.url).origin) || c.req.header('Sec-Fetch-Site') === 'cross-site')
        return c.json({ error: 'Cross-origin operation rejected.' }, 403);
      if (c.req.header('Content-Type')?.split(';')[0].trim() !== 'application/json')
        return c.json({ error: 'Expected application/json.' }, 400);
    }
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: 'Request exceeds 2 MiB.' }, 413) }));
  app.use('*', async (c, next) => {
    if (c.req.method !== 'GET') {
      const body = await c.req.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Expected a JSON object.' }, 400);
    }
    await next();
  });
  app.get('/', (c) => c.json(runner.board()));
  app.get('/status', async (c) => c.json(await runner.status(c.req.query('host') === 'desktop')));
  let catalog: { settings: string; time: number; models: Promise<Record<string, string[]>> } | undefined;
  app.get('/models', async (c) => {
    const settings = runner.settings(),
      key = JSON.stringify(settings);
    if (catalog && catalog.settings === key && Date.now() - catalog.time <= 300000) {
      return c.json({ ...(await catalog.models), codex: await availableCodexModels(settings.codex.model) });
    }
    const agy = command([configuredCLI(settings.antigravity, 'agy'), 'models'], { timeout: 12000 }).catch(() => '');
    catalog = {
      settings: key,
      time: Date.now(),
      models: Promise.all([availableModels(settings), agy]).then(([models, output]) => ({
        ...models,
        antigravity: [
          ...new Set(
            [
              settings.antigravity?.model ?? '',
              ...output.split('\n').flatMap((line) => /^([\w./-]+)\t/.exec(line)?.[1] ?? []),
            ].filter(Boolean),
          ),
        ],
      })),
    };
    return c.json(await catalog.models);
  });
  app.post('/tasks', async (c) => {
    const b = await c.req.json();
    return c.json(await runner.save(b.task, b.revision));
  });
  app.post('/selection', async (c) => {
    const { selected, width } = await c.req.json();
    if (
      (selected !== undefined && typeof selected !== 'string') ||
      (width !== undefined && (!Number.isFinite(width) || width < 200 || width > 2000))
    )
      return c.json({ error: 'Invalid selection.' }, 400);
    runner.store.updateUI({ ...(selected !== undefined ? { selected } : {}), ...(width !== undefined ? { width } : {}) });
    return c.json({ ok: true });
  });
  app.post('/tasks/:id/supervisor/:action', async (c) => {
    await runner.supervisorAction(c.req.param('id'), c.req.param('action'), await c.req.json());
    return c.json({ ok: true });
  });
  app.post('/tasks/:id/:action', async (c) =>
    c.json((await runner.action(c.req.param('id'), c.req.param('action'), await c.req.json())) ?? { ok: true }),
  );
  app.get('/tasks/:id/files', (c) => c.json({ files: runner.files(c.req.param('id')) }));
  const filePath = (path: string) => decodeURIComponent(path.slice(path.indexOf('/files/') + 7));
  app.get('/tasks/:id/files/*', (c) => c.json(runner.readFile(c.req.param('id'), filePath(c.req.path))));
  app.put('/tasks/:id/files/*', async (c) => {
    const b = await c.req.json();
    await runner.edit(c.req.param('id'), filePath(c.req.path), b.text, b.runId, b.revision);
    return c.json({ ok: true });
  });
  app.post('/visible/:action', async (c) => {
    await runner.visible(c.req.param('action'), await c.req.json());
    return c.json({ ok: true });
  });
  parent.route('/api/orchestrator', app);
}
