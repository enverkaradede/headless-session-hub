/** Client-side state for every device's sessions, fed by RPC snapshots and pushed engine events. */
import { useSyncExternalStore } from "react";
import { DEFAULT_ARCHIVE_AFTER_DAYS, TIMELINE_END, type EngineEvent, type EngineInfo, type PendingRequest, type SessionSummary, type TimelineEvent } from "@hub/protocol";
import { SESSION_PAGE, pageCursor, type SessionCursor } from "./sessionPages";
import { latestPage, prependOlder } from "./timeline";
import { LOCAL, onEngineEvent, onEngineStatus, onPeersChanged, rpc, shell, type DeviceEvent, type EngineStatus, type PeersState } from "./ipc";

const TIMELINE_PAGE = 2000;

export interface DeviceState {
  key: string;
  name: string;
  online: boolean;
  info: EngineInfo | null;
  sessions: Record<string, SessionSummary>;
  /** Open (and recently closed) requests per session. */
  requests: Record<string, PendingRequest[]>;
  loadError: string | null;
  /**
   * The last session of the last list page: the next page starts after it. Not the oldest loaded session,
   * which may be an old one an event pushed in (a renamed environment) far beyond the pages loaded so far.
   * null when the engine has nothing older.
   */
  sessionsCursor: SessionCursor | null;
  /** That engine's "Arşive taşı" setting, in days. */
  archiveAfterDays: number;
}

export type View = { kind: "session"; device: string; sessionId: string } | { kind: "new" } | { kind: "settings" } | { kind: "home" };

export interface HubState {
  engine: EngineStatus;
  peers: PeersState | null;
  devices: Record<string, DeviceState>;
  timelines: Record<string, TimelineEvent[]>;
  /** Timelines whose loaded window may not reach back to the session's first event. */
  timelineHasOlder: Record<string, boolean>;
  view: View;
  /** A navigation held back until the owner confirms discarding unsaved input. */
  pendingView: View | null;
}

export const timelineKey = (device: string, sessionId: string) => `${device}::${sessionId}`;

type Listener = () => void;

class HubStore {
  private state: HubState = {
    engine: { state: "starting" },
    peers: null,
    devices: { [LOCAL]: emptyDevice(LOCAL, "Bu cihaz", false) },
    timelines: {},
    timelineHasOlder: {},
    view: { kind: "home" },
    pendingView: null,
  };
  /** Returns true while the current screen holds input that leaving would discard. */
  private leaveGuard: (() => boolean) | null = null;
  private readonly listeners = new Set<Listener>();
  private started = false;

  getState = (): HubState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(next: Partial<HubState>): void {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }

  private patchDevice(key: string, change: (device: DeviceState) => DeviceState): void {
    const current = this.state.devices[key];
    if (!current) return;
    this.set({ devices: { ...this.state.devices, [key]: change(current) } });
  }

  /** Every navigation goes through here, so a dirty form is protected from Esc, the sidebar and settings alike. */
  setView(view: View, options: { force?: boolean } = {}): void {
    if (!options.force && this.leaveGuard?.()) {
      this.set({ pendingView: view });
      return;
    }
    this.set({ view, pendingView: null });
    if (view.kind === "session") void this.loadSession(view.device, view.sessionId);
  }

  /** Registers the current screen's guard; the returned function removes it (only if still current). */
  setLeaveGuard(guard: () => boolean): () => void {
    this.leaveGuard = guard;
    return () => {
      if (this.leaveGuard === guard) this.leaveGuard = null;
    };
  }

  /** Leaves without the guard, e.g. after the form was submitted successfully. */
  clearLeaveGuard(): void {
    this.leaveGuard = null;
  }

  confirmLeave(): void {
    const next = this.state.pendingView;
    this.leaveGuard = null;
    this.set({ pendingView: null });
    if (next) this.setView(next, { force: true });
  }

  cancelLeave(): void {
    this.set({ pendingView: null });
  }

  /** Wires shell events once and loads the initial snapshot. */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await Promise.all([
      onEngineEvent((payload) => this.onEvent(payload)),
      onEngineStatus((status) => this.onEngineStatus(status)),
      onPeersChanged((peers) => this.onPeers(peers)),
    ]);
    this.onEngineStatus(await shell.engineStatus());
    this.onPeers(await shell.peersState());
  }

  private onEngineStatus(engine: EngineStatus): void {
    this.set({ engine });
    const ready = engine.state === "ready";
    this.patchDevice(LOCAL, (device) => ({ ...device, online: ready, info: ready ? engine.info : device.info }));
    if (ready) void this.refreshDevice(LOCAL);
  }

  private onPeers(peers: PeersState): void {
    const devices: Record<string, DeviceState> = { [LOCAL]: this.state.devices[LOCAL] ?? emptyDevice(LOCAL, "Bu cihaz", false) };
    const becameOnline: string[] = [];
    for (const host of peers.hosts) {
      const previous = this.state.devices[host.id];
      const online = host.status === "online";
      devices[host.id] = { ...(previous ?? emptyDevice(host.id, host.name, online)), name: host.name, online };
      if (online && !previous?.online) becameOnline.push(host.id);
    }
    this.set({ peers, devices });
    for (const key of becameOnline) void this.refreshDevice(key);
  }

  /** Full refetch of a device's sessions and open requests (startup, reconnect, resync). */
  async refreshDevice(key: string): Promise<void> {
    try {
      const [sessions, info, settings] = await Promise.all([rpc(key, "sessions.list", { limit: SESSION_PAGE }), rpc(key, "engine.info", {}), rpc(key, "settings.get", {})]);
      const waiting = sessions.filter((session) => session.openRequests > 0);
      const requestLists = await Promise.all(waiting.map((session) => rpc(key, "sessions.requests", { sessionId: session.id })));
      const requests: Record<string, PendingRequest[]> = {};
      waiting.forEach((session, index) => (requests[session.id] = requestLists[index] ?? []));
      this.patchDevice(key, (device) => ({
        ...device,
        info,
        loadError: null,
        sessions: Object.fromEntries(sessions.map((session) => [session.id, normalizeSession(session)])),
        requests: { ...device.requests, ...requests },
        sessionsCursor: pageCursor(sessions),
        archiveAfterDays: settings.archiveAfterDays ?? DEFAULT_ARCHIVE_AFTER_DAYS,
      }));
    } catch (err) {
      this.patchDevice(key, (device) => ({ ...device, loadError: err instanceof Error ? err.message : "Yüklenemedi" }));
    }
  }

  /**
   * Appends the page of sessions last active before the oldest loaded one (the archive reaching further back).
   * An engine that ignores paging answers with sessions already loaded; that ends the paging.
   */
  async loadOlderSessions(key: string): Promise<void> {
    const cursor = this.state.devices[key]?.sessionsCursor;
    if (!cursor) return;
    const page = await rpc(key, "sessions.list", { limit: SESSION_PAGE, before: cursor });
    this.patchDevice(key, (device) => {
      const fresh = page.filter((session) => !(session.id in device.sessions));
      return {
        ...device,
        sessions: { ...device.sessions, ...Object.fromEntries(fresh.map((session) => [session.id, normalizeSession(session)])) },
        // An engine that ignores paging repeats its first page: nothing new means nothing more to ask for.
        sessionsCursor: fresh.length > 0 ? pageCursor(page) : null,
      };
    });
  }

  /** Keeps the list's archive threshold in step when the owner changes it in settings. */
  setArchiveAfterDays(key: string, days: number): void {
    this.patchDevice(key, (device) => ({ ...device, archiveAfterDays: days }));
  }

  /**
   * Loads the newest page of the opened session's timeline and its requests. Newest, not first: a long
   * session's first page ends days before the conversation the owner came to read.
   */
  async loadSession(device: string, sessionId: string): Promise<void> {
    const key = timelineKey(device, sessionId);
    const [events, requests] = await Promise.all([
      rpc(device, "sessions.timeline", { sessionId, beforeSeq: TIMELINE_END, limit: TIMELINE_PAGE }),
      rpc(device, "sessions.requests", { sessionId }),
    ]);
    const window = latestPage(events, TIMELINE_PAGE);
    this.set({ timelines: { ...this.state.timelines, [key]: window.events }, timelineHasOlder: { ...this.state.timelineHasOlder, [key]: window.hasOlder } });
    this.patchDevice(device, (state) => ({ ...state, requests: { ...state.requests, [sessionId]: requests } }));
  }

  /** Prepends the page of events before the first loaded one. */
  async loadOlderTimeline(device: string, sessionId: string): Promise<void> {
    const key = timelineKey(device, sessionId);
    const first = this.state.timelines[key]?.[0];
    if (!first) return;
    const older = await rpc(device, "sessions.timeline", { sessionId, beforeSeq: first.seq, limit: TIMELINE_PAGE });
    const current = this.state.timelines[key];
    if (!current) return; // closed or removed while loading
    const window = prependOlder(current, older, TIMELINE_PAGE);
    this.set({ timelines: { ...this.state.timelines, [key]: window.events }, timelineHasOlder: { ...this.state.timelineHasOlder, [key]: window.hasOlder } });
  }

  private onEvent({ device, event }: DeviceEvent): void {
    if (event.type === "resync") {
      void this.refreshDevice(device);
      return;
    }
    this.apply(device, event);
  }

  private apply(device: string, event: EngineEvent): void {
    switch (event.type) {
      case "session.upsert":
        this.patchDevice(device, (state) => ({ ...state, sessions: { ...state.sessions, [event.session.id]: normalizeSession(event.session) } }));
        return;
      case "session.removed": {
        this.patchDevice(device, (state) => {
          const { [event.sessionId]: _session, ...sessions } = state.sessions;
          const { [event.sessionId]: _requests, ...requests } = state.requests;
          return { ...state, sessions, requests };
        });
        const removedKey = timelineKey(device, event.sessionId);
        const { [removedKey]: _timeline, ...timelines } = this.state.timelines;
        const { [removedKey]: _hasOlder, ...timelineHasOlder } = this.state.timelineHasOlder;
        this.set({ timelines, timelineHasOlder });
        const view = this.state.view;
        // The open session vanished (deleted here or on another device): fall back to home, no guard to ask.
        if (view.kind === "session" && view.device === device && view.sessionId === event.sessionId) this.setView({ kind: "home" }, { force: true });
        return;
      }
      case "session.timeline": {
        const key = timelineKey(device, event.event.sessionId);
        const current = this.state.timelines[key];
        if (!current) return; // not opened yet; loaded on demand
        if (current.some((existing) => existing.seq === event.event.seq)) return;
        this.set({ timelines: { ...this.state.timelines, [key]: [...current, event.event] } });
        return;
      }
      case "request.upsert":
        this.patchDevice(device, (state) => {
          const list = state.requests[event.request.sessionId] ?? [];
          const next = list.some((request) => request.id === event.request.id)
            ? list.map((request) => (request.id === event.request.id ? event.request : request))
            : [...list, event.request];
          return { ...state, requests: { ...state.requests, [event.request.sessionId]: next } };
        });
        return;
      case "engine.status":
        this.patchDevice(device, (state) => ({ ...state, info: event.info }));
        return;
      case "notify":
        return; // native notifications are shown by the shell
    }
  }
}

/** Paired devices may run an older engine that does not send newer fields yet. */
function normalizeSession(session: SessionSummary): SessionSummary {
  return { ...session, queuedMessages: session.queuedMessages ?? [], environment: session.environment ?? null, environmentSource: session.environmentSource ?? null };
}

function emptyDevice(key: string, name: string, online: boolean): DeviceState {
  return { key, name, online, info: null, sessions: {}, requests: {}, loadError: null, sessionsCursor: null, archiveAfterDays: DEFAULT_ARCHIVE_AFTER_DAYS };
}

export const hub = new HubStore();

export function useHub<T>(selector: (state: HubState) => T): T {
  return useSyncExternalStore(hub.subscribe, () => selector(hub.getState()));
}
