/** A one-line shell command with a copy button: text is not selectable in the app, so copying is a button. */
import { Check, Copy } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";

/** How long the check mark stays after copying. */
const COPIED_FLASH_MS = 1600;

export function ScriptLine({ command, label = "Script'ten:" }: { command: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex items-center gap-2 rounded-lg bg-harbor-950/70 py-1.5 pr-1.5 pl-3 ring-1 ring-white/[0.05]">
      {label && <span className="shrink-0 text-[11.5px] text-ink-500">{label}</span>}
      <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-200" title={command}>
        {command}
      </code>
      <motion.button
        type="button"
        title="Kopyala"
        aria-label="Kopyala"
        whileTap={{ scale: 0.9 }}
        onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true))}
        className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-500 transition-colors hover:bg-white/[0.05] hover:text-ink-50 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
      >
        {copied ? <Check className="size-3.5 text-jade" /> : <Copy className="size-3.5" />}
      </motion.button>
    </div>
  );
}
