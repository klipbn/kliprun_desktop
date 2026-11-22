export const CONVERSATION_UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function isSessionId(id: string): boolean {
  if (/^(?:opencode2:)?ses_[a-zA-Z0-9_-]+$/.test(id)) return true;
  const match = /^(?:codex|claude|antigravity):(.+)$/i.exec(id);
  return !!match && CONVERSATION_UUID.test(match[1]);
}

/** Session links opened by the optional desktop companion. */
export function linkedSessionId(search: string): string | null {
  const id = new URLSearchParams(search).get("session");
  return id && isSessionId(id) ? id : null;
}
