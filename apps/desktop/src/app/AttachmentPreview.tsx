/**
 * A file of a message, opened over the window: an image at full size, a PDF in the system's own viewer, a text
 * file as text. Used for sent files in the timeline and for files still waiting in the composer's tray.
 */
import type { AttachmentMediaType } from "@hub/protocol";
import { Check, Copy, FileWarning, LoaderCircle, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { base64ToBytes, formatBytes } from "../lib/attachments";

/** What to preview; `load` gives the file's bytes as base64 (fetched from the engine, or already in the tray). */
export interface PreviewTarget {
  name: string;
  mediaType: AttachmentMediaType;
  size: number;
  load: () => Promise<string>;
}

const SHELL_SPRING = { type: "spring", stiffness: 380, damping: 36, mass: 0.9 } as const;
const COPIED_FLASH_MS = 1600;

type Loaded = { kind: "image"; url: string } | { kind: "pdf"; url: string } | { kind: "text"; text: string };

/** Turns the bytes into what the viewer shows. A PDF gets a blob: URL, revoked when the preview closes. */
function present(mediaType: AttachmentMediaType, data: string): Loaded {
  if (mediaType === "text/plain") return { kind: "text", text: new TextDecoder().decode(base64ToBytes(data)) };
  if (mediaType === "application/pdf") return { kind: "pdf", url: URL.createObjectURL(new Blob([base64ToBytes(data)], { type: "application/pdf" })) };
  return { kind: "image", url: `data:${mediaType};base64,${data}` };
}

export function AttachmentPreview({ target, onClose }: { target: PreviewTarget | null; onClose: () => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setLoaded(null);
    setFailed(false);
    if (!target) return;
    let cancelled = false;
    let made: Loaded | null = null;
    target
      .load()
      .then((data) => {
        if (cancelled) return;
        made = present(target.mediaType, data);
        setLoaded(made);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (made?.kind === "pdf") URL.revokeObjectURL(made.url);
    };
  }, [target]);

  useEffect(() => {
    if (!target) return;
    // Capture phase, before the app-level Esc that would close the whole session.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [target, onClose]);

  return createPortal(
    <AnimatePresence>
      {target && (
        <motion.div
          key="preview"
          role="dialog"
          aria-modal="true"
          aria-label={target.name}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-harbor-950/85 p-8 backdrop-blur-sm"
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0, y: 8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.97, opacity: 0 }}
            transition={SHELL_SPRING}
            onClick={(event) => event.stopPropagation()}
            className={`flex max-h-full flex-col overflow-hidden rounded-3xl border border-white/[0.08] bg-gradient-to-b from-harbor-850 to-harbor-900 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.9),0_0_60px_-30px_rgba(255,169,92,0.45)] ${
              target.mediaType.startsWith("image/") ? "max-w-full" : "h-full w-full max-w-[960px]"
            }`}
          >
            <header className="flex items-center gap-3 border-b border-white/[0.06] px-5 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-medium text-ink-50">{target.name}</div>
                <div className="text-[11.5px] text-ink-500">
                  {formatBytes(target.size)} · Esc ile kapat
                </div>
              </div>
              {loaded?.kind === "text" && <CopyText text={loaded.text} />}
              <motion.button
                type="button"
                aria-label="Önizlemeyi kapat"
                whileTap={{ scale: 0.92 }}
                onClick={onClose}
                className="grid size-8 place-items-center rounded-lg text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-ink-50 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
              >
                <X className="size-4" />
              </motion.button>
            </header>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1, duration: 0.2 }} className="flex min-h-0 flex-1 items-center justify-center">
              <PreviewBody loaded={loaded} failed={failed} name={target.name} />
            </motion.div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function PreviewBody({ loaded, failed, name }: { loaded: Loaded | null; failed: boolean; name: string }) {
  if (failed) {
    return (
      <div className="flex flex-col items-center gap-2 p-16 text-[12.5px] text-ink-400">
        <FileWarning className="size-6 text-rose-glow" />
        Dosya yüklenemedi.
      </div>
    );
  }
  if (!loaded) return <LoaderCircle className="m-16 size-5 animate-spin text-ink-400" />;
  if (loaded.kind === "image") return <img src={loaded.url} alt={name} className="max-h-[78vh] max-w-[86vw] object-contain" />;
  if (loaded.kind === "pdf") return <iframe src={loaded.url} title={name} className="h-full w-full bg-white" />;
  return <pre className="scroll-quiet h-full w-full overflow-auto px-5 py-4 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-ink-200">{loaded.text}</pre>;
}

/** Text in the app is not selectable, so a text preview copies with a button. */
function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.94 }}
      onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
      className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-ink-200 ring-1 ring-white/[0.08] transition-colors hover:bg-white/[0.05] hover:text-ink-50"
    >
      {copied ? <Check className="size-3.5 text-jade" /> : <Copy className="size-3.5" />}
      {copied ? "Kopyalandı" : "Kopyala"}
    </motion.button>
  );
}
