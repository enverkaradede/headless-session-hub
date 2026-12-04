/** A session's environment as a coloured chip; the colour follows the name on every device. */
import { ENVIRONMENT_TONE_CLASS, environmentTone } from "../lib/environments";

export function EnvironmentDot({ name, className = "" }: { name: string; className?: string }) {
  return <span className={`size-1.5 shrink-0 rounded-full ${ENVIRONMENT_TONE_CLASS[environmentTone(name)].dot} ${className}`} />;
}

export function EnvironmentChip({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const tone = ENVIRONMENT_TONE_CLASS[environmentTone(name)];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-md border font-medium ${size === "sm" ? "h-4 px-1 text-[10px]" : "h-5 px-1.5 text-[11px]"} ${tone.chip}`}>
      <EnvironmentDot name={name} />
      {name}
    </span>
  );
}
