import type { Hono } from "hono";
import type { BoardService } from "../boardService";
import type { CodexTerminalRunState } from "../codex/adapter";

export function registerBoardRoute(app: Hono, service: BoardService) {
  app.get("/api/board", (c) => {
    const ifNoneMatch = c.req.header("If-None-Match");
    const result = service.getBoard(ifNoneMatch);
    if (result.notModified) {
      return c.body(null, 304, { ETag: result.etag, "Cache-Control": "no-cache" });
    }
    c.header("ETag", result.etag);
    c.header("Cache-Control", "no-cache");
    return c.json(result.data);
  });
}

export function registerSessionRoute(app: Hono, service: BoardService) {
  app.get("/api/session/:id", async c => {
    const id = c.req.param("id");
    if (id.startsWith("opencode2:")) {
      if (!/^opencode2:ses_[a-zA-Z0-9_-]+$/.test(id)) return c.json({ error: "invalid session id" }, 400);
      return c.json(await service.getOpenCode2SessionDetail(id));
    }
    if (!/^ses_[a-zA-Z0-9_-]+$/.test(id) && !/^(?:codex|claude):[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) {
      return c.json({ error: "invalid session id" }, 400);
    }
    return c.json(service.getSessionDetail(id));
  });
}

export function registerHealthRoute(app: Hono, service: BoardService) {
  app.get("/api/health", (c) => {
    return c.json({
      ok: true,
      tui_directories: service.tuiCount(),
      codex_diagnostics: service.codexDiagnostics(),
      claude_diagnostics: service.claudeDiagnostics(),
      opencode2_diagnostics: service.openCode2Diagnostics(),
      uptime_s: Math.floor((Date.now() - service.startedAt) / 1000),
    });
  });
}

/** Optional OSC 7501 state reported by the desktop terminal; false when present but malformed. */
function codexRunState(body: Record<string, unknown>): CodexTerminalRunState | null | false {
  if (body.run_state === undefined || body.run_state === null) return null;
  const now = Date.now();
  if (!["working", "blocked", "idle"].includes(body.run_state as string) || typeof body.run_state_since !== "number" ||
    !Number.isFinite(body.run_state_since) || body.run_state_since <= 0 || body.run_state_since > now + 60_000 ||
    (body.run_kind !== undefined && body.run_kind !== null && (typeof body.run_kind !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/.test(body.run_kind)))) return false;
  return { state: body.run_state as CodexTerminalRunState["state"], kind: typeof body.run_kind === "string" ? body.run_kind : null,
    since: Math.min(body.run_state_since, now) };
}

export function registerTerminalLinksRoute(app: Hono, service: BoardService) {
  app.get("/api/terminal-links", c => c.json({ links: service.terminalLinks(), codex_terminals: service.codexTerminals() }));
  app.post("/api/codex/terminal-observation", async c => {
    const body = await c.req.json().catch(() => null);
    if (!body || !Number.isSafeInteger(body.pid) || body.pid <= 0 || typeof body.generation !== "string" ||
      !body.generation.length || body.generation.length > 128 || (body.session_prefix !== null &&
      (typeof body.session_prefix !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{5}(?:[a-f0-9]{7})?$/i.test(body.session_prefix)))) {
      return c.json({ error: "Invalid terminal session observation" }, 400);
    }
    const runState = codexRunState(body);
    if (runState === false) return c.json({ error: "Invalid terminal run state" }, 400);
    if (!service.observeCodexTerminalSession(body.pid, body.session_prefix, body.generation, runState)) {
      return c.json({ error: "Terminal or session is not yet resolved" }, 409);
    }
    return c.json({ ok: true });
  });
  app.post("/api/codex/terminal-session", async c => {
    const body = await c.req.json().catch(() => null);
    if (!body || !Number.isSafeInteger(body.pid) || body.pid <= 0 || typeof body.generation !== "string" || body.generation.length > 128 ||
      (body.session_id !== null && (typeof body.session_id !== "string" || !/^codex:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.session_id)))) {
      return c.json({ error: "Invalid terminal session selection" }, 400);
    }
    if (!service.selectCodexTerminalSession(body.pid, body.session_id, body.generation)) {
      return c.json({ error: "Terminal or session changed; refresh the board and try again" }, 409);
    }
    return c.json({ ok: true });
  });
}
