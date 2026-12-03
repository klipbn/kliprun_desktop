import { sessionTitle, type OrchestratorTask, type StageAttempt } from '@shared/orchestrator';
import { COLUMNS, type BoardPayload, type CardPayload } from '@shared/types';
type NamedSession = Pick<StageAttempt, 'round' | 'agent' | 'model' | 'status' | 'launchId' | 'sessionId' | 'pid'> & {
  stage: StageAttempt['stage'] | 'supervisor';
};
interface Entry {
  task: OrchestratorTask;
  attempt: NamedSession;
  current: boolean;
  runId: string;
}
export class SessionIndex {
  private entries: Entry[] = [];
  constructor(tasks: OrchestratorTask[]) {
    for (const task of tasks)
      for (const run of [task.run, ...task.previousRuns]) {
        if (!run) continue;
        for (const s of run.supervisorSessions ?? [])
          this.entries.push({
            task,
            runId: run.id,
            current: false,
            attempt: { ...s, stage: 'supervisor', status: 'done', launchId: s.sessionId },
          });
        const launches = new Map(run.attempts.map((a) => [a.launchId, a]));
        for (const attempt of [...launches.values()].sort((a,b)=>b.startedAt-a.startedAt))
          this.entries.push({ task, attempt, current: run === task.run && attempt === run.attempts.at(-1), runId: run.id });
      }
  }
  private match(id: string, pid?: number) {
    const exact = this.entries.filter((e) => e.attempt.sessionId === id);
    const hits = exact.length
      ? exact
      : this.entries.filter(
          (e) =>
            pid &&
            !e.attempt.sessionId &&
            e.task.run?.id === e.runId &&
            e.attempt.pid === pid &&
            id.startsWith(e.attempt.agent + ':'),
        );
    if (
      !hits.length ||
      hits.some(
        (h) =>
          h.task.id !== hits[0].task.id ||
          h.attempt.stage !== hits[0].attempt.stage ||
          (!exact.length && h.attempt.launchId !== hits[0].attempt.launchId),
      )
    )
      return;
    return hits.find((h) => h.current) ?? hits[0];
  }
  title(id: string, model?: string | null) {
    const hit = this.match(id);
    return hit ? sessionTitle(hit.task.title, hit.attempt, model) : undefined;
  }
  board(board: BoardPayload) {
    if (!this.entries.length) return board;
    const data = structuredClone(board),
      parents = new Map<string, CardPayload>(),
      children = new Map<CardPayload, string>();
    const all = COLUMNS.flatMap((key) => data.columns[key].cards);
    const pids = new Map<number, number>();
    for (let i = 0; i < all.length; i++) {
      const card = all[i];
      all.push(...card.children);
      if (card.terminal) pids.set(card.terminal.pid, (pids.get(card.terminal.pid) ?? 0) + 1);
    }
    const visit = (c: CardPayload) => {
      const pid =
        c.terminal &&
        pids.get(c.terminal.pid) === 1 &&
        (!c.terminal.candidates.length || c.terminal.session_id === c.session_id)
          ? c.terminal.pid
          : undefined;
      const hit = this.match(c.session_id, pid);
      if (hit) {
        c.orchestrator = {
          taskId: hit.task.id,
          stage: hit.attempt.stage,
          round: hit.attempt.round,
          current: hit.current,
          originalTitle: c.title,
        };
        c.title = sessionTitle(hit.task.title, hit.attempt, c.model_ref);
        if (hit.current) parents.set(hit.runId, c);
        else children.set(c, hit.runId);
      }
      c.children.forEach(visit);
    };
    for (const key of COLUMNS) data.columns[key].cards.forEach(visit);
    const contains = (root: CardPayload, target: CardPayload): boolean =>
      root === target || root.children.some((c) => contains(c, target));
    const moved = new Set<CardPayload>();
    const nest = (cards: CardPayload[]): CardPayload[] =>
      cards.filter((c) => {
        c.children = nest(c.children);
        const parent = parents.get(children.get(c) ?? '');
        if (!parent || contains(c, parent)) return true;
        moved.add(c);
        c.parent_id = parent.session_id;
        return false;
      });
    for (const key of COLUMNS) data.columns[key].cards = nest(data.columns[key].cards);
    for (const [child, id] of children) {
      const parent = parents.get(id);
      if (parent && moved.has(child) && child.parent_id === parent.session_id && !parent.children.includes(child))
        parent.children.push(child);
    }
    const count = (c: CardPayload): number => 1 + c.children.reduce((n, child) => n + count(child), 0);
    for (const key of COLUMNS) data.columns[key].count = data.columns[key].cards.reduce((n, c) => n + count(c), 0);
    return data;
  }
  statistics(value: unknown) {
    if (!value || typeof value !== 'object' || !this.entries.length) return value;
    const data = value as Record<string, unknown>;
    const rename = (row: unknown) => {
      if (!row || typeof row !== 'object') return;
      const r = row as { id?: string; title?: string; top_model?: string; models?: string[] };
      if (r.id && typeof r.title === 'string') r.title = this.title(r.id, r.top_model ?? r.models?.[0]) ?? r.title;
    };
    for (const key of ['sessions', 'rows', 'participants', 'scatter'])
      if (Array.isArray(data[key])) data[key].forEach(rename);
    rename(data.session);
    return data;
  }
}
