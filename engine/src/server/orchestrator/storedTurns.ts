import type { StageAttempt } from '@shared/orchestrator';
import type { AgentSettingsMap } from '../workflow/agents';
import { command } from '../workflow/process';
import type { AntigravityAdapter } from '../antigravity/adapter';
import type { OpenCode2Adapter } from '../opencode2/adapter';
import { configuredCLI } from './launcher';

export interface StoredTurn {
  sessionId: string;
  at: number;
  key: string;
  message: string;
  error?: string;
}
export function storedTurns(openCode: OpenCode2Adapter, antigravity: AntigravityAdapter, settings: () => AgentSettingsMap) {
  const probed = new Map<string, number>();
  return async (a: StageAttempt): Promise<StoredTurn | undefined> => {
    if (a.agent === 'antigravity') {
      const links = antigravity.terminalLinks().filter((link) => link.pid === a.pid);
      const id = a.sessionId ?? (links.length === 1 ? links[0].session_id : undefined);
      return id ? antigravity.completedTurn(id) : undefined;
    }
    if (a.agent !== 'opencode' || !a.sessionId?.startsWith('opencode2:ses_')) return;
    const event = openCode.completedTurn(a.sessionId);
    if (event && event.at >= (a.eventsAfter ?? a.startedAt)) return event;
    // A newer v2 service may expose a session before the dashboard's SDK can load its message schema.
    // Ask the installed CLI for that one owned session, using only its recorded turn outcome and idle timestamp.
    const now = Date.now();
    if (now - (probed.get(a.launchId) ?? 0) < 5000) return;
    for (const [k, at] of probed) if (now - at > 60000) probed.delete(k);
    probed.set(a.launchId, now);
    const raw = a.sessionId.slice('opencode2:'.length);
    try {
      const json = JSON.parse(
        await command(
          [configuredCLI(settings().opencode, 'opencode'), 'api', 'session.get', '--param', 'sessionID=' + raw],
          { timeout: 3000 },
        ),
      );
      const row = json.data ?? json,
        at = row.time?.idle;
      if (
        row.id !== raw ||
        typeof at !== 'number' ||
        !['succeeded', 'failed', 'interrupted'].includes(row.outcome) ||
        (row.time?.busy ?? 0) > at
      )
        return;
      return {
        sessionId: a.sessionId,
        at,
        key: 'opencode:' + at,
        message: '',
        error: row.outcome === 'succeeded' ? undefined : 'OpenCode turn ' + row.outcome + '. Open the terminal for details.',
      };
    } catch {
      return;
    }
  };
}
