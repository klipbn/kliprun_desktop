import { stageLabel, STAGES, type OrchestratorTask, type StageAttempt } from '@shared/orchestrator';
export function taskBrief(t: OrchestratorTask) {
  return (
    [
      '# ' + t.title,
      t.description,
      'Working folder: ' + t.directory,
      'Branch: ' + (t.run?.folder.branch || '(none)'),
      ...STAGES.map(
        (k) =>
          stageLabel(k) +
          ': ' +
          (t.stages[k].enabled
            ? [
                t.stages[k].agent,
                t.stages[k].model || 'default model',
                ...(t.stages[k].effort ? [t.stages[k].effort + ' effort'] : []),
                t.stages[k].pauseAfter ? 'pause for review' : 'continue',
              ].join(' · ')
            : 'disabled'),
      ),
    ].join('\n\n') + '\n'
  );
}
export function stagePrompt(t: OrchestratorTask, a: StageAttempt, files: string[]) {
  const folder = '.kliprun/tasks/' + t.slug,
    run = t.run!,
    n = a.round;
  const read = ['TASK.md'];
  if (a.stage !== 'plan' && t.stages.plan.enabled) read.push('PLAN.md');
  if (a.stage === 'review') read.push('IMPLEMENTATION-' + n + '.md');
  if (a.stage !== 'plan')
    read.push(
      ...files
        .filter((f) => /^REVIEW-\d+\.md$/.test(f) && Number(f.match(/\d+/)?.[0]) < n)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .slice(a.stage === 'review' ? 0 : -1),
    );
  if (files.includes('HUMAN.md')) read.push('HUMAN.md');
  const lines = [
    '# KlipRun Orchestrator · ' + stageLabel(a.stage) + (n > 1 ? ', round ' + n : ''),
    'Task: ' + t.title,
    'Working folder: ' + t.directory,
    'Task folder: ' + folder,
    'You are one stage of a pipeline: Plan → Implementation → Review. The user watches this terminal and may write here.',
    'Read the files listed below in the task folder before starting. User comments in HUMAN.md override earlier files.',
    'Do not commit, push, or create or switch branches. The user handles Git.',
    a.stage === 'plan'
      ? 'Record reasonable assumptions in the plan. Ask one focused question here only if the answer is necessary to choose an approach. Use status: needs_input only with that question.'
      : 'If blocked or the task is ambiguous, ask the user here and wait. Use status: needs_input only with a question.',
    'Write in the language of TASK.md. Keep front matter keys and values in English. Write the output file last, then end your turn with one short line.',
    'Read: ' + read.join(', ') + '.',
  ];
  let sections: string;
  if (a.stage === 'plan') {
    lines.push(
      'If the task brief and user comments give you enough to act, draft PLAN.md directly. A simple task usually needs one to three steps and one acceptance check.',
      'When a specific unknown would change your plan, read the relevant local file or the reference supplied as the task brief. Stop exploring as soon as you can outline the work.',
      'Leave data collection, credential and access checks, builds and test runs to Implementation. For a report, describe the source, filters and verification as steps. Use external services during Plan only to read an explicitly referenced brief or to answer a research question the user assigned to this stage.',
      'Your only file change during Plan is PLAN.md in the task folder. Keep each section brief and mark inapplicable sections N/A.',
    );
    const history = files
      .filter((p) => /^history\/PLAN-\d+\.md$/.test(p))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .at(-1);
    if (history) lines.push('The user returned the previous plan (' + history + '). Address the latest entry in HUMAN.md.');
    sections =
      'Goal; Acceptance criteria (checklist); Steps; Files likely to change; Verification; Risks and open questions.';
  } else if (a.stage === 'implementation') {
    lines.push(
      t.stages.plan.enabled
        ? 'Follow PLAN.md.'
        : 'There is no separate plan: plan briefly yourself and describe the plan in Summary.',
      'Implement the change and run the checks that prove it works. In the task folder write only ' + a.outputFile + '.',
    );
    const review = read.find((f) => f.startsWith('REVIEW-'));
    if (review) lines.push('Fix every [blocking] finding in ' + review + '; if you disagree with one, explain why.');
    sections =
      'Summary; Changes; Commands run; Tests; Deviations from the plan; ' +
      (n > 1 ? 'Review findings addressed; ' : '') +
      'Open issues.';
  } else {
    lines.push(
      'Inspect the actual changes. ' +
        (run.folder.root
          ? 'Read changes/round-' +
            n +
            '.diff' +
            (n > 1 ? ' and changes/round-' + n + '-delta.diff' : '') +
            ' and open the changed files.'
          : 'There is no Git repository: inspect the files listed in IMPLEMENTATION-' + n + '.md.'),
      'Run checks. Do not modify project files outside the task folder.',
      'Use acceptance criteria from ' + (t.stages.plan.enabled ? 'PLAN.md.' : 'TASK.md.'),
      'Choose exactly one verdict: approved when criteria are met, changes_requested when at least one finding is [blocking], or needs_input when you need an answer from the user.',
    );
    if (
      run.attempts
        .findLast((x) => x.stage === 'implementation' && x.round === n)
        ?.warnings.includes('No file changes in this round.')
    )
      lines.push('KlipRun found no file changes in this round.');
    sections =
      'Summary; Findings (R-k [blocking|suggestion] path:line — problem → required change); Verified;' +
      (n > 1 ? ' Previous findings.' : '');
  }
  lines.push(
    'Write ' + folder + '/' + a.outputFile + ':',
    '---',
    'kliprun: ' + a.stage,
    ...(a.stage === 'plan' ? [] : ['round: ' + n]),
    'status: done',
    ...(a.stage === 'review' ? ['verdict: approved | changes_requested | needs_input'] : []),
    '---',
    'Sections: ' + sections,
  );
  return lines.join('\n') + '\n';
}
