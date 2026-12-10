/**
 * The QA result a run reported ("RESULT: blocked | …"), as a small coloured tag beside its status. The labels are
 * written in capitals rather than CSS-uppercased: under the Turkish locale "fail" would become "FAİL".
 */
import type { RunResult } from "../lib/review";

const RESULT_STYLE: Record<RunResult, { label: string; className: string }> = {
  pass: { label: "PASS", className: "border-jade/30 bg-jade/10 text-jade" },
  fail: { label: "FAIL", className: "border-rose-glow/30 bg-rose-glow/10 text-rose-glow" },
  blocked: { label: "BLOCKED", className: "border-beacon-400/30 bg-beacon-400/10 text-beacon-200" },
  skipped: { label: "SKIPPED", className: "border-white/10 bg-white/[0.04] text-ink-400" },
};

export function RunResultBadge({ result, size = "md" }: { result: RunResult; size?: "sm" | "md" }) {
  const style = RESULT_STYLE[result];
  return (
    <span
      title={`Son mesajdaki sonuç: ${style.label}`}
      className={`inline-flex shrink-0 items-center rounded-md border font-mono font-medium whitespace-nowrap ${size === "sm" ? "h-4 px-1 text-[9.5px] tracking-wide" : "h-5 px-1.5 text-[10.5px] tracking-wide"} ${style.className}`}
    >
      {style.label}
    </span>
  );
}
