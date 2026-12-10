/** A session's environment as a coloured chip; the colour follows the name on every device. */
import { ENVIRONMENT_TONE_CLASS, environmentTone } from "../lib/environments";

export function EnvironmentDot({ name, className = "" }: { name: string; className?: string }) {
  return <span className={`size-1.5 shrink-0 rounded-full ${ENVIRONMENT_TONE_CLASS[environmentTone(name)].dot} ${className}`} />;
}

/** Tooltip of a chip whose environment the hub guessed from the prompt. */
export const INFERRED_ENVIRONMENT_HINT = "Prompt'tan tahmin edildi; script HUB_ENV vermedi";

/** `inferred`: guessed from the prompt rather than declared, drawn with a dashed border and a "~". */
export function EnvironmentChip({ name, size = "md", inferred = false }: { name: string; size?: "sm" | "md"; inferred?: boolean }) {
  const tone = ENVIRONMENT_TONE_CLASS[environmentTone(name)];
  return (
    <span
      title={inferred ? INFERRED_ENVIRONMENT_HINT : undefined}
      className={`inline-flex shrink-0 items-center gap-1 rounded-md border font-medium whitespace-nowrap ${size === "sm" ? "h-4 px-1 text-[10px]" : "h-5 px-1.5 text-[11px]"} ${tone.chip} ${inferred ? "border-dashed" : ""}`}
    >
      <EnvironmentDot name={name} />
      {inferred && <span aria-label="tahmini">~</span>}
      {name}
    </span>
  );
}
