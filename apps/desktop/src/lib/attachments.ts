/** Files picked, pasted or dropped onto a message: which ones a session can take, and in what form. */
import {
  IMAGE_MEDIA_TYPES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_TOTAL_BYTES,
  type AttachmentInput,
  type AttachmentMediaType,
} from "@hub/protocol";

/** Plain-text files by extension: logs, notes, data and source code (browsers often leave `type` empty). */
const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "log", "csv", "tsv", "json", "jsonl", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "env",
  "html", "htm", "css", "scss", "js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "rb", "go", "rs", "java", "kt", "kts", "swift",
  "c", "h", "cpp", "hpp", "cs", "php", "sh", "bash", "zsh", "ps1", "sql", "graphql", "proto", "gradle", "properties", "diff", "patch", "har",
]);
const TEXT_MIME_TYPES = new Set(["application/json", "application/xml", "application/x-yaml", "application/yaml", "application/javascript", "application/x-sh", "application/sql"]);
/** Accept list for the file picker. */
export const ATTACHMENT_ACCEPT = [...IMAGE_MEDIA_TYPES, "application/pdf", "text/*", ...[...TEXT_EXTENSIONS].map((extension) => `.${extension}`)].join(",");

/** A file ready to send, with what the tray shows. */
export interface PendingAttachment extends AttachmentInput {
  /** Local key for the tray; not sent. */
  key: string;
  size: number;
  /** data: URL of an image, for its thumbnail. */
  preview: string | null;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The type a session takes the file as, or null for a file it cannot read (Office documents, archives…). */
export function attachmentType(name: string, type: string): AttachmentMediaType | null {
  const normalized = type.toLowerCase();
  if ((IMAGE_MEDIA_TYPES as readonly string[]).includes(normalized)) return normalized as AttachmentMediaType;
  if (normalized === "application/pdf" || (normalized === "" && extensionOf(name) === "pdf")) return "application/pdf";
  if (normalized.startsWith("text/") || TEXT_MIME_TYPES.has(normalized) || TEXT_EXTENSIONS.has(extensionOf(name))) return "text/plain";
  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Why a file cannot join the message, in the owner's words, or null when it can. `current` is what the
 * message already carries.
 */
export function attachmentProblem(file: { name: string; size: number; mediaType: AttachmentMediaType | null }, current: ReadonlyArray<{ size: number }>): string | null {
  if (!file.mediaType) return `${file.name}: bu tür eklenemez (görsel, PDF ya da metin dosyası olmalı)`;
  if (file.size === 0) return `${file.name}: dosya boş`;
  if (file.size > MAX_ATTACHMENT_BYTES[file.mediaType]) return `${file.name}: en fazla ${formatBytes(MAX_ATTACHMENT_BYTES[file.mediaType])} olabilir`;
  if (current.length >= MAX_ATTACHMENTS_PER_MESSAGE) return `Bir mesaja en fazla ${MAX_ATTACHMENTS_PER_MESSAGE} dosya eklenebilir`;
  const total = current.reduce((sum, item) => sum + item.size, 0) + file.size;
  if (total > MAX_ATTACHMENT_TOTAL_BYTES) return `Bir mesajın ekleri toplam ${formatBytes(MAX_ATTACHMENT_TOTAL_BYTES)} olabilir`;
  return null;
}

const PASTED_PATH_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "pdf"]);
const ABSOLUTE_PATH = /^(?:\/|~\/|[A-Za-z]:[\\/]|file:\/\/)/;

/**
 * The files a pasted text points at, when that is all it is: one image or PDF path per line, as clipboard
 * managers (Raycast) and Finder copies paste them. Any other text is just text (null), so pasting a path to
 * a log or a sentence with a path in it never turns into an attachment.
 */
export function pastedPaths(text: string): string[] | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length === 0 || lines.length > MAX_ATTACHMENTS_PER_MESSAGE) return null;
  const pathLike = lines.every((line) => ABSOLUTE_PATH.test(line) && PASTED_PATH_EXTENSIONS.has(extensionOf(line.split(/[\\/]/).pop() ?? "")));
  return pathLike ? lines : null;
}

export function base64ToBytes(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** A file the app read for a pasted path, as the File a picker would have given. */
export function fileFromBase64(name: string, data: string): File {
  const bytes = base64ToBytes(data);
  const extension = extensionOf(name);
  const type = extension === "pdf" ? "application/pdf" : extension === "jpg" ? "image/jpeg" : `image/${extension}`;
  return new File([bytes], name, { type });
}

/** A pasted screenshot arrives as "image.png" or with no name; give it one that says when it was taken. */
export function pastedName(name: string, mediaType: AttachmentMediaType, now: Date): string {
  if (name && name !== "image.png") return name;
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}.${String(now.getMinutes()).padStart(2, "0")}.${String(now.getSeconds()).padStart(2, "0")}`;
  return `Ekran görüntüsü ${stamp}.${mediaType.split("/")[1] ?? "png"}`;
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

/** Reads a file into an attachment, or a problem to show. Text must be UTF-8, as the engine checks too. */
export async function readAttachment(file: File, current: ReadonlyArray<{ size: number }>): Promise<PendingAttachment | string> {
  const mediaType = attachmentType(file.name, file.type);
  const name = mediaType ? pastedName(file.name, mediaType, new Date()) : file.name;
  const problem = attachmentProblem({ name, size: file.size, mediaType }, current);
  if (problem || !mediaType) return problem ?? `${name}: eklenemedi`;
  if (mediaType === "text/plain") {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      return `${name}: metin dosyası UTF-8 değil`;
    }
  }
  const url = await readAsDataUrl(file);
  const data = url.slice(url.indexOf(",") + 1);
  const image = (IMAGE_MEDIA_TYPES as readonly string[]).includes(mediaType);
  return { key: crypto.randomUUID(), name, mediaType, data, size: file.size, preview: image ? `data:${mediaType};base64,${data}` : null };
}

/** The wire form: tray-only fields stay behind. */
export function toInput(attachment: PendingAttachment): AttachmentInput {
  return { name: attachment.name, mediaType: attachment.mediaType, data: attachment.data };
}
