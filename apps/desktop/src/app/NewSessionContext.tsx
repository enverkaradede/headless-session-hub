/**
 * Context beside the new-session form on wide windows: the project the directory belongs to, whether sessions
 * may start there, what the chosen environment hands the session, and what already ran in that folder.
 */
import type { Project, ProjectEnvironment, SessionSummary } from "@hub/protocol";
import { FolderGit2, FolderSearch, History, KeyRound, Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { recentSessionsIn, runCommand } from "../lib/environments";
import { STATUS_LABEL, STATUS_TONE, timeAgo } from "../lib/format";
import { hub, useHub } from "../lib/store";
import { EnvironmentChip } from "../ui/EnvironmentChip";
import { Button, StatusDot } from "../ui/kit";
import { ScriptLine } from "../ui/ScriptLine";
import { useHubctlPath } from "./useHubctlPath";

/** Enough history to recognise the folder without turning the panel into a second session list. */
const RECENT_SESSIONS = 5;
const MASKED_VALUE = "••••••••";
const EMPTY_SESSIONS: Record<string, SessionSummary> = {};

export function NewSessionContext({
  device,
  cwd,
  project,
  environment,
  allowed,
  onAllow,
}: {
  device: string;
  cwd: string;
  project: Project | null;
  environment: ProjectEnvironment | null;
  allowed: boolean;
  onAllow: () => void;
}) {
  const sessions = useHub((state) => state.devices[device]?.sessions ?? EMPTY_SESSIONS);
  const platform = useHub((state) => state.devices[device]?.info?.platform ?? "");
  const hubctlPath = useHubctlPath(device);
  const folder = project?.directory ?? cwd.trim();
  const recent = recentSessionsIn(Object.values(sessions), folder, RECENT_SESSIONS);

  return (
    <aside className="space-y-4" aria-label="Oturum bağlamı">
      <Panel icon={FolderGit2} title="Proje">
        {project ? (
          <>
            <div className="text-[13.5px] font-medium text-ink-50">{project.name}</div>
            <div className="mt-0.5 truncate font-mono text-[11.5px] text-ink-500" title={project.directory}>
              {project.directory}
            </div>
          </>
        ) : (
          <p className="text-[12.5px] leading-relaxed text-ink-400">
            {cwd.trim() ? "Bu dizin bir projeye bağlı değil. Ayarlar → Projeler'den eklersen ortam seçebilir, oturumları ortamına göre ayırabilirsin." : "Bir çalışma dizini seç ya da yaz."}
          </p>
        )}
        {cwd.trim() !== "" && (
          <div className={`mt-3 flex items-center gap-2 text-[12px] ${allowed ? "text-jade" : "text-beacon-200"}`}>
            {allowed ? <ShieldCheck className="size-3.5 shrink-0" /> : <ShieldAlert className="size-3.5 shrink-0" />}
            <span className="flex-1">{allowed ? "İzin listesinde; oturum başlayabilir." : "İzin listesinde değil; oturum başlamaz."}</span>
            {!allowed && (
              <Button size="sm" variant="ghost" onClick={onAllow}>
                Ekle
              </Button>
            )}
          </div>
        )}
      </Panel>

      <AnimatePresence initial={false}>
        {environment && (
          <motion.div key="environment" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ type: "spring", stiffness: 500, damping: 38 }}>
            <Panel icon={KeyRound} title="Oturuma geçenler" aside={<EnvironmentChip name={environment.name} />}>
              <ul className="space-y-1">
                <VariableRow name="HUB_ENV" value={environment.name} secret={false} />
                {environment.variables.map((variable) => (
                  <VariableRow key={variable.name} name={variable.name} value={variable.value} secret={variable.secret} />
                ))}
              </ul>
              <div className="mt-3">
                <ScriptLine command={runCommand(environment.name, hubctlPath, platform)} />
              </div>
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>

      <Panel icon={History} title="Bu dizindeki son oturumlar">
        {recent.length === 0 ? (
          <div className="flex items-center gap-2 text-[12.5px] text-ink-500">
            <FolderSearch className="size-3.5" />
            {folder ? "Burada henüz oturum yok." : "Dizin seçilince burada görünür."}
          </div>
        ) : (
          <ul className="-mx-1.5 space-y-0.5">
            {recent.map((session) => (
              <li key={session.id}>
                <button
                  type="button"
                  onClick={() => hub.setView({ kind: "session", device, sessionId: session.id })}
                  title={`${session.name} · ${STATUS_LABEL[session.status]}`}
                  className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
                >
                  <StatusDot tone={STATUS_TONE[session.status]} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-200">{session.name}</span>
                  {session.environment && <EnvironmentChip name={session.environment} inferred={session.environmentSource === "inferred"} />}
                  <span className="shrink-0 text-[11px] text-ink-500 tabular-nums">{timeAgo(session.lastActivityAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </aside>
  );
}

function Panel({ icon: Icon, title, aside, children }: { icon: typeof FolderGit2; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/[0.06] bg-gradient-to-b from-harbor-850/80 to-harbor-900/70 p-4 shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_12px_32px_-18px_rgba(0,0,0,0.7)]">
      <header className="mb-2.5 flex items-center gap-2">
        <Icon className="size-3.5 text-harbor-300" />
        <h2 className="flex-1 text-[11px] font-semibold tracking-wide text-ink-400 uppercase">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** A secret never shows its value here, not even the redacted marker a paired device sends. */
function VariableRow({ name, value, secret }: { name: string; value: string; secret: boolean }) {
  return (
    <li className="flex items-center gap-2 font-mono text-[11.5px]">
      <span className="shrink-0 text-ink-200">{name}</span>
      <span className="text-ink-500">=</span>
      <span className={`min-w-0 flex-1 truncate ${secret ? "text-ink-500" : "text-ink-400"}`} title={secret ? "Gizli" : value}>
        {secret ? MASKED_VALUE : value || "—"}
      </span>
      {secret && <Lock className="size-3 shrink-0 text-ink-500" aria-label="Gizli" />}
    </li>
  );
}
