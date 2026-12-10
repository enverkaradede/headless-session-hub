/** Session header control: shows the session's environment and lets an operator move it to another one. */
import { EnvironmentName, type SessionSummary } from "@hub/protocol";
import { Check, ChevronDown, Layers, Plus } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { environmentKey, projectForCwd, projectsOf } from "../lib/environments";
import { rpc } from "../lib/ipc";
import { useHub } from "../lib/store";
import { EnvironmentChip, EnvironmentDot, INFERRED_ENVIRONMENT_HINT } from "../ui/EnvironmentChip";
import { useToasts } from "../ui/toasts";

const POPOVER_SPRING = { type: "spring", stiffness: 520, damping: 36 } as const;

export function EnvironmentPicker({ session, device, canOperate }: { session: SessionSummary; device: string; canOperate: boolean }) {
  const [open, setOpen] = useState(false);
  if (!canOperate) return session.environment ? <EnvironmentChip name={session.environment} inferred={session.environmentSource === "inferred"} /> : null;
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        title="Ortamı değiştir"
        className="group flex items-center gap-1 rounded-md transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
      >
        {session.environment ? (
          <EnvironmentChip name={session.environment} inferred={session.environmentSource === "inferred"} />
        ) : (
          <span className="inline-flex h-5 items-center gap-1 rounded-md border border-dashed border-white/15 px-1.5 text-[11px] whitespace-nowrap text-ink-500 group-hover:text-ink-200">
            <Layers className="size-3" />
            Ortam yok
          </span>
        )}
        <ChevronDown className={`size-3 text-ink-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence>{open && <PickerMenu session={session} device={device} onClose={() => setOpen(false)} />}</AnimatePresence>
    </div>
  );
}

function PickerMenu({ session, device, onClose }: { session: SessionSummary; device: string; onClose: () => void }) {
  const { push } = useToasts();
  const sessions = useHub((state) => state.devices[device]?.sessions);
  const [defined, setDefined] = useState<string[] | null>(null);
  const [draft, setDraft] = useState("");
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    rpc(device, "settings.get", {})
      .then((settings) => {
        if (cancelled) return;
        const project = projectForCwd(projectsOf(settings), session.cwd);
        setDefined(project ? project.environments.map((environment) => environment.name) : []);
      })
      .catch(() => !cancelled && setDefined([]));
    return () => {
      cancelled = true;
    };
  }, [device, session.cwd]);

  // Esc and clicks outside close the menu; capture phase so Esc does not also close the session view.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    const onPointer = (event: PointerEvent) => {
      if (menu.current && event.target instanceof Node && !menu.current.contains(event.target)) onClose();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, [onClose]);

  // The project's own environments first, then any other name already used on this device.
  const options = useMemo(() => {
    const seen = new Map<string, string>();
    for (const name of defined ?? []) seen.set(environmentKey(name), name);
    for (const other of Object.values(sessions ?? {})) {
      if (other.environment && !seen.has(environmentKey(other.environment))) seen.set(environmentKey(other.environment), other.environment);
    }
    return [...seen.values()];
  }, [defined, sessions]);

  const choose = async (environment: string | null) => {
    onClose();
    if ((environment === null && session.environment === null) || (environment && session.environment && environmentKey(environment) === environmentKey(session.environment))) return;
    try {
      await rpc(device, "sessions.update", { sessionId: session.id, environment });
      push("success", environment ? `Oturum ${environment} ortamına taşındı` : "Oturum ortamdan çıkarıldı");
    } catch (err) {
      push("error", err instanceof Error ? err.message : "Ortam değiştirilemedi");
    }
  };

  const parsedDraft = EnvironmentName.safeParse(draft);
  const current = session.environment ? environmentKey(session.environment) : null;

  return (
    <motion.div
      ref={menu}
      role="listbox"
      initial={{ opacity: 0, y: -4, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4, scale: 0.97 }}
      transition={POPOVER_SPRING}
      style={{ transformOrigin: "top left" }}
      className="absolute top-7 left-0 z-40 w-[230px] rounded-xl border border-white/[0.08] bg-gradient-to-b from-harbor-850 to-harbor-900 p-1.5 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.9)]"
    >
      <div className="px-2 pt-1 pb-1.5 text-[10.5px] font-semibold tracking-wide text-ink-500 uppercase">Ortam</div>
      {session.environmentSource === "inferred" && <p className="px-2 pb-1.5 text-[11.5px] leading-snug text-ink-400">{INFERRED_ENVIRONMENT_HINT}. Seçtiğin kalıcı olur.</p>}
      {defined === null ? (
        <div className="px-2 py-2 text-[12px] text-ink-500">Yükleniyor…</div>
      ) : (
        options.map((name) => (
          <MenuItem key={name} selected={current === environmentKey(name)} onClick={() => void choose(name)}>
            <EnvironmentDot name={name} />
            <span className="truncate">{name}</span>
          </MenuItem>
        ))
      )}
      <MenuItem selected={current === null} onClick={() => void choose(null)}>
        <span className="size-1.5 shrink-0 rounded-full bg-ink-500" />
        <span className="text-ink-400">Ortamsız</span>
      </MenuItem>
      <form
        className="mt-1 flex items-center gap-1 border-t border-white/[0.06] px-1 pt-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (parsedDraft.success) void choose(parsedDraft.data);
        }}
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Yeni ortam adı"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          aria-label="Yeni ortam adı"
          className="h-7 min-w-0 flex-1 rounded-md border border-white/10 bg-harbor-950/70 px-2 font-mono text-[12px] text-ink-50 outline-none placeholder:font-sans placeholder:text-ink-500 focus:border-beacon-400/60"
        />
        <button
          type="submit"
          disabled={!parsedDraft.success}
          aria-label="Bu ada taşı"
          className="grid size-7 place-items-center rounded-md text-beacon-300 transition-colors hover:bg-beacon-400/10 disabled:text-ink-500 disabled:hover:bg-transparent"
        >
          <Plus className="size-3.5" />
        </button>
      </form>
    </motion.div>
  );
}

function MenuItem({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={`flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-colors ${selected ? "bg-white/[0.06] text-ink-50" : "text-ink-200 hover:bg-white/[0.04]"}`}
    >
      {children}
      {selected && <Check className="ml-auto size-3.5 text-beacon-300" />}
    </button>
  );
}
