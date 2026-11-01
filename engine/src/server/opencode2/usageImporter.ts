import type { SessionInfo, SessionMessageInfo } from "@opencode/client";
import type { UsageEvent, UsageImportStatus } from "@shared/usage";
import { scrub } from "../security";
import { nonnegative } from "../usage/normalize";
import type { UsageImportSink } from "../usage/importer";
import { openCode2Model, openCode2Tokens, type OpenCode2Client } from "./adapter";

const PAGE = 200;
/** Set once an OpenCode 2 service has answered; until then the source stays out of status lists. */
export const OPENCODE2_SEEN_CHECKPOINT = "opencode2_service_seen";
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));
class ImportCancelled extends Error {}

export interface OpenCode2UsageImporterOptions {
  connect: () => Promise<OpenCode2Client | undefined>;
  onProgress?: (status: UsageImportStatus) => void;
  now?: () => number;
  requestTimeoutMs?: number;
}

export class OpenCode2UsageImporter {
  private client: OpenCode2Client | undefined;
  private inFlight: Promise<UsageImportStatus> | null = null;
  private stopping = false;
  private state: UsageImportStatus = { source: "opencode2", state: "loading", indexed: 0, total: 0, updated_at: null, skipped: 0, message: null };

  constructor(private readonly options: OpenCode2UsageImporterOptions, private readonly sink: UsageImportSink) {}

  get status(): UsageImportStatus { return { ...this.state }; }
  /** False until a V2 service has ever been reached, so machines without OpenCode 2 show no warning. */
  get discovered(): boolean { return this.seen ||= this.sink.getCheckpoint(OPENCODE2_SEEN_CHECKPOINT) === true; }
  private seen = false;
  stop(): void { this.stopping = true; }
  private checkStopped(): void { if (this.stopping) throw new ImportCancelled(); }
  private requestOptions(): { signal: AbortSignal } {
    return { signal: AbortSignal.timeout(this.options.requestTimeoutMs ?? 10_000) };
  }
  private update(patch: Partial<UsageImportStatus>): void {
    this.state = { ...this.state, ...patch };
    if (this.discovered) this.options.onProgress?.(this.status);
  }

  runOnce(): Promise<UsageImportStatus> {
    if (this.inFlight) return this.inFlight;
    if (this.stopping) return Promise.resolve(this.status);
    this.inFlight = this.run().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  private async run(): Promise<UsageImportStatus> {
    this.update({ state: "loading", indexed: 0, total: 0, skipped: 0, message: null });
    try {
      this.client ??= await this.options.connect();
      if (!this.client) throw new Error("OpenCode 2 service is not running");
      const info = await this.client.server.info(this.requestOptions());
      if (!info.version.startsWith("2.")) throw new Error(`Unsupported OpenCode 2 service version: ${info.version}`);
      if (!this.discovered) { this.sink.setCheckpoint(OPENCODE2_SEEN_CHECKPOINT, true); this.seen = true; }
      const identity = `${info.pid}:${info.version}`;
      let cursor: string | undefined;
      let indexed = 0, total = 0;
      do {
        this.checkStopped();
        const page = await this.client.session.list({ limit: PAGE, ...(cursor ? { cursor } : { order: "asc" as const }) }, this.requestOptions());
        total += page.data.length;
        this.update({ total });
        for (const row of page.data) {
          this.checkStopped();
          await this.importSession(row, identity);
          indexed++;
          this.update({ indexed });
        }
        cursor = page.cursor.next ?? undefined;
        await pause();
      } while (cursor);
      this.checkStopped();
      this.update({ state: "ready", indexed, total, updated_at: (this.options.now ?? Date.now)() });
    } catch (error) {
      if (error instanceof ImportCancelled || this.stopping) return this.status;
      this.client = undefined;
      this.update({ state: "unavailable", message: scrub(error instanceof Error ? error.message : String(error)) });
    }
    return this.status;
  }

  private async importSession(row: SessionInfo, identity: string): Promise<void> {
    const sessionId = `opencode2:${row.id}`;
    this.sink.upsertSession({ id: sessionId, source: "opencode2", parent_id: row.parentID ? `opencode2:${row.parentID}` : null,
      title: scrub(row.title ?? ""), directory: scrub(row.location.directory), created_at: row.time.created, updated_at: row.time.updated });
    const key = `opencode2:${row.id}`;
    const stamp = `2:${identity}:${row.time.updated}`;
    const previous = this.sink.getCheckpoint(key) as { stamp?: string } | null;
    if (previous?.stamp === stamp) return;
    const events: UsageEvent[] = [];
    let cursor: string | undefined;
    do {
      this.checkStopped();
      const page = await this.client!.message.list({ sessionID: row.id, limit: PAGE, ...(cursor ? { cursor } : { order: "asc" as const }) }, this.requestOptions());
      for (const message of page.data) {
        const event = this.event(row, message);
        if (event) events.push(event);
      }
      cursor = page.cursor.next ?? undefined;
      await pause();
    } while (cursor);
    this.checkStopped();
    this.sink.replaceEvents(sessionId, events);
    this.sink.setCheckpoint(key, { stamp });
  }

  private event(session: SessionInfo, message: SessionMessageInfo): UsageEvent | null {
    const sessionId = `opencode2:${session.id}`;
    if (message.type === "user") {
      const at = nonnegative(message.time.created) ?? null;
      return { id: `opencode2:message:${message.id}`, session_id: sessionId, at, kind: "turn",
        agent: scrub(session.agent ?? null), model: openCode2Model(session.model), tokens: null, cost: null, incomplete: at === null };
    }
    if (message.type !== "assistant" && (message.type !== "compaction" || message.status === "running")) return null;
    const at = nonnegative(message.type === "assistant" ? message.time.completed : message.time.created) ?? null;
    if (!message.tokens && at === null) return null;
    const total = openCode2Tokens(message.tokens);
    const tokens = total === null || !message.tokens ? null : { total, input: message.tokens.input, output: message.tokens.output,
      reasoning: message.tokens.reasoning, cache_read: message.tokens.cache.read, cache_write: message.tokens.cache.write, other: 0 };
    const model = openCode2Model(message.type === "assistant" || message.status === "completed" ? message.model : undefined);
    return { id: `opencode2:message:${message.id}`, session_id: sessionId, at, kind: "usage",
      agent: message.type === "assistant" ? scrub(message.agent) : "compaction", model, tokens, cost: nonnegative(message.cost), incomplete: !tokens || at === null || model === null };
  }
}
