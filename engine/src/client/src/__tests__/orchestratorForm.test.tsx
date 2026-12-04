import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskForm } from '../orchestrator/TaskForm';
import { defaultSettings } from '@shared/orchestrator';
test('new task form restores stage defaults, including a custom model ID and disabled review', () => {
  const settings = defaultSettings();
  settings.stages.implementation.model = 'private-project-model';
  settings.stages.review.enabled = false;
  const html = renderToStaticMarkup(
    <TaskForm defaults={settings} directories={['/fixture']} save={async () => {}} cancel={() => {}} />,
  );
  expect(html).toContain('private-project-model');
  expect(html).not.toContain('Max automatic returns');
  expect(html).toContain('Save to To Do');
  // A recent session folder is offered, never preselected: it may belong to another task.
  expect(html).toContain('>Select a folder</span>');
  expect(html).not.toContain('/fixture');
});

test('Claude, Codex and OpenCode stages offer an effort; Antigravity keeps it in the model ID', () => {
  const settings = defaultSettings();
  settings.stages.plan = { ...settings.stages.plan, agent: 'antigravity' };
  settings.stages.implementation = { ...settings.stages.implementation, effort: 'xhigh' };
  settings.stages.review = { ...settings.stages.review, agent: 'opencode' };
  const html = renderToStaticMarkup(
    <TaskForm defaults={settings} directories={[]} save={async () => {}} cancel={() => {}} />,
  );
  expect(html).not.toContain('aria-label="Plan effort"');
  expect(html).toMatch(/aria-label="Implementation effort"[^>]*>[\s\S]*?<option value="xhigh" selected="">Extra high<\/option>/);
  expect(html).toMatch(/aria-label="Review effort" disabled=""/);
});

test('each enabled stage shows its selected model or the agent default on the picker', () => {
  const settings = defaultSettings();
  settings.stages.implementation.model = 'provider/long-model-name';
  const html = renderToStaticMarkup(
    <TaskForm defaults={settings} directories={[]} save={async () => {}} cancel={() => {}} />,
  );
  expect(html).toContain('aria-label="Implementation model"');
  expect(html).toContain('aria-haspopup="listbox"');
  expect(html).toContain('>provider/long-model-name</span>');
  expect(html).toContain('>Claude Code default</span>');
});
