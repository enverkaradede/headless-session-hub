/** The files a sent message carried, under it in the timeline: image thumbnails and file chips that open a preview. */
import type { AttachmentRef } from "@hub/protocol";
import { FileText, FileType2, ImageOff } from "lucide-react";
import { motion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { formatBytes } from "../lib/attachments";
import { rpc } from "../lib/ipc";
import { AttachmentPreview, type PreviewTarget } from "./AttachmentPreview";

/** The device whose timeline is shown, for fetching its files. */
export const AttachmentDevice = createContext<string | null>(null);

/** Images kept for scrolling back and forth (5 MB at most each); the oldest goes first past this many. */
const MAX_CACHED_IMAGES = 24;
const imageCache = new Map<string, Promise<string>>();

/** A file's bytes (base64). Images are cached for their thumbnails; PDFs and text are fetched when opened. */
function loadAttachment(device: string, sessionId: string, ref: AttachmentRef): Promise<string> {
  const fetchIt = () => rpc(device, "sessions.attachment", { sessionId, attachmentId: ref.id }).then((file) => file.data);
  if (!ref.mediaType.startsWith("image/")) return fetchIt();
  const key = `${device}::${sessionId}::${ref.id}`;
  const cached = imageCache.get(key);
  if (cached) return cached;
  const loading = fetchIt();
  imageCache.set(key, loading);
  loading.catch(() => imageCache.delete(key));
  if (imageCache.size > MAX_CACHED_IMAGES) {
    const oldest = imageCache.keys().next().value;
    if (oldest !== undefined) imageCache.delete(oldest);
  }
  return loading;
}

function useImage(device: string | null, sessionId: string, ref: AttachmentRef): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; failed: boolean }>({ url: null, failed: false });
  useEffect(() => {
    if (!device) return;
    let cancelled = false;
    loadAttachment(device, sessionId, ref)
      .then((data) => !cancelled && setState({ url: `data:${ref.mediaType};base64,${data}`, failed: false }))
      .catch(() => !cancelled && setState({ url: null, failed: true }));
    return () => {
      cancelled = true;
    };
  }, [device, sessionId, ref]);
  return state;
}

export function MessageAttachments({ sessionId, attachments }: { sessionId: string; attachments: readonly AttachmentRef[] }) {
  const device = useContext(AttachmentDevice);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const open = (ref: AttachmentRef) => {
    if (!device) return;
    setPreview({ name: ref.name, mediaType: ref.mediaType, size: ref.size, load: () => loadAttachment(device, sessionId, ref) });
  };
  const close = useCallback(() => setPreview(null), []);
  return (
    <>
      <div className="flex max-w-[78%] flex-wrap justify-end gap-2">
        {attachments.map((ref) =>
          ref.mediaType.startsWith("image/") ? (
            <Thumbnail key={ref.id} device={device} sessionId={sessionId} attachment={ref} onOpen={() => open(ref)} />
          ) : (
            <FileChip key={ref.id} attachment={ref} onOpen={() => open(ref)} />
          ),
        )}
      </div>
      <AttachmentPreview target={preview} onClose={close} />
    </>
  );
}

/** A PDF or text file: its name and size, opening the preview. */
export function FileChip({ attachment, onOpen }: { attachment: Pick<AttachmentRef, "name" | "mediaType" | "size">; onOpen: () => void }) {
  return (
    <motion.button
      type="button"
      onClick={onOpen}
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.98 }}
      transition={{ type: "spring", stiffness: 500, damping: 34 }}
      title={`${attachment.name} · önizle`}
      className="flex h-12 max-w-[240px] items-center gap-2.5 rounded-xl border border-beacon-400/20 bg-beacon-400/[0.06] px-3 text-left transition-colors hover:bg-beacon-400/[0.1] focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
    >
      {attachment.mediaType === "application/pdf" ? <FileType2 className="size-4.5 shrink-0 text-rose-glow/80" /> : <FileText className="size-4.5 shrink-0 text-harbor-300" />}
      <span className="min-w-0">
        <span className="block truncate text-[12px] text-ink-50">{attachment.name}</span>
        <span className="block text-[11px] text-ink-500">{formatBytes(attachment.size)}</span>
      </span>
    </motion.button>
  );
}

function Thumbnail({ device, sessionId, attachment, onOpen }: { device: string | null; sessionId: string; attachment: AttachmentRef; onOpen: () => void }) {
  const { url, failed } = useImage(device, sessionId, attachment);
  if (failed) {
    return (
      <div title={`${attachment.name} yüklenemedi`} className="grid size-28 place-items-center rounded-xl border border-white/[0.06] bg-harbor-950/60 text-ink-500">
        <ImageOff className="size-5" />
      </div>
    );
  }
  return (
    <motion.button
      type="button"
      onClick={onOpen}
      disabled={!url}
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.98 }}
      transition={{ type: "spring", stiffness: 500, damping: 34 }}
      title={`${attachment.name} · ${formatBytes(attachment.size)}`}
      className="overflow-hidden rounded-xl ring-1 ring-beacon-400/20 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
    >
      {url ? <img src={url} alt={attachment.name} className="max-h-40 max-w-[280px] object-cover" /> : <span className="block size-28 animate-pulse bg-harbor-850" />}
    </motion.button>
  );
}
