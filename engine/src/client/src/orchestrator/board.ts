import { STAGES, taskColumn, type OrchestratorTask, type OrchestratorColumn, type TaskSettings } from '@shared/orchestrator';
export interface BoardTask extends OrchestratorTask {
  column: OrchestratorColumn;
  queuePosition?: number;
  queuedBehind?: string;
}
export interface BoardData {
  tasks: BoardTask[];
  selection: { selected?: string; width?: number; lastSettings?: TaskSettings };
}
export const columns = ['todo', ...STAGES, 'done'] as const;
export const columnNames = { todo: 'To Do', plan: 'Plan', implementation: 'Implementation', review: 'Review', done: 'Done' };
export function dropAction(t: OrchestratorTask, target: OrchestratorColumn) {
  const current = taskColumn(t.run);
  if (current === 'todo')
    return target === 'todo' ? 'reorder' : target === STAGES.find((k) => t.stages[k].enabled) ? 'start' : null;
  const gate = t.run?.wait?.reason === 'gate' || t.run?.wait?.reason === 'hold';
  if (gate && columns.indexOf(target) > columns.indexOf(current)) return 'approve';
  if (
    (gate || t.run?.status === 'needs_attention') &&
    target !== 'todo' &&
    target !== 'done' &&
    t.stages[target].enabled &&
    columns.indexOf(target) < columns.indexOf(current)
  )
    return 'return';
  return null;
}
export async function request<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch('/api/orchestrator' + path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error ?? 'Request failed.');
  return data;
}
