import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AutomationRunner } from './runner';

export function registerAutomations(parent: Hono, runner: AutomationRunner) {
  const app = new Hono();
  app.onError((e, c) => c.json({ error: e.message }, 409));
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method !== 'GET') {
      const origin = c.req.header('Origin');
      if ((origin && origin !== new URL(c.req.url).origin) || c.req.header('Sec-Fetch-Site') === 'cross-site')
        return c.json({ error: 'Cross-origin operation rejected.' }, 403);
      if (c.req.method !== 'DELETE' && c.req.header('Content-Type')?.split(';')[0].trim() !== 'application/json')
        return c.json({ error: 'Expected application/json.' }, 400);
    }
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: 'Request exceeds 2 MiB.' }, 413) }));

  app.get('/', (c) => c.json(runner.board()));
  app.get('/status', (c) => c.json(runner.status()));

  app.post('/', async (c) => {
    const body = await c.req.json();
    return c.json(await runner.save(body.automation ?? body, body.groupId));
  });

  app.post('/groups', async (c) => c.json(runner.store.createGroup((await c.req.json()).name)));
  app.post('/groups/:id/collapse', async (c) => {
    runner.store.collapseGroup(c.req.param('id'), (await c.req.json()).collapsed);
    return c.json({ ok: true });
  });
  app.post('/:id/organize', async (c) => {
    runner.store.organize(c.req.param('id'), await c.req.json());
    return c.json({ ok: true });
  });

  app.delete('/:id', (c) => {
    runner.remove(c.req.param('id'));
    return c.json({ ok: true });
  });

  app.post('/:id/toggle', async (c) => {
    const body = await c.req.json();
    if (typeof body.enabled !== 'boolean') return c.json({ error: 'Expected boolean enabled.' }, 400);
    return c.json(runner.toggle(c.req.param('id'), body.enabled));
  });

  app.post('/:id/run', async (c) => {
    return c.json(await runner.triggerManual(c.req.param('id')));
  });

  app.get('/:id/runs', (c) => c.json({ runs: runner.runs(c.req.param('id')) }));

  app.post('/runs/read-all', (c) => {
    runner.markAllRead();
    return c.json({ ok: true });
  });

  app.post('/runs/:runId/read', (c) => c.json(runner.markRead(c.req.param('runId'))));
  app.post('/runs/:runId/stop', (c) => c.json(runner.stopRun(c.req.param('runId'))));
  app.post('/runs/:runId/continue', async (c) => c.json(await runner.continueInTerminal(c.req.param('runId'))));

  app.post('/visible/:action', async (c) => {
    runner.visible(c.req.param('action'), await c.req.json());
    return c.json({ ok: true });
  });

  parent.route('/api/automations', app);
}
