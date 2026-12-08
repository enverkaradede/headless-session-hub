/** A multi-line text to paste elsewhere (a CLAUDE.md section), shown as-is with one copy button. */
import { Check, Copy } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";

/** How long the confirmation stays after copying. */
const COPIED_FLASH_MS = 1600;

export function CopyBlock({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="relative rounded-lg bg-harbor-950/70 ring-1 ring-white/[0.05]">
      <pre className="scroll-quiet max-h-56 overflow-auto px-3 py-2.5 pr-24 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-ink-200">{text}</pre>
      <motion.button
        type="button"
        whileTap={{ scale: 0.94 }}
        onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
        className="absolute top-1.5 right-1.5 flex h-7 items-center gap-1.5 rounded-md bg-harbor-850 px-2 text-[11.5px] font-medium text-ink-200 ring-1 ring-white/[0.08] transition-colors hover:text-ink-50 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
      >
        {copied ? <Check className="size-3.5 text-jade" /> : <Copy className="size-3.5" />}
        {copied ? "Kopyalandı" : label}
      </motion.button>
    </div>
  );
}
