import type { SessionSource } from "@shared/types";
import { Sparkles } from "lucide-react";

export function HarnessIcon({ source, className = "w-3 h-3" }: { source: SessionSource; className?: string }) {
  if (source === "antigravity") return <Sparkles aria-hidden="true" className={`${className} shrink-0`} data-testid="harness-icon-antigravity" />;
  return <img src={`/harness-icons/${source === "opencode2" ? "opencode" : source}.svg`} alt="" aria-hidden="true"
    className={`${className} shrink-0 object-contain`} data-testid={`harness-icon-${source}`} />;
}
