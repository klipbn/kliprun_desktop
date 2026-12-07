import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AutomationForm } from '../automations/AutomationForm';
import Automations from '../automations/Automations';
import { defaultAutomationInput, type Automation } from '@shared/automations';

test('AutomationForm renders templates, schedule controls, execution modes, and no preselected folder', () => {
  const html = renderToStaticMarkup(
    <AutomationForm directories={['/tmp/recent-project']} groups={[{ id: 'ops', name: 'Operations', collapsed: true }]}
      save={async () => {}} cancel={() => {}} />,
  );
  expect(html).toContain('Morning digest');
  expect(html).toContain('Repo &amp; CI check');
  expect(html).toContain('Daily changelog');
  expect(html).toContain('Background');
  expect(html).toContain('Terminal');
  expect(html).toContain('Interval');
  expect(html).toContain('Cron');
  expect(html).toContain('>Select a folder</span>');
  expect(html).toContain('Create automation');
  expect(html).toContain('Operations');
  expect(html).toContain('Ungrouped');
});

test('AutomationForm populates an existing automation for editing', () => {
  const existing: Automation = {
    ...defaultAutomationInput(),
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Nightly audit',
    prompt: 'Audit dependencies',
    directory: '/tmp/repo',
    agent: 'codex',
    model: 'gpt-5',
    effort: 'high',
    mode: 'terminal',
    schedule: { kind: 'cron', expression: '0 22 * * *' },
    nextRunAt: Date.now() + 60_000,
    lastRunAt: null,
    lastStatus: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const html = renderToStaticMarkup(
    <AutomationForm automation={existing} directories={['/tmp/repo']} save={async () => {}} cancel={() => {}} />,
  );
  expect(html).toContain('Nightly audit');
  expect(html).toContain('Audit dependencies');
  expect(html).toContain('0 22 * * *');
  expect(html).toContain('Save changes');
  expect(html).not.toContain('Templates');
});

test('Automations page renders sidebar, Inbox, and New automation button', () => {
  const html = renderToStaticMarkup(<Automations directories={[]} />);
  expect(html).toContain('New automation');
  expect(html).toContain('New group');
  expect(html).toContain('Inbox');
  expect(html).toContain('Alerts &amp; errors');
});
