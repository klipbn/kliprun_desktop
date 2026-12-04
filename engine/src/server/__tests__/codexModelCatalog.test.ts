import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { registerOrchestrator } from '../orchestrator/routes';
import { OrchestratorRunner } from '../orchestrator/runner';
import { OrchestratorStore } from '../orchestrator/store';
import { availableModels, parseAgentSettings } from '../workflow/agents';
import { registerWorkflowRoutes } from '../workflow/routes';
import { WorkflowRunner, type WorkflowAdapters } from '../workflow/runner';
import { WorkflowStore } from '../workflow/store';

const settings = parseAgentSettings({ codex: { cliPath: '', model: 'my-model', arguments: [] } });
let home: string;
let previousHome: string | undefined;
beforeEach(async () => {
  previousHome = process.env.CODEX_HOME;
  home = await mkdtemp(join(tmpdir(), 'kliprun-codex-catalog-'));
  process.env.CODEX_HOME = home;
  await writeFile(join(home, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'cached' }] }));
});
afterEach(async () => {
  if (previousHome === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = previousHome;
  await rm(home, { recursive: true, force: true });
});

test('the picker uses the visible models from the configured Codex catalog', async () => {
  const file = 'subscription models.json';
  await writeFile(join(home, file), JSON.stringify({ models: [
    { slug: 'gpt-6.2-astra', visibility: 'list' }, { slug: 'gpt-6.2-sol', visibility: 'list' },
    { slug: 'internal', visibility: 'hide' }, { slug: 'my-model' },
  ] }));
  for (const path of [file, join(home, file)]) {
    await writeFile(join(home, 'config.toml'), 'model_catalog_json = ' + JSON.stringify(path));
    expect((await availableModels(settings, false)).codex).toEqual(['my-model', 'gpt-6.2-astra', 'gpt-6.2-sol']);
  }
});

test('an absent or unavailable configured catalog falls back to the default cache', async () => {
  expect((await availableModels(settings, false)).codex).toEqual(['my-model', 'cached']);
  await writeFile(join(home, 'config.toml'), 'model_catalog_json = "missing.json"');
  expect((await availableModels(settings, false)).codex).toEqual(['my-model', 'cached']);
});

test('both picker endpoints pick up catalog edits while the engine is running', async () => {
  const app = new Hono();
  const workflow = new WorkflowStore(':memory:');
  const orchestrator = new OrchestratorStore(':memory:');
  const local = { cliPath: '/usr/bin/true', model: '', arguments: [] };
  const agentSettings = parseAgentSettings({ opencode: local, antigravity: local });
  try {
    registerWorkflowRoutes(app, new WorkflowRunner(workflow, {} as WorkflowAdapters), workflow, home);
    registerOrchestrator(app, new OrchestratorRunner(orchestrator, home, () => agentSettings));
    await app.request('/api/workflows/agent-settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(agentSettings),
    });
    await writeFile(join(home, 'config.toml'), 'model_catalog_json = "picker.json"');
    for (const slugs of [['old-model'], ['gpt-6.2-astra', 'gpt-6.2-sol']]) {
      await writeFile(join(home, 'picker.json'), JSON.stringify({ models: slugs.map(slug => ({ slug })) }));
      expect(await (await app.request('/api/orchestrator/models')).json()).toMatchObject({ codex: slugs });
      expect(await (await app.request('/api/workflows/models')).json()).toMatchObject({ models: { codex: slugs } });
    }
  } finally {
    workflow.close();
    orchestrator.close();
  }
});

test('the orchestrator catalog lists Codex effort levels per model and orders Antigravity variants by effort', async () => {
  await writeFile(join(home, 'models_cache.json'), JSON.stringify({ models: [
    { slug: 'gpt-6.2-astra', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'xhigh' }, { effort: 'ultra' }] },
    { slug: 'plain' },
  ] }));
  const app = new Hono(), orchestrator = new OrchestratorStore(':memory:');
  const agy = join(home, 'agy');
  await writeFile(agy, '#!/bin/sh\nprintf "neon-high\\tN\\nneon-low\\tN\\ncarbon-medium\\tC\\nneon-xhigh\\tN\\ncarbon-low\\tC\\nlab\\tL\\n"\n', { mode: 0o700 });
  const local = { cliPath: '/usr/bin/true', model: '', arguments: [] };
  try {
    registerOrchestrator(app, new OrchestratorRunner(orchestrator, home, () =>
      parseAgentSettings({ opencode: local, antigravity: { ...local, cliPath: agy } })));
    const body = (await (await app.request('/api/orchestrator/models')).json()) as { efforts: unknown; antigravity: string[] };
    expect(body.efforts).toEqual({ codex: { 'gpt-6.2-astra': ['low', 'xhigh', 'ultra'] } });
    expect(body.antigravity).toEqual(['neon-low', 'neon-high', 'neon-xhigh', 'carbon-low', 'carbon-medium', 'lab']);
  } finally {
    orchestrator.close();
  }
});
