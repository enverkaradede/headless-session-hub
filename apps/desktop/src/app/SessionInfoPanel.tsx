/**
 * A session's details and controls. Wide windows show them in a column on the right of the conversation
 * (SessionInfoPanel); narrower ones keep the same pieces in the session header.
 */
import type { PermissionMode, SessionSummary } from "@hub/protocol";
import { Copy, Check, CheckCheck, Gauge, LoaderCircle, Square, Tag } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { PERMISSION_MODES, formatCost, formatDateTime, formatTokens, timeAgo } from "../lib/format";
import { awaitsReview, canMarkDone, reviewPending, runResult, sessionLabel, waitsForOwner } from "../lib/review";
import { RunResultBadge } from "../ui/RunResultBadge";
import { rpc } from "../lib/ipc";
import { Button, Chip, Select } from "../ui/kit";
import { ModelPicker } from "../ui/ModelPicker";
import { useToasts } from "../ui/toasts";
import { EnvironmentPicker } from "./EnvironmentPicker";

export const COST_HINT = "İstemci tarafında hesaplanan tahmin; abonelikte fatura değildir";
const COPIED_FLASH_MS = 1400;
const PANEL_SPRING = { type: "spring", stiffness: 420, damping: 38 } as const;
const STOPPABLE_STATUSES = new Set<SessionSummary["status"]>(["starting", "running", "waiting_input", "waiting_permission", "deferred"]);

export function StatusChip({ session }: { session: SessionSummary }) {
  const tone = waitsForOwner(session) ? "beacon" : session.status === "error" && reviewPending(session) ? "rose" : session.status === "running" || awaitsReview(session) ? "jade" : "neutral";
  return <Chip tone={tone}>{sessionLabel(session)}</Chip>;
}

/** The QA result of the run's last message, when it reported one. */
export function SessionResult({ session }: { session: SessionSummary }) {
  const result = runResult(session.lastMessagePreview);
  return result ? <RunResultBadge result={result} /> : null;
}

/**
 * "Tamamlandı": the owner looked at what the session did. Shown while a finished turn, an open question or an
 * error waits to be looked at; the session goes grey until its next turn ends.
 */
export function MarkDoneButton({ session, device }: { session: SessionSummary; device: string }) {
  const { push } = useToasts();
  const [busy, setBusy] = useState(false);
  const markDone = async () => {
    setBusy(true);
    try {
      await rpc(device, "sessions.acknowledge", { sessionId: session.id });
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Tamamlandı olarak işaretlenemedi");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AnimatePresence initial={false}>
      {canMarkDone(session) && (
        <motion.button
          key="done"
          type="button"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          whileHover={{ y: -1 }}
          whileTap={{ scale: 0.95 }}
          transition={{ type: "spring", stiffness: 520, damping: 32 }}
          disabled={busy}
          onClick={() => void markDone()}
          title={waitsForOwner(session) ? "Soruyu açık bırakıp oturumu kapatır; yeni bir tur bitince yeniden görünür" : "Baktım, işim bitti; yeni bir tur bitince yeniden görünür"}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-jade/35 bg-jade/[0.12] px-3 text-[12.5px] font-medium whitespace-nowrap text-jade shadow-[0_0_18px_-8px_rgba(95,212,160,0.8)] transition-colors hover:bg-jade/[0.2] focus-visible:ring-2 focus-visible:ring-jade/60 focus-visible:outline-none disabled:opacity-60"
        >
          {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <CheckCheck className="size-3.5" strokeWidth={2.4} />}
          Tamamlandı
        </motion.button>
      )}
    </AnimatePresence>
  );
}

/** Stops the session's process; shown only while there is one to stop. */
export function StopButton({ session, device }: { session: SessionSummary; device: string }) {
  const { push } = useToasts();
  const [stopping, setStopping] = useState(false);
  if (!session.live && !STOPPABLE_STATUSES.has(session.status)) return null;
  const stop = async () => {
    setStopping(true);
    try {
      await rpc(device, "sessions.stop", { sessionId: session.id });
      push("info", "Oturum durduruldu");
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Durdurulamadı");
    } finally {
      setStopping(false);
    }
  };
  return (
    <Button variant="danger" icon={Square} loading={stopping} onClick={() => void stop()}>
      Durdur
    </Button>
  );
}

/** Model and working mode of this session: applied live to a running process, and kept for resumes. */
export function SessionControls({ session, device, stacked = false }: { session: SessionSummary; device: string; stacked?: boolean }) {
  const { push } = useToasts();
  const configure = async (change: { model?: string | null; permissionMode?: PermissionMode }, label: string) => {
    try {
      await rpc(device, "sessions.configure", { sessionId: session.id, ...change });
      push("success", session.live ? `${label} hemen uygulandı` : `${label} bir sonraki mesajda uygulanacak`);
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Değiştirilemedi");
    }
  };
  const mode = (PERMISSION_MODES.some((option) => option.value === session.permissionMode) ? session.permissionMode : "default") as PermissionMode;
  const model = <ModelPicker size="sm" fill={stacked} value={session.model ?? ""} onChange={(next) => void configure({ model: next || null }, "Model")} />;
  const modeSelect = (
    <Select
      label="Çalışma modu"
      value={mode}
      options={PERMISSION_MODES}
      onChange={(next) => void configure({ permissionMode: next }, "Çalışma modu")}
      className={stacked ? "h-8 w-full text-[12.5px]" : "h-7 text-[12px]"}
    />
  );
  if (!stacked) {
    return (
      <div className="flex items-center gap-2">
        {model}
        {modeSelect}
      </div>
    );
  }
  const modeHint = PERMISSION_MODES.find((option) => option.value === mode)?.hint;
  return (
    <>
      <Field label="Model" hint="Çalışan oturuma hemen, duran oturuma bir sonraki mesajda uygulanır.">
        {model}
      </Field>
      <Field label="Çalışma modu" hint={modeHint}>
        {modeSelect}
      </Field>
    </>
  );
}

/** The details column of a wide window: what the session is, where it runs, what it costs, how it works. */
export function SessionInfoPanel({ session, device, deviceName, canOperate, width }: { session: SessionSummary; device: string; deviceName: string | null; canOperate: boolean; width: number }) {
  return (
    <motion.aside
      aria-label="Oturum ayrıntıları"
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 24 }}
      transition={PANEL_SPRING}
      style={{ width }}
      className="relative z-20 flex shrink-0 flex-col border-l border-white/[0.06] bg-harbor-900/40 backdrop-blur-2xl"
    >
      <div data-tauri-drag-region className="h-[38px] shrink-0" />
      <div className="scroll-quiet min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-6">
        <Section title="Durum">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5">
              <StatusChip session={session} />
              <SessionResult session={session} />
            </span>
            {canOperate && <StopButton session={session} device={device} />}
          </div>
        </Section>
        <Section title="Ortam">
          <EnvironmentPicker session={session} device={device} canOperate={canOperate} />
        </Section>
        {canOperate && (
          <Section title="Çalışma">
            <SessionControls session={session} device={device} stacked />
          </Section>
        )}
        <Section title="Ayrıntılar">
          <dl className="space-y-2.5">
            {deviceName && <Detail label="Cihaz">{deviceName}</Detail>}
            <Detail label="Klasör">
              <span className="flex items-start gap-1.5">
                <span className="selectable min-w-0 font-mono text-[11.5px] break-all text-ink-200">{session.cwd || "—"}</span>
                {session.cwd && <CopyValue value={session.cwd} label="Klasör yolunu kopyala" />}
              </span>
            </Detail>
            <Detail label="Kaynak">{session.origin === "hook" ? "claude -p (dışarıda başlatıldı)" : "Session Hub"}</Detail>
            <Detail label="Başladı">
              <span title={formatDateTime(session.createdAt)}>{timeAgo(session.createdAt)}</span>
            </Detail>
            <Detail label="Son etkinlik">
              <span title={formatDateTime(session.lastActivityAt)}>{timeAgo(session.lastActivityAt)}</span>
            </Detail>
            <Detail label="Kullanım">
              <span className="flex items-center gap-1 tabular-nums" title={COST_HINT}>
                <Gauge className="size-3.5 text-ink-500" />≈{formatCost(session.costUsd)} · {formatTokens(session.inputTokens)}↓ {formatTokens(session.outputTokens)}↑
              </span>
            </Detail>
          </dl>
        </Section>
        {session.labels.length > 0 && (
          <Section title="Etiketler">
            <div className="flex flex-wrap gap-1.5">
              {session.labels.map((label) => (
                <span key={label} className="inline-flex h-6 items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 text-[11.5px] whitespace-nowrap text-ink-200">
                  <Tag className="size-3 text-ink-500" />
                  {label}
                </span>
              ))}
            </div>
          </Section>
        )}
      </div>
    </motion.aside>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-[10.5px] font-semibold tracking-wide text-ink-500 uppercase">{title}</h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string | undefined; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[12px] text-ink-200">{label}</div>
      {children}
      {hint && <p className="mt-1 text-[11.5px] leading-snug text-ink-500">{hint}</p>}
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_1fr] items-start gap-2 text-[12px]">
      <dt className="pt-px text-ink-500">{label}</dt>
      <dd className="min-w-0 text-ink-200">{children}</dd>
    </div>
  );
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}
      className="grid size-5 shrink-0 place-items-center rounded text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-50 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
    >
      {copied ? <Check className="size-3 text-jade" /> : <Copy className="size-3" />}
    </button>
  );
}
