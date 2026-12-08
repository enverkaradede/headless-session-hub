/**
 * Files sent with messages: checked, kept on disk next to the database (owner-only), shown in the timeline by
 * reference, and turned into the content blocks Claude reads (images, PDFs, text).
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_TOTAL_BYTES,
  type AttachmentInput,
  type AttachmentMediaType,
  type AttachmentRef,
} from "@hub/protocol";
import { EngineError } from "./errors.ts";

/** Directory under the engine's data directory. */
export const ATTACHMENTS_DIR = "attachments";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STRICT_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** A content block of a user message, as the Agent SDK passes it to the model. */
export type UserContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: Exclude<AttachmentMediaType, "application/pdf" | "text/plain">; data: string } }
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string }; title: string };

/** Whether the bytes are what the declared type says: the model rejects an image that is not one. */
function matchesType(bytes: Buffer, mediaType: AttachmentMediaType): boolean {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  switch (mediaType) {
    case "image/png":
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/jpeg":
      return starts(0xff, 0xd8, 0xff);
    case "image/gif":
      return starts(0x47, 0x49, 0x46, 0x38);
    case "image/webp":
      return starts(0x52, 0x49, 0x46, 0x46) && bytes.subarray(8, 12).toString("latin1") === "WEBP";
    case "application/pdf":
      return starts(0x25, 0x50, 0x44, 0x46);
    case "text/plain":
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return !bytes.includes(0);
      } catch {
        return false;
      }
  }
}

/** Decoded and checked files of one message, or a BAD_REQUEST naming the first problem. */
export function checkAttachments(inputs: readonly AttachmentInput[]): Array<{ input: AttachmentInput; bytes: Buffer }> {
  let total = 0;
  return inputs.map((input) => {
    if (!STRICT_BASE64.test(input.data) || input.data.length % 4 !== 0) throw new EngineError("BAD_REQUEST", `${input.name}: not valid base64`);
    const bytes = Buffer.from(input.data, "base64");
    if (bytes.length === 0) throw new EngineError("BAD_REQUEST", `${input.name}: the file is empty`);
    if (bytes.length > MAX_ATTACHMENT_BYTES[input.mediaType]) {
      throw new EngineError("BAD_REQUEST", `${input.name}: larger than ${Math.round(MAX_ATTACHMENT_BYTES[input.mediaType] / 1024 / 1024)} MB`);
    }
    total += bytes.length;
    if (total > MAX_ATTACHMENT_TOTAL_BYTES) throw new EngineError("BAD_REQUEST", `Attachments of one message are limited to ${MAX_ATTACHMENT_TOTAL_BYTES / 1024 / 1024} MB`);
    if (!matchesType(bytes, input.mediaType)) throw new EngineError("BAD_REQUEST", `${input.name}: the content is not ${input.mediaType}`);
    return { input, bytes };
  });
}

export class AttachmentStore {
  constructor(private readonly root: string) {}

  private sessionDir(sessionId: string): string {
    // Ids come from the engine or validated params; the check keeps a path out of anything else.
    if (!UUID.test(sessionId)) throw new EngineError("BAD_REQUEST", "Invalid session id");
    return path.join(this.root, sessionId);
  }

  private file(sessionId: string, attachmentId: string): string {
    if (!UUID.test(attachmentId)) throw new EngineError("BAD_REQUEST", "Invalid attachment id");
    return path.join(this.sessionDir(sessionId), attachmentId);
  }

  /** Checks and stores a message's files; nothing is written unless every file passes. */
  async save(sessionId: string, inputs: readonly AttachmentInput[]): Promise<AttachmentRef[]> {
    if (inputs.length === 0) return [];
    const checked = checkAttachments(inputs);
    await mkdir(this.sessionDir(sessionId), { recursive: true, mode: 0o700 });
    const refs: AttachmentRef[] = [];
    for (const { input, bytes } of checked) {
      const ref: AttachmentRef = { id: randomUUID(), name: input.name, mediaType: input.mediaType, size: bytes.length };
      await writeFile(this.file(sessionId, ref.id), bytes, { mode: 0o600 });
      refs.push(ref);
    }
    return refs;
  }

  async read(sessionId: string, ref: Pick<AttachmentRef, "id">): Promise<Buffer> {
    try {
      return await readFile(this.file(sessionId, ref.id));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new EngineError("NOT_FOUND", "Attachment not found");
      throw err;
    }
  }

  /** Removes every file of a session (it was deleted). A session without attachments has nothing to remove. */
  async removeSession(sessionId: string): Promise<void> {
    await rm(this.sessionDir(sessionId), { recursive: true, force: true });
  }

  /**
   * The content of a user message: its text, then each file the way the model reads it. Text files are
   * inlined with their name, since a document block of plain text is not something every CLI version takes.
   */
  async content(sessionId: string, text: string, refs: readonly AttachmentRef[]): Promise<UserContentBlock[]> {
    const blocks: UserContentBlock[] = text.trim() ? [{ type: "text", text }] : [];
    for (const ref of refs) {
      const bytes = await this.read(sessionId, ref);
      if (ref.mediaType === "text/plain") blocks.push({ type: "text", text: `Attached file ${ref.name}:\n\n${bytes.toString("utf8")}` });
      else if (ref.mediaType === "application/pdf") blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: bytes.toString("base64") }, title: ref.name });
      else blocks.push({ type: "image", source: { type: "base64", media_type: ref.mediaType, data: bytes.toString("base64") } });
    }
    return blocks;
  }
}
