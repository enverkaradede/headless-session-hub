/** Left panel: brand, new-session button, environment tabs, filters and the chat-style session list across devices. */
import type { SessionSummary } from "@hub/protocol";
import { Archive, ArrowLeft, Check, ChevronRight, History, Laptop, MessageSquareDashed, Plus, Search, Server, Settings2, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { ALL_ENVIRONMENTS, ENVIRONMENT_TONE_CLASS, NO_ENVIRONMENT, environmentTabs, environmentTone, matchesEnvironment, type EnvironmentFilter } from "../lib/environments";
import { ATTENTION, baseName, timeAgo } from "../lib/format";
import { awaitsReview, canMarkDone, runResult, sessionLabel, sessionTone, waitsForOwner } from "../lib/review";
import { RunResultBadge } from "../ui/RunResultBadge";
import { isArchived } from "../lib/archive";
import { LOCAL, rpc } from "../lib/ipc";
import { hub, useHub, type DeviceState } from "../lib/store";
import { EnvironmentChip, EnvironmentDot } from "../ui/EnvironmentChip";
import { Button, Segmented, StatusDot, type Tone } from "../ui/kit";
import { useToasts } from "../ui/toasts";
import { Brand } from "./Brand";
import { useCanOperate } from "./SessionView";
import { UpdatePill } from "./UpdateDialog";
import { useUpdater } from "../lib/updater";
import { SIDEBAR_WIDTH } from "../lib/layout";

type Filter = "all" | "waiting" | "review" | "active" | "finished";

/** "İncele" carries how many turns wait to be looked at, so the owner can empty it like an inbox. */
function filterOptions(toReview: number): ReadonlyArray<{ value: Filter; label: string }> {
  return [
    { value: "all", label: "Hepsi" },
    { value: "waiting", label: "Bekleyen" },
    { value: "review", label: toReview > 0 ? `İncele ${toReview}` : "İncele" },
    { value: "active", label: "Aktif" },
    { value: "finished", label: "Biten" },
  ];
}

const ACTIVE = new Set(["starting", "running", "waiting_input", "waiting_permission", "idle"]);

function matchesFilter(session: SessionSummary, filter: Filter): boolean {
  if (filter === "waiting") return waitsForOwner(session);
  if (filter === "review") return awaitsReview(session);
  if (filter === "active") return ACTIVE.has(session.status);
  if (filter === "finished") return !ACTIVE.has(session.status) && !ATTENTION.has(session.status);
  return true;
}

function matchesQuery(session: SessionSummary, query: string): boolean {
  if (!query) return true;
  const needle = query.toLocaleLowerCase("tr");
  return [session.name, session.cwd, session.environment ?? "", ...session.labels].some((value) => value.toLocaleLowerCase("tr").includes(needle));
}

/** The chosen tab survives a restart: a QA run usually stays in one environment for a while. */
const ENVIRONMENT_FILTER_KEY = "sessionHub.environmentFilter";

function useEnvironmentFilter(): [EnvironmentFilter, (next: EnvironmentFilter) => void] {
  const [filter, setFilter] = useState<EnvironmentFilter>(() => localStorage.getItem(ENVIRONMENT_FILTER_KEY) ?? ALL_ENVIRONMENTS);
  useEffect(() => localStorage.setItem(ENVIRONMENT_FILTER_KEY, filter), [filter]);
  return [filter, setFilter];
}

/** How often the list re-checks which sessions have aged into the archive. */
const ARCHIVE_TICK_MS = 60_000;

/** The current time, refreshed every `intervalMs`: enough for day-scale decisions without re-rendering per second. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

const scopedKey = (device: string, sessionId: string) => `${device}::${sessionId}`;

/** How much a session asks of the owner: a waiting question, then a turn to look at, then nothing. */
const urgency = (session: SessionSummary) => (waitsForOwner(session) ? 2 : awaitsReview(session) ? 1 : 0);

/** What needs the owner first, then most recent activity. */
function sortSessions(a: SessionSummary, b: SessionSummary): number {
  const pinned = urgency(b) - urgency(a);
  return pinned !== 0 ? pinned : b.lastActivityAt - a.lastActivityAt;
}

export function Sidebar() {
  const devices = useHub((state) => state.devices);
  const view = useHub((state) => state.view);
  const engine = useHub((state) => state.engine);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [storedEnvironment, setEnvironment] = useEnvironmentFilter();
  const [showArchive, setShowArchive] = useState(false);
  const now = useNow(ARCHIVE_TICK_MS);

  // Each device files its sessions by its own engine's "Arşive taşı" setting.
  const archived = useMemo(() => {
    const keys = new Set<string>();
    for (const device of Object.values(devices)) {
      for (const session of Object.values(device.sessions)) if (isArchived(session, now, device.archiveAfterDays)) keys.add(scopedKey(device.key, session.id));
    }
    return keys;
  }, [devices, now]);
  const olderAvailable = Object.values(devices).some((device) => device.sessionsCursor !== null);
  const inView = (device: string, session: SessionSummary) => archived.has(scopedKey(device, session.id)) === showArchive;

  // Tabs count what the current list (main or archive) holds.
  const scopeSessions = useMemo(
    () => Object.values(devices).flatMap((device) => Object.values(device.sessions).filter((session) => archived.has(scopedKey(device.key, session.id)) === showArchive)),
    [devices, archived, showArchive],
  );
  const environments = useMemo(() => environmentTabs(scopeSessions), [scopeSessions]);
  // A tab whose last session is gone falls back to "all" instead of showing an empty list with no tab lit.
  const environment =
    storedEnvironment === ALL_ENVIRONMENTS ||
    (storedEnvironment === NO_ENVIRONMENT && environments.unassigned > 0 && environments.tabs.length > 0) ||
    environments.tabs.some((tab) => tab.key === storedEnvironment)
      ? storedEnvironment
      : ALL_ENVIRONMENTS;

  const groups = useMemo(() => {
    return Object.values(devices)
      .map((device) => ({
        device,
        sessions: Object.values(device.sessions)
          // A search in the main list reaches into the archive too: an old run is found by name without hunting for it.
          .filter((session) => (query !== "" && !showArchive) || archived.has(scopedKey(device.key, session.id)) === showArchive)
          .filter((session) => matchesEnvironment(session, environment) && (showArchive || matchesFilter(session, filter)) && matchesQuery(session, query))
          .sort(sortSessions),
      }))
      .sort((a, b) => (a.device.key === LOCAL ? -1 : b.device.key === LOCAL ? 1 : a.device.name.localeCompare(b.device.name, "tr")));
  }, [devices, environment, filter, query, archived, showArchive]);

  // The brand's badge counts everything that needs the owner: questions and turns to look at.
  const waitingCount = useMemo(
    () => Object.values(devices).reduce((total, device) => total + Object.values(device.sessions).filter((session) => urgency(session) > 0).length, 0),
    [devices],
  );
  const reviewCount = useMemo(
    () => scopeSessions.filter((session) => awaitsReview(session) && matchesEnvironment(session, environment)).length,
    [scopeSessions, environment],
  );
  const multiDevice = groups.length > 1;
  const total = groups.reduce((sum, group) => sum + group.sessions.length, 0);

  return (
    <aside style={{ width: SIDEBAR_WIDTH }} className="relative z-10 flex shrink-0 flex-col border-r border-white/[0.06] bg-harbor-900/60 backdrop-blur-2xl">
      <div data-tauri-drag-region className="h-[54px] shrink-0" />
      <Brand waiting={waitingCount} />
      <div className="mt-5 px-4">
        <Button variant="primary" size="lg" icon={Plus} className="w-full" onClick={() => hub.setView({ kind: "new" })}>
          Yeni oturum
        </Button>
      </div>
      <div className="mt-4 space-y-2.5 px-4">
        <label className="flex h-8 items-center gap-2 rounded-lg border border-white/[0.07] bg-harbor-950/50 px-2.5 focus-within:border-beacon-400/50">
          <Search className="size-3.5 text-ink-500" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Ara: ad, proje, etiket"
            spellCheck={false}
            className="h-full flex-1 bg-transparent text-[12.5px] text-ink-50 outline-none placeholder:text-ink-500"
          />
        </label>
        {environments.tabs.length > 0 && <EnvironmentTabs tabs={environments.tabs} unassigned={environments.unassigned} sessions={scopeSessions} value={environment} onChange={setEnvironment} />}
        {!showArchive && <Segmented value={filter} options={filterOptions(reviewCount)} onChange={setFilter} size="sm" />}
      </div>

      <motion.div
        key={showArchive ? "archive" : "main"}
        initial={{ opacity: 0, x: showArchive ? 14 : -14 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ type: "spring", stiffness: 500, damping: 40 }}
        className="scroll-quiet mt-3 flex-1 overflow-y-auto px-2 pb-3"
      >
        {showArchive && <ArchiveHeader count={archived.size} onBack={() => setShowArchive(false)} />}
        {total === 0 ? (
          <EmptyList filter={filter} hasQuery={query.length > 0} inEnvironment={environment !== ALL_ENVIRONMENTS} engineReady={engine.state === "ready"} archive={showArchive} archivedElsewhere={!showArchive && archived.size > 0} />
        ) : (
          groups.map(({ device, sessions }) =>
            sessions.length === 0 && !multiDevice ? null : (
              <div key={device.key} className="mb-2">
                {multiDevice && <DeviceHeader device={device} count={sessions.length} />}
                <AnimatePresence initial={false}>
                  {sessions.map((session) => (
                    <SessionItem
                      key={session.id}
                      session={session}
                      device={device.key}
                      active={view.kind === "session" && view.device === device.key && view.sessionId === session.id}
                      archived={!showArchive && !inView(device.key, session)}
                    />
                  ))}
                </AnimatePresence>
              </div>
            ),
          )
        )}
        {!showArchive && (archived.size > 0 || olderAvailable) && <ArchiveEntry count={archived.size} more={olderAvailable} onOpen={() => setShowArchive(true)} />}
        {showArchive && olderAvailable && <LoadOlderSessions devices={Object.values(devices).filter((device) => device.sessionsCursor !== null)} />}
      </motion.div>

      <div className="border-t border-white/[0.05] p-3">
        <UpdatePill />
        <button
          type="button"
          onClick={() => hub.setView({ kind: "settings" })}
          className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-[13px] transition-colors ${
            view.kind === "settings" ? "bg-beacon-400/10 text-ink-50 ring-1 ring-beacon-400/25" : "text-ink-400 hover:bg-white/[0.04] hover:text-ink-50"
          }`}
        >
          <Settings2 className={`size-4 ${view.kind === "settings" ? "text-beacon-300" : ""}`} />
          Ayarlar
          <EngineIndicator />
        </button>
        <VersionSignature />
      </div>
    </aside>
  );
}

/** Bottom-left footer: app version with the author's signature under it. */
function VersionSignature() {
  const { currentVersion } = useUpdater();
  return (
    <div className="mt-2 px-3 text-right leading-tight">
      <div className="font-mono text-[10.5px] text-ink-500 tabular-nums">Session Hub {currentVersion ? `v${currentVersion}` : ""}</div>
      <div className="mt-0.5 font-display text-[10.5px] tracking-wide text-ink-500/70">Enver Karadede</div>
    </div>
  );
}

function EngineIndicator() {
  const engine = useHub((state) => state.engine);
  const tone: Tone = engine.state === "ready" ? "ok" : engine.state === "starting" ? "busy" : "error";
  const label = engine.state === "ready" ? "Motor hazır" : engine.state === "starting" ? "Motor başlıyor" : "Motor yeniden başlıyor";
  return (
    <span className="ml-auto flex items-center gap-1.5 text-[11px] text-ink-500" title={label}>
      <StatusDot tone={tone} size="sm" />
    </span>
  );
}

function DeviceHeader({ device, count }: { device: DeviceState; count: number }) {
  const Icon = device.key === LOCAL ? Laptop : Server;
  return (
    <div className="flex items-center gap-2 px-3 pt-3 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
      <Icon className="size-3.5" />
      <span className="truncate">{device.key === LOCAL ? (device.info?.hostname ?? "Bu cihaz") : device.name}</span>
      {device.key !== LOCAL && <StatusDot tone={device.online ? "ok" : "idle"} size="sm" />}
      <span className="ml-auto font-mono tabular-nums">{count}</span>
    </div>
  );
}

function SessionItem({ session, device, active, archived }: { session: SessionSummary; device: string; active: boolean; archived: boolean }) {
  const waiting = waitsForOwner(session);
  const toReview = awaitsReview(session);
  const canOperate = useCanOperate(device);
  // A process the hub runs must be stopped first; the engine refuses otherwise, so the button is not offered.
  const deletable = canOperate && !session.live;
  const markable = canOperate && canMarkDone(session);
  const result = runResult(session.lastMessagePreview);
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -16, transition: { duration: 0.18 } }}
      transition={{ type: "spring", stiffness: 500, damping: 38 }}
      className="group relative mb-0.5"
    >
      <button
        type="button"
        onClick={() => hub.setView({ kind: "session", device, sessionId: session.id })}
        className={`relative flex w-full flex-col gap-1 rounded-xl px-3 py-2.5 text-left transition-colors ${active ? "" : "hover:bg-white/[0.035]"}`}
      >
        {active && (
          <motion.span
            layoutId="session-active"
            className="absolute inset-0 rounded-xl bg-gradient-to-r from-beacon-400/[0.14] to-beacon-400/[0.03] ring-1 ring-beacon-400/25"
            transition={{ type: "spring", stiffness: 500, damping: 38 }}
          />
        )}
        <div className="relative flex items-center gap-2">
          <StatusDot tone={sessionTone(session)} />
          <span className={`min-w-0 flex-1 truncate text-[13.5px] ${waiting || toReview ? "font-semibold text-ink-50" : "font-medium text-ink-200"}`}>{session.name}</span>
          {/* The hover buttons take the time's place; it keeps at least their width so they never cover the name. */}
          <span
            className={`shrink-0 text-right text-[11px] text-ink-500 tabular-nums transition-opacity ${deletable || markable ? "group-hover:opacity-0 group-has-[[data-armed]]:opacity-0" : ""} ${markable && deletable ? "min-w-[54px]" : markable || deletable ? "min-w-[26px]" : ""}`}
          >
            {timeAgo(session.lastActivityAt)}
          </span>
        </div>
        <div className="relative flex items-center gap-1.5 pl-4 text-[11.5px] text-ink-500">
          <span className={`shrink-0 ${waiting ? "text-beacon-300" : toReview ? "text-jade" : ""}`}>{sessionLabel(session)}</span>
          {result && <RunResultBadge result={result} size="sm" />}
          <span>·</span>
          <span className="truncate font-mono text-[11px]">{baseName(session.cwd)}</span>
          {session.environment && <EnvironmentChip name={session.environment} size="sm" inferred={session.environmentSource === "inferred"} />}
          {session.origin === "hook" && <span className="shrink-0 rounded bg-white/[0.06] px-1 text-[10px] text-ink-400">-p</span>}
          {archived && <Archive className="size-3 shrink-0 text-ink-500" aria-label="Arşivde" />}
        </div>
        {session.lastMessagePreview && <p className="relative line-clamp-1 pl-4 text-[12px] text-ink-400">{session.lastMessagePreview}</p>}
      </button>
      <div className="absolute top-2 right-2 flex items-center gap-0.5">
        {markable && <MarkDoneButton session={session} device={device} />}
        {deletable && <DeleteSessionButton session={session} device={device} />}
      </div>
    </motion.div>
  );
}

/** Marks the session done from the list, without opening it; shown on hover where the time was. */
function MarkDoneButton({ session, device }: { session: SessionSummary; device: string }) {
  const { push } = useToasts();
  const [busy, setBusy] = useState(false);
  const markDone = async () => {
    setBusy(true);
    try {
      await rpc(device, "sessions.acknowledge", { sessionId: session.id });
    } catch (err) {
      push("error", err instanceof Error ? err.message : "İşaretlenemedi");
    } finally {
      setBusy(false);
    }
  };
  return (
    <motion.button
      type="button"
      aria-label={`${session.name} oturumunu tamamlandı olarak işaretle`}
      title="Tamamlandı: baktım, işim bitti"
      disabled={busy}
      whileTap={{ scale: 0.9 }}
      transition={{ type: "spring", stiffness: 600, damping: 34 }}
      onClick={() => void markDone()}
      className="grid size-6 place-items-center rounded-md text-ink-500 opacity-0 transition-[opacity,colors] group-hover:opacity-100 group-has-[[data-armed]]:opacity-0 hover:bg-jade/15 hover:text-jade focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
    >
      <Check className="size-3.5" strokeWidth={2.6} />
    </motion.button>
  );
}

/** How long the armed "Sil" waits for its confirming click. */
const DELETE_CONFIRM_MS = 3000;

/**
 * Appears on hover where the time was. The first click arms it ("Sil"), the second within a few seconds deletes
 * the session and its history; leaving it alone disarms it.
 */
function DeleteSessionButton({ session, device }: { session: SessionSummary; device: string }) {
  const { push } = useToasts();
  const [armed, setArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), DELETE_CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);

  const remove = async () => {
    setDeleting(true);
    try {
      await rpc(device, "sessions.delete", { sessionId: session.id });
      push("success", `"${session.name}" silindi`);
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Silinemedi");
      setDeleting(false);
      setArmed(false);
    }
  };

  return (
    <motion.button
      type="button"
      aria-label={armed ? `${session.name} oturumunu silmeyi onayla` : `${session.name} oturumunu sil`}
      title={armed ? "Geçmişiyle birlikte silinir; geri alınamaz" : "Oturumu sil"}
      disabled={deleting}
      // The time sits in the same spot; it stays hidden while "Sil" waits, not only while hovered.
      data-armed={armed || undefined}
      whileTap={{ scale: 0.92 }}
      transition={{ type: "spring", stiffness: 600, damping: 34 }}
      onClick={() => {
        if (!armed) setArmed(true);
        else void remove();
      }}
      className={`flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-[opacity,colors] focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none ${
        armed ? "bg-rose-glow/15 text-rose-glow opacity-100 ring-1 ring-rose-glow/35" : "text-ink-500 opacity-0 group-hover:opacity-100 hover:bg-white/[0.06] hover:text-ink-50"
      }`}
    >
      <Trash2 className="size-3.5" strokeWidth={2.3} />
      {armed && <span>{deleting ? "Siliniyor" : "Sil"}</span>}
    </motion.button>
  );
}

/** The way into the archive, after the last session of the main list. */
function ArchiveEntry({ count, more, onOpen }: { count: number; more: boolean; onOpen: () => void }) {
  return (
    <motion.button
      type="button"
      layout
      onClick={onOpen}
      whileTap={{ scale: 0.98 }}
      transition={{ type: "spring", stiffness: 500, damping: 38 }}
      className="mt-2 flex h-9 w-full items-center gap-2.5 rounded-xl border border-white/[0.05] px-3 text-[12.5px] text-ink-400 transition-colors hover:bg-white/[0.035] hover:text-ink-50 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
    >
      <Archive className="size-3.5" />
      <span className="flex-1 text-left">Arşiv</span>
      <span className="font-mono text-[11px] text-ink-500 tabular-nums">
        {count}
        {more ? "+" : ""}
      </span>
      <ChevronRight className="size-3.5 text-ink-500" />
    </motion.button>
  );
}

function ArchiveHeader({ count, onBack }: { count: number; onBack: () => void }) {
  return (
    <div className="mb-1.5 flex items-center gap-2 px-1">
      <motion.button
        type="button"
        onClick={onBack}
        whileTap={{ scale: 0.95 }}
        aria-label="Oturumlara dön"
        className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-ink-200 transition-colors hover:bg-white/[0.05] hover:text-ink-50 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
      >
        <ArrowLeft className="size-3.5" />
        Arşiv
      </motion.button>
      <span className="ml-auto pr-2 font-mono text-[11px] text-ink-500 tabular-nums">{count}</span>
    </div>
  );
}

/** Pages further back in history on every device that has more. */
function LoadOlderSessions({ devices }: { devices: readonly DeviceState[] }) {
  const { push } = useToasts();
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true);
    try {
      await Promise.all(devices.map((device) => hub.loadOlderSessions(device.key)));
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Eski oturumlar yüklenemedi");
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="mt-2 flex justify-center">
      <Button size="sm" variant="ghost" icon={History} loading={loading} onClick={() => void load()}>
        Daha eski oturumları yükle
      </Button>
    </div>
  );
}

function EmptyList({ filter, hasQuery, inEnvironment, engineReady, archive, archivedElsewhere }: {
  filter: Filter;
  hasQuery: boolean;
  inEnvironment: boolean;
  engineReady: boolean;
  archive: boolean;
  archivedElsewhere: boolean;
}) {
  const text = hasQuery
    ? "Aramayla eşleşen oturum yok."
    : archive
      ? "Arşivde oturum yok."
    : inEnvironment
      ? "Bu ortamda bu filtreye uyan oturum yok."
    : filter === "waiting"
      ? "Şu an seni bekleyen bir oturum yok."
      : !engineReady
        ? "Motor hazırlanıyor…"
        : archivedElsewhere
          ? "Yakın zamanda oturum yok; eskiler aşağıda, Arşiv'de."
          : "Henüz oturum yok. Yeni bir tane başlat ya da bir claude -p script'ini bağla.";
  return (
    <div className="flex flex-col items-center px-6 pt-10 text-center">
      <MessageSquareDashed className="size-5 text-ink-500" />
      <p className="mt-2 text-[12.5px] leading-relaxed text-ink-500">{text}</p>
    </div>
  );
}

/**
 * One tab per environment the sessions use (dev, next…), plus "Ortamsız" when some have none.
 * A beacon dot marks a tab with a session waiting for the owner, so a question in another environment is not missed.
 */
function EnvironmentTabs({ tabs, unassigned, sessions, value, onChange }: {
  tabs: ReadonlyArray<{ key: string; name: string; count: number }>;
  unassigned: number;
  sessions: readonly SessionSummary[];
  value: EnvironmentFilter;
  onChange: (next: EnvironmentFilter) => void;
}) {
  const waiting = useMemo(() => {
    const keys = new Set<string>();
    for (const session of sessions) {
      if (urgency(session) > 0) keys.add(session.environment ? session.environment.toLowerCase() : NO_ENVIRONMENT);
    }
    return keys;
  }, [sessions]);
  const items = [
    { key: ALL_ENVIRONMENTS, name: "Tümü", count: sessions.length },
    ...tabs,
    ...(unassigned > 0 ? [{ key: NO_ENVIRONMENT, name: "Ortamsız", count: unassigned }] : []),
  ];
  return (
    <div role="tablist" aria-label="Ortamlar" className="flex flex-wrap gap-1">
      {items.map((item) => {
        const active = item.key === value;
        const named = item.key !== ALL_ENVIRONMENTS && item.key !== NO_ENVIRONMENT;
        const highlight = named ? ENVIRONMENT_TONE_CLASS[environmentTone(item.name)].tab : "from-beacon-400/[0.16] to-beacon-400/[0.04] ring-beacon-400/25";
        return (
          <motion.button
            key={item.key}
            role="tab"
            aria-selected={active}
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={() => onChange(item.key)}
            className={`relative flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none ${
              active ? "text-ink-50" : "text-ink-400 hover:bg-white/[0.04] hover:text-ink-50"
            }`}
          >
            {active && <motion.span layoutId="environment-tab" className={`absolute inset-0 rounded-lg bg-gradient-to-b ring-1 ${highlight}`} transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
            {named && <EnvironmentDot name={item.name} className="relative" />}
            <span className="relative max-w-[110px] truncate">{item.name}</span>
            <span className={`relative font-mono text-[10.5px] tabular-nums ${active ? "text-ink-200" : "text-ink-500"}`}>{item.count}</span>
            {waiting.has(item.key === ALL_ENVIRONMENTS ? "" : item.key) && !active && (
              <span className="absolute top-1 right-1 size-1.5 rounded-full bg-beacon-400 shadow-[0_0_6px_rgba(255,169,92,0.9)]" aria-label="Bekleyen oturum var" />
            )}
          </motion.button>
        );
      })}
    </div>
  );
}
