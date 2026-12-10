/** One session: header with status and stats, live timeline, pending request cards and the composer. */
import type { PendingRequest, RequestAnswer, SessionSummary } from "@hub/protocol";
import { ArrowUp, ChevronsUp, CircleAlert, Gauge, Hourglass, ListOrdered, ListPlus, LoaderCircle, MessageCircleQuestion, Play, Send, Tag, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { epochToMs, formatCost, formatDateTime, formatTokens, timeAgo } from "../lib/format";
import { sessionTone } from "../lib/review";
import { HubError, LOCAL, rpc } from "../lib/ipc";
import { hub, timelineKey, useHub } from "../lib/store";
import { Button, StatusDot, TextArea } from "../ui/kit";
import { useToasts } from "../ui/toasts";
import { CommandPalette, useCommandPalette } from "./CommandPalette";
import { EnvironmentPicker } from "./EnvironmentPicker";
import { PermissionCard, QuestionCard } from "./RequestCards";
import { SubagentDockSpacer, SubagentMorphEpoch, SubagentPane, subagentSlotOnScreen } from "./SubagentPane";
import { buildSubagentIndex } from "./subagents";
import { Timeline } from "./Timeline";
import { AttachButton, AttachmentTray, DropOverlay, useAttachmentDraft, useAttachmentsSupported, useFileDrop, usePasteAttachments, type AttachmentDraft } from "./AttachmentDraft";
import { AttachmentDevice } from "./MessageAttachments";
import { toInput } from "../lib/attachments";
import { headerReserve, infoPanelWidth, sessionGutter, subagentLayout } from "../lib/layout";
import { useElementWidth } from "../ui/useElementWidth";
import { useWindowWidth } from "../ui/useWindowWidth";
import { useAutoGrow } from "../ui/useAutoGrow";

/** The composer grows with the message up to about nine lines, then scrolls. */
const COMPOSER_MAX_HEIGHT = 220;
import { COST_HINT, MarkDoneButton, SessionControls, SessionInfoPanel, SessionResult, StatusChip, StopButton } from "./SessionInfoPanel";
import { quoteInto } from "../lib/selection";
import { SELECTION_SCOPE_ATTRIBUTE, SelectionMenu } from "./SelectionMenu";

/** Hands text picked in the conversation to the composer, which owns the message being written. */
type QuoteTarget = React.MutableRefObject<((text: string) => void) | null>;

const NEAR_BOTTOM_PX = 140;
const EMPTY_REQUESTS: PendingRequest[] = [];

/** Whether this device may answer or drive sessions on `device` (remote access is decided by the host). */
export function useCanOperate(device: string): boolean {
  const peers = useHub((state) => state.peers);
  if (device === LOCAL) return true;
  const access = peers?.hosts.find((host) => host.id === device)?.access;
  return access === "operator" || access === "full";
}

export function SessionView({ device, sessionId }: { device: string; sessionId: string }) {
  const session = useHub((state) => state.devices[device]?.sessions[sessionId]);
  const events = useHub((state) => state.timelines[timelineKey(device, sessionId)]);
  const hasOlder = useHub((state) => state.timelineHasOlder[timelineKey(device, sessionId)] ?? false);
  const allRequests = useHub((state) => state.devices[device]?.requests[sessionId] ?? EMPTY_REQUESTS);
  const deviceName = useHub((state) => (device === LOCAL ? null : (state.devices[device]?.name ?? null)));
  const canOperate = useCanOperate(device);
  // Files dropped anywhere on the conversation join the message being written below.
  const draft = useAttachmentDraft();
  const supported = useAttachmentsSupported(device);
  const attachable = canOperate && supported;
  const drop = useFileDrop((files) => void draft.add(files), attachable);
  const clearDraft = draft.clear;
  useEffect(() => clearDraft(), [device, sessionId, clearDraft]);
  const { push } = useToasts();
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const quoteTarget: QuoteTarget = useRef(null);

  const pending = useMemo(() => allRequests.filter((request) => request.state === "open" || request.state === "deferred"), [allRequests]);
  const subagents = useMemo(() => buildSubagentIndex(events ?? []), [events]);
  const [subagentStack, setSubagentStack] = useState<string[]>([]);
  const openIds = useMemo(() => new Set(subagentStack), [subagentStack]);
  // A pane closing to the main conversation whose card is scrolled out of view slides away instead of
  // morphing, and the card ↔ pane layoutIds move to a new generation so nothing flies back afterwards.
  const [detachedClose, setDetachedClose] = useState(false);
  const [morphEpoch, setMorphEpoch] = useState(0);
  useEffect(() => setSubagentStack([]), [sessionId]);
  const navigateSubagents = (next: string[]) => {
    const closing = subagentStack[subagentStack.length - 1];
    const backToMain = closing !== undefined && !next.includes(closing) && subagents.get(closing)?.parent === null;
    const detached = backToMain && !subagentSlotOnScreen(closing);
    setDetachedClose(detached);
    if (detached) setMorphEpoch((epoch) => epoch + 1);
    setSubagentStack(next);
  };
  const [area, areaWidth] = useElementWidth<HTMLDivElement>();
  // Wide windows move the session's details out of the header into a column of their own.
  const panelWidth = infoPanelWidth(useWindowWidth());
  const layout = subagentLayout(areaWidth);
  const [content, setContent] = useState<HTMLDivElement | null>(null);

  // Follow new output unless the owner scrolled up to read.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && stickToBottom.current) element.scrollTop = element.scrollHeight;
  }, [events?.length, pending.length]);

  useEffect(() => {
    stickToBottom.current = true;
  }, [sessionId]);

  // Reflow (a pane docking, the window resizing) changes the content height: stay pinned to the end.
  useEffect(() => {
    if (!content) return;
    const observer = new ResizeObserver(() => {
      const element = scroller.current;
      if (element && stickToBottom.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [content]);

  if (!session) {
    return (
      <div className="grid h-full place-items-center text-ink-400">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    );
  }

  const answer = async (request: PendingRequest, value: RequestAnswer) => {
    try {
      await rpc(device, "sessions.answer", { sessionId, requestId: request.id, answer: value });
      push("success", "Cevap iletildi");
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Cevap gönderilemedi");
      throw err;
    }
  };

  const dock = layout.mode === "dock" ? layout : null;
  const dockWidth = dock?.paneWidth ?? null;
  // Room the docked pane takes from the chat; the header gives up the same room so their edges stay aligned.
  const reserved = dock && subagentStack.length > 0 ? dock.reserved : 0;
  const pane = (
    <SubagentPane
      stack={subagentStack}
      index={subagents}
      events={events ?? []}
      onNavigate={navigateSubagents}
      dockWidth={dockWidth}
      detachedClose={detachedClose}
      onClosed={() => setDetachedClose(false)}
    />
  );

  const columnStyle = { "--session-gutter": `${sessionGutter(areaWidth)}px` } as CSSProperties;

  return (
    <SubagentMorphEpoch.Provider value={morphEpoch}>
      <AttachmentDevice.Provider value={device}>
      <div className="flex h-full" style={columnStyle}>
      <div className="flex min-w-0 flex-1 flex-col">
        <SessionHeader session={session} device={device} deviceName={deviceName} canOperate={canOperate} reserved={headerReserve(areaWidth, reserved)} compact={panelWidth > 0} />
        {/* Wide screens: an opened subagent docks on the right and the chat makes room; narrow ones overlay the timeline. */}
        <div ref={area} className="relative flex min-h-0 flex-1" {...{ [SELECTION_SCOPE_ATTRIBUTE]: "" }} {...drop.bind}>
          <SelectionMenu onQuote={canOperate ? (text) => quoteTarget.current?.(text) : null} />
          <DropOverlay visible={drop.dragging} />
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="relative min-h-0 flex-1">
              {dockWidth === null && pane}
              <div
                ref={scroller}
                onScroll={(event) => {
                  const element = event.currentTarget;
                  stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
                }}
                className="scroll-quiet h-full overflow-y-auto"
              >
                <div ref={setContent} className="session-column pt-4 pb-6">
                  {events === undefined ? (
                    <div className="grid h-40 place-items-center text-ink-400">
                      <LoaderCircle className="size-5 animate-spin" />
                    </div>
                  ) : (
                    <>
                      {hasOlder && <OlderEventsButton device={device} sessionId={sessionId} scroller={scroller} />}
                      <Timeline events={events} subagents={subagents} openIds={openIds} onOpenSubagent={(id) => navigateSubagents([id])} />
                    </>
                  )}
                  <SessionBanners session={session} device={device} canOperate={canOperate} />
                  <div className="mt-4 space-y-4">
                    <AnimatePresence initial={false}>
                      {pending.map((request) =>
                        request.kind === "question" ? (
                          <QuestionCard key={request.id} request={request} canAnswer={canOperate} onAnswer={(value) => answer(request, value)} />
                        ) : (
                          <PermissionCard key={request.id} request={request} canAnswer={canOperate} onAnswer={(value) => answer(request, value)} />
                        ),
                      )}
                    </AnimatePresence>
                  </div>
                  {session.status === "running" || session.status === "starting" ? <WorkingIndicator /> : null}
                </div>
              </div>
            </div>
            <Composer session={session} device={device} deviceName={deviceName} canOperate={canOperate} draft={draft} attachable={attachable} quoteTarget={quoteTarget} />
          </div>
          <SubagentDockSpacer width={reserved} />
          {dockWidth !== null && pane}
        </div>
      </div>
      <AnimatePresence initial={false}>
        {panelWidth > 0 && <SessionInfoPanel key="details" session={session} device={device} deviceName={deviceName} canOperate={canOperate} width={panelWidth} />}
      </AnimatePresence>
      </div>
      </AttachmentDevice.Provider>
    </SubagentMorphEpoch.Provider>
  );
}

/** Loads the page before the first shown event and keeps the reader's place while it is prepended. */
function OlderEventsButton({ device, sessionId, scroller }: { device: string; sessionId: string; scroller: React.RefObject<HTMLDivElement | null> }) {
  const { push } = useToasts();
  const [loading, setLoading] = useState(false);
  const load = async () => {
    const element = scroller.current;
    const fromBottom = element ? element.scrollHeight - element.scrollTop : 0;
    setLoading(true);
    try {
      await hub.loadOlderTimeline(device, sessionId);
      // Prepending grows the content above the reader; hold the same distance from the bottom.
      requestAnimationFrame(() => {
        if (element) element.scrollTop = element.scrollHeight - fromBottom;
      });
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Eski olaylar yüklenemedi");
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="mb-3 flex justify-center">
      <Button variant="subtle" size="sm" icon={ChevronsUp} loading={loading} onClick={() => void load()}>
        Daha eski olayları yükle
      </Button>
    </div>
  );
}

/**
 * Title of the session. Narrower windows also carry its details and controls here; from the details-column
 * breakpoint (`compact`) they live in SessionInfoPanel and the header keeps only the title.
 */
function SessionHeader({
  session,
  device,
  deviceName,
  canOperate,
  reserved,
  compact,
}: {
  session: SessionSummary;
  device: string;
  deviceName: string | null;
  canOperate: boolean;
  reserved: number;
  compact: boolean;
}) {
  return (
    <header className="relative z-20 border-b border-white/[0.05] bg-harbor-900/30 backdrop-blur-xl">
      <div data-tauri-drag-region className="h-[38px]" />
      <div className="flex">
        <div className="session-column flex min-w-0 items-start gap-4 pb-4">
          <div className="min-w-0 flex-1">
            <div className="flex min-h-8 items-center gap-2.5">
              <StatusDot tone={sessionTone(session)} />
              <h1 className="min-w-0 truncate font-display text-[20px] font-semibold tracking-tight" title={session.name}>
                {session.name}
              </h1>
              {!compact && <StatusChip session={session} />}
              {!compact && <SessionResult session={session} />}
              {!compact && <EnvironmentPicker session={session} device={device} canOperate={canOperate} />}
            </div>
            {!compact && (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-500">
                {deviceName && <span className="text-harbor-300">{deviceName}</span>}
                <span className="max-w-[420px] truncate font-mono text-[11.5px]" title={session.cwd}>
                  {session.cwd}
                </span>
                {session.model && <span>{session.model}</span>}
                <span title={formatDateTime(session.createdAt)}>başladı {timeAgo(session.createdAt)}</span>
                <span className="flex items-center gap-1 tabular-nums" title={COST_HINT}>
                  <Gauge className="size-3.5" />≈{formatCost(session.costUsd)} · {formatTokens(session.inputTokens)}↓ {formatTokens(session.outputTokens)}↑
                </span>
                {session.labels.map((label) => (
                  <span key={label} className="flex items-center gap-1 text-ink-400">
                    <Tag className="size-3" />
                    {label}
                  </span>
                ))}
              </div>
            )}
          </div>
          {canOperate && (
            <div className="flex shrink-0 flex-col items-end gap-2">
              <div className="flex items-center gap-2">
                <MarkDoneButton session={session} device={device} />
                {!compact && <StopButton session={session} device={device} />}
              </div>
              {!compact && <SessionControls session={session} device={device} />}
            </div>
          )}
        </div>
        <SubagentDockSpacer width={reserved} />
      </div>
    </header>
  );
}

function SessionBanners({ session, device, canOperate }: { session: SessionSummary; device: string; canOperate: boolean }) {
  const { push } = useToasts();
  const [busy, setBusy] = useState(false);
  const resume = async (text: string) => {
    setBusy(true);
    try {
      await rpc(device, "sessions.message", { sessionId: session.id, text });
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Devam ettirilemedi");
    } finally {
      setBusy(false);
    }
  };
  if (session.status === "usage_limit" && session.usageLimit) {
    const resets = session.usageLimit.resetsAt ? formatDateTime(epochToMs(session.usageLimit.resetsAt)) : null;
    const overage = session.usageLimit.kind === "overage";
    return (
      <Banner tone="rose" icon={<CircleAlert className="size-4" />}>
        <div className="flex-1">
          <div className="font-medium text-ink-50">{overage ? "Abonelik ücretli kullanım kredisine geçti; oturum duraklatıldı." : "Kullanım limiti doldu."}</div>
          <div className="mt-0.5 text-ink-400">
            {resets ? `Limit ${resets} civarında sıfırlanır. ` : ""}Session Hub hiçbir koşulda kendiliğinden API anahtarına geçmez; devam etmek senin kararın.
          </div>
        </div>
        {canOperate && (
          <Button variant="ghost" icon={Play} loading={busy} onClick={() => void resume("Continue where you left off.")}>
            Devam et
          </Button>
        )}
      </Banner>
    );
  }
  if (session.status === "error" && session.errorMessage) {
    return (
      <Banner tone="rose" icon={<CircleAlert className="size-4" />}>
        <div className="flex-1">
          <div className="font-medium text-ink-50">Oturum hatayla bitti</div>
          <div className="mt-0.5 font-mono text-[12px] whitespace-pre-wrap text-ink-400">{session.errorMessage}</div>
        </div>
      </Banner>
    );
  }
  if (session.awaitingReply) {
    return (
      <Banner tone="beacon" icon={<MessageCircleQuestion className="size-4" />}>
        <div className="flex-1">
          <div className="font-medium text-ink-50">Claude sana bir soru sordu</div>
          {session.lastMessagePreview && <div className="mt-0.5 text-ink-200">{session.lastMessagePreview}</div>}
          <div className="mt-1 text-[12px] text-ink-400">Cevabını aşağıya yaz; oturum geçmişiyle birlikte kaldığı yerden devam eder.</div>
        </div>
      </Banner>
    );
  }
  if (session.status === "deferred") {
    return (
      <Banner tone="violet" icon={<Hourglass className="size-4" />}>
        <div className="flex-1 text-ink-200">Bekleyen istek ertelendi ve süreç kapatıldı. Cevap verdiğinde oturum geçmişiyle birlikte kaldığı yerden devam eder.</div>
      </Banner>
    );
  }
  return null;
}

function Banner({ tone, icon, children }: { tone: "rose" | "violet" | "beacon"; icon: React.ReactNode; children: React.ReactNode }) {
  const tones = {
    rose: "border-rose-glow/30 bg-rose-glow/[0.07] text-rose-glow",
    violet: "border-violet-glow/30 bg-violet-glow/[0.07] text-violet-glow",
    beacon: "border-beacon-400/35 bg-beacon-400/[0.08] text-beacon-300 shadow-[0_0_40px_-20px_rgba(255,169,92,0.7)]",
  };
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={`mt-4 flex items-start gap-3 rounded-xl border p-4 text-[13px] ${tones[tone]}`}>
      <span className="mt-0.5">{icon}</span>
      {children}
    </motion.div>
  );
}

function WorkingIndicator() {
  return (
    <div className="mt-4 flex items-center gap-2 px-1 text-[12px] text-harbor-300">
      <span className="flex gap-1">
        {[0, 1, 2].map((index) => (
          <motion.span
            key={index}
            className="size-1.5 rounded-full bg-harbor-300"
            animate={{ opacity: [0.25, 1, 0.25] }}
            transition={{ duration: 1.2, repeat: Infinity, delay: index * 0.18 }}
          />
        ))}
      </span>
      Claude çalışıyor
    </div>
  );
}

/** What sending does right now; input is never locked, only the outcome changes (as in Claude Code). */
type SendMode = "answer_card" | "queue" | "live" | "resume";

/**
 * A claude -p process is mid-turn. Once its turn ended (idle, or a question at the end) it can take no more
 * input, so a message resumes the session; the engine holds it a few seconds only while the process exits.
 */
function externalTurnRunning(session: SessionSummary): boolean {
  if (session.origin !== "hook" || ["done", "error", "usage_limit"].includes(session.status)) return false;
  return !(session.status === "idle" || session.awaitingReply);
}

function sendMode(session: SessionSummary): SendMode {
  const externallyRunning = externalTurnRunning(session);
  const cardOpen = session.openRequests > 0 && (session.live || externallyRunning);
  if (cardOpen) return "answer_card";
  if (externallyRunning) return "queue";
  return session.live ? "live" : "resume";
}

const PLACEHOLDER: Record<SendMode, string> = {
  answer_card: "Kendi cevabını yaz; açık kart bu mesajla cevaplanır…",
  queue: "Mesajın sıraya alınır; claude -p süreci bitince oturum bu mesajla devam eder…",
  live: "Claude'a mesaj gönder…",
  resume: "Mesaj yaz; oturum geçmişiyle birlikte kaldığı yerden devam eder…",
};

function Composer({ session, device, deviceName, canOperate, draft, attachable, quoteTarget }: {
  session: SessionSummary;
  device: string;
  deviceName: string | null;
  canOperate: boolean;
  draft: AttachmentDraft;
  /** The device's engine keeps attachments and this device may write to the session. */
  attachable: boolean;
  quoteTarget: QuoteTarget;
}) {
  const { push } = useToasts();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  // The session already runs on one device and profile: only its commands and skills apply.
  const sources = useMemo(
    () => (canOperate ? [{ device, deviceLabel: deviceName ?? "Bu cihaz", profileId: session.profileId, profileLabel: session.profileId, cwd: session.cwd || null }] : []),
    [canOperate, device, deviceName, session.profileId, session.cwd],
  );
  const palette = useCommandPalette({ text, setText, field, sources });
  // A quote lands under the draft and the caret waits below it for the reply.
  useEffect(() => {
    quoteTarget.current = (picked) => {
      setText((draftText) => quoteInto(draftText, picked));
      requestAnimationFrame(() => {
        const element = field.current;
        if (!element) return;
        element.focus();
        element.setSelectionRange(element.value.length, element.value.length);
        element.scrollTop = element.scrollHeight;
      });
    };
    return () => {
      quoteTarget.current = null;
    };
  }, [quoteTarget]);
  const onPaste = usePasteAttachments(draft, attachable);
  const mode = sendMode(session);
  const placeholder = !canOperate ? "Bu cihazda salt okunur yetkin var." : session.awaitingReply && mode !== "queue" ? "Cevabını yaz…" : PLACEHOLDER[mode];
  useAutoGrow(field, text, placeholder, COMPOSER_MAX_HEIGHT);
  const button =
    mode === "queue"
      ? { label: "Sıraya al", icon: ListPlus }
      : mode === "resume" && !session.awaitingReply
        ? { label: "Devam ettir", icon: Play }
        : { label: "Gönder", icon: ArrowUp };

  const send = async () => {
    const trimmed = text.trim();
    const files = draft.items;
    if ((!trimmed && files.length === 0) || sending || !canOperate) return;
    setSending(true);
    try {
      const updated = await rpc(device, "sessions.message", { sessionId: session.id, text: trimmed, ...(files.length > 0 ? { attachments: files.map(toInput) } : {}) });
      setText("");
      draft.removeSent(files.map((file) => file.key));
      if (updated.queuedMessages.length > session.queuedMessages.length) push("info", "Mesaj sıraya alındı; oturum müsait olunca gönderilecek");
      void hub.loadSession(device, session.id);
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Gönderilemedi");
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (palette.handleKey(event)) return;
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <div className="border-t border-white/[0.05] bg-harbor-900/40 backdrop-blur-xl">
      <QueuedMessages session={session} device={device} canOperate={canOperate} />
      <div className="session-column flex items-end gap-3 py-4">
        {canOperate && (
          <AttachButton
            onFiles={(files) => void draft.add(files)}
            disabled={!attachable}
            title={attachable ? "Dosya ekle: ekran görüntüsü, PDF ya da metin. Yapıştırabilir ya da sürükleyip bırakabilirsin." : "Bu cihazdaki Session Hub ek desteklemiyor; güncellenmesi gerekiyor."}
          />
        )}
        <div className="relative flex-1">
          <AttachmentTray items={draft.items} onRemove={draft.remove} />
          <TextArea
            ref={field}
            onPaste={onPaste}
            rows={1}
            value={text}
            disabled={!canOperate}
            onChange={(event) => {
              setText(event.target.value);
              palette.trackCaret(event);
            }}
            onSelect={palette.trackCaret}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            // Block, so the field's bottom edge meets the send button's instead of sitting on a text baseline.
            className={`block min-h-[42px] disabled:opacity-50 ${session.awaitingReply || mode === "answer_card" ? "border-beacon-400/50 shadow-[0_0_0_3px_rgba(255,169,92,0.12)]" : ""}`}
          />
          <CommandPalette controller={palette} placement="above" showProfile={false} />
        </div>
        <Button variant="primary" size="lg" icon={button.icon} loading={sending} disabled={!canOperate || (!text.trim() && draft.items.length === 0)} onClick={() => void send()} className="h-[42px]">
          {button.label}
        </Button>
      </div>
    </div>
  );
}

/** Messages waiting for the session to become free; sent in order, can be dropped before that. */
function QueuedMessages({ session, device, canOperate }: { session: SessionSummary; device: string; canOperate: boolean }) {
  const { push } = useToasts();
  const [clearing, setClearing] = useState(false);
  const [sending, setSending] = useState(false);
  const sendNow = async () => {
    setSending(true);
    try {
      await rpc(device, "sessions.sendQueued", { sessionId: session.id });
    } catch (err) {
      const notAllowed = err instanceof HubError && err.code === "DIRECTORY_NOT_ALLOWED";
      push("error", notAllowed ? "Bu oturumun klasörü izin listesinde değil. Ayarlar → Genel'den ekle, sonra tekrar gönder." : err instanceof Error ? err.message : "Gönderilemedi");
    } finally {
      setSending(false);
    }
  };
  const waitingFor = externalTurnRunning(session)
    ? "claude -p turunu bitirince gönderilir"
    : session.origin === "hook" && !session.live
      ? "claude -p kapanıyor; birkaç saniye içinde gönderilir"
      : "oturum müsait olunca sırayla gönderilir";
  const clear = async () => {
    setClearing(true);
    try {
      await rpc(device, "sessions.clearQueue", { sessionId: session.id });
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Sıra temizlenemedi");
    } finally {
      setClearing(false);
    }
  };
  return (
    <AnimatePresence initial={false}>
      {session.queuedMessages.length > 0 && (
        <motion.div
          key="queue"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ type: "spring", stiffness: 500, damping: 38 }}
          className="overflow-hidden"
        >
          <div className="session-column pt-3">
            <div className="flex items-center gap-2 text-[11.5px] text-ink-400">
              <ListOrdered className="size-3.5 text-beacon-300" />
              <span>
                Sırada {session.queuedMessages.length} mesaj · {waitingFor}
              </span>
              {canOperate && (
                <div className="ml-auto flex items-center gap-1.5">
                  {!session.live && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={Send}
                      loading={sending}
                      onClick={() => void sendNow()}
                      title="Beklemeden gönder. claude -p süreci gerçekten hâlâ çalışıyorsa oturum burada ayrıca devam eder."
                    >
                      Şimdi gönder
                    </Button>
                  )}
                  <Button variant="subtle" size="sm" icon={Trash2} loading={clearing} onClick={() => void clear()}>
                    Sırayı temizle
                  </Button>
                </div>
              )}
            </div>
            <ul className="mt-2 space-y-1.5">
              {session.queuedMessages.map((message, index) => (
                <motion.li
                  key={`${index}-${message}`}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="truncate rounded-lg border border-dashed border-white/10 bg-harbor-950/50 px-3 py-1.5 text-[12.5px] text-ink-200"
                >
                  {message}
                </motion.li>
              ))}
            </ul>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
