/**
 * Attaching files to a message being written: the picker, paste, drag and drop, and the tray above the field.
 * The same pieces serve the composer of a session and the new-session form.
 */
import { ENGINE_FEATURES } from "@hub/protocol";
import { FileText, FileType2, Paperclip, Upload, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ATTACHMENT_ACCEPT, fileFromBase64, formatBytes, pastedPaths, readAttachment, type PendingAttachment } from "../lib/attachments";
import { shell } from "../lib/ipc";
import { AttachmentPreview, type PreviewTarget } from "./AttachmentPreview";
import { useHub } from "../lib/store";
import { useToasts } from "../ui/toasts";

const CHIP_SPRING = { type: "spring", stiffness: 500, damping: 38 } as const;

/** Whether the device's engine keeps attachments; an older one would drop them without a word. */
export function useAttachmentsSupported(device: string): boolean {
  return useHub((state) => state.devices[device]?.info?.features?.includes(ENGINE_FEATURES.attachments) ?? false);
}

export interface AttachmentDraft {
  items: PendingAttachment[];
  add: (files: Iterable<File>) => Promise<void>;
  /** Attaches the files at pasted paths; returns the paths that could not be read. */
  addPaths: (paths: readonly string[]) => Promise<string[]>;
  remove: (key: string) => void;
  /** Drops the files that were sent; files added while sending stay. */
  removeSent: (keys: readonly string[]) => void;
  clear: () => void;
}

/** The files of the message being written. Files are read one by one so every limit sees the ones before. */
export function useAttachmentDraft(): AttachmentDraft {
  const { push } = useToasts();
  const [items, setItems] = useState<PendingAttachment[]>([]);
  const current = useRef(items);
  current.current = items;
  // A clear (another session opened) starts a new generation; a read still running for the old one is dropped.
  const generation = useRef(0);
  const add = useCallback(
    async (files: Iterable<File>) => {
      const started = generation.current;
      for (const file of files) {
        const result = await readAttachment(file, current.current);
        if (generation.current !== started) return;
        if (typeof result === "string") {
          push("error", result);
          continue;
        }
        current.current = [...current.current, result];
        setItems(current.current);
      }
    },
    [push],
  );
  const addPaths = useCallback(
    async (paths: readonly string[]) => {
      const failed: string[] = [];
      const files: File[] = [];
      for (const path of paths) {
        try {
          const file = await shell.readPastedFile(path);
          files.push(fileFromBase64(file.name, file.data));
        } catch {
          failed.push(path);
        }
      }
      await add(files);
      return failed;
    },
    [add],
  );
  const remove = useCallback((key: string) => setItems((list) => list.filter((item) => item.key !== key)), []);
  const removeSent = useCallback((keys: readonly string[]) => setItems((list) => list.filter((item) => !keys.includes(item.key))), []);
  const clear = useCallback(() => {
    generation.current += 1;
    current.current = [];
    setItems([]);
  }, []);
  return { items, add, addPaths, remove, removeSent, clear };
}

/**
 * Paste into a message field: a screenshot or copied file attaches; a text that is only image or PDF paths
 * (a clipboard manager's screenshot, a Finder copy) attaches those files; anything else pastes as text. A
 * path that cannot be read is pasted as the text it was, so nothing the owner pasted is lost.
 */
export function usePasteAttachments(draft: AttachmentDraft, enabled: boolean) {
  return (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!enabled) return;
    const files = [...event.clipboardData.files];
    if (files.length > 0) {
      event.preventDefault();
      void draft.add(files);
      return;
    }
    const text = event.clipboardData.getData("text/plain");
    const paths = pastedPaths(text);
    if (!paths) return;
    event.preventDefault();
    const field = event.currentTarget;
    void draft.addPaths(paths).then((failed) => {
      if (failed.length === 0) return;
      field.focus();
      // execCommand keeps the field's undo history, unlike setting its value.
      document.execCommand("insertText", false, failed.join("\n"));
    });
  };
}

/**
 * Drag and drop of files onto an area. Counts enter/leave pairs, since moving over a child element fires a
 * leave on the parent; only drags that carry files light the area up.
 */
export function useFileDrop(onFiles: (files: File[]) => void, enabled: boolean) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const carriesFiles = (event: DragEvent) => enabled && event.dataTransfer.types.includes("Files");
  const bind = {
    onDragEnter: (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth.current += 1;
      setDragging(true);
    },
    onDragOver: (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth.current = 0;
      setDragging(false);
      onFiles([...event.dataTransfer.files]);
    },
  };
  return { dragging, bind };
}

/** The lit frame over an area while files are dragged onto it. */
/** `className` places the frame: inset inside a large area by default, or edge to edge over a card. */
export function DropOverlay({ visible, label = "Bırak, mesaja eklensin", className = "inset-3 rounded-3xl" }: { visible: boolean; label?: string; className?: string }) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className={`pointer-events-none absolute z-40 grid place-items-center border-2 border-dashed border-beacon-400/60 bg-harbor-950/70 backdrop-blur-[2px] ${className}`}
        >
          <motion.div initial={{ scale: 0.94, y: 6 }} animate={{ scale: 1, y: 0 }} transition={CHIP_SPRING} className="flex flex-col items-center gap-2 text-beacon-200">
            <span className="grid size-11 place-items-center rounded-xl bg-beacon-400/10 ring-1 ring-beacon-400/25">
              <Upload className="size-5" />
            </span>
            <span className="text-[13.5px] font-medium">{label}</span>
            <span className="text-[11.5px] text-ink-400">Görsel, PDF ya da metin dosyası</span>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The paperclip: opens the file picker. */
export function AttachButton({ onFiles, disabled, title }: { onFiles: (files: File[]) => void; disabled: boolean; title: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <motion.button
        type="button"
        aria-label="Dosya ekle"
        title={title}
        disabled={disabled}
        whileTap={disabled ? undefined : { scale: 0.92 }}
        onClick={() => input.current?.click()}
        className="grid size-[42px] shrink-0 place-items-center rounded-xl text-ink-400 ring-1 ring-white/[0.08] transition-colors hover:bg-white/[0.05] hover:text-ink-50 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-400"
      >
        <Paperclip className="size-4" />
      </motion.button>
      <input
        ref={input}
        type="file"
        multiple
        accept={ATTACHMENT_ACCEPT}
        className="hidden"
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
    </>
  );
}

/** The files a message will carry: each opens a preview, and each can be removed before sending. */
export function AttachmentTray({ items, onRemove }: { items: readonly PendingAttachment[]; onRemove: (key: string) => void }) {
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const close = useCallback(() => setPreview(null), []);
  const open = (item: PendingAttachment) => setPreview({ name: item.name, mediaType: item.mediaType, size: item.size, load: async () => item.data });
  return (
    <>
    <AttachmentPreview target={preview} onClose={close} />
    <AnimatePresence initial={false}>
      {items.length > 0 && (
        <motion.ul
          key="tray"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={CHIP_SPRING}
          // overflow-hidden runs the height animation; the padding keeps each corner × (6px outside its chip) inside it.
          className="flex flex-wrap gap-2 overflow-hidden pt-2 pr-2 pb-2"
          aria-label="Ekler"
        >
          <AnimatePresence initial={false}>
            {items.map((item) => (
              <motion.li key={item.key} layout initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={CHIP_SPRING} className="group relative">
                <button
                  type="button"
                  onClick={() => open(item)}
                  title={`${item.name} · ${formatBytes(item.size)} · önizle`}
                  className="block rounded-xl focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
                >
                  {item.preview ? (
                    <img src={item.preview} alt={item.name} className="size-14 rounded-xl object-cover ring-1 ring-white/10 transition-opacity hover:opacity-90" />
                  ) : (
                    <span className="flex h-14 max-w-[220px] items-center gap-2.5 rounded-xl bg-harbor-950/70 px-3 text-left ring-1 ring-white/10 transition-colors hover:bg-harbor-950/90">
                      {item.mediaType === "application/pdf" ? <FileType2 className="size-5 shrink-0 text-rose-glow/80" /> : <FileText className="size-5 shrink-0 text-harbor-300" />}
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] text-ink-50">{item.name}</span>
                        <span className="block text-[11px] text-ink-500">{formatBytes(item.size)}</span>
                      </span>
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`${item.name} ekini kaldır`}
                  onClick={() => onRemove(item.key)}
                  className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-harbor-800 text-ink-200 opacity-0 shadow ring-1 ring-white/15 transition-opacity group-hover:opacity-100 hover:text-ink-50 focus-visible:opacity-100"
                >
                  <X className="size-3" />
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </motion.ul>
      )}
    </AnimatePresence>
    </>
  );
}
