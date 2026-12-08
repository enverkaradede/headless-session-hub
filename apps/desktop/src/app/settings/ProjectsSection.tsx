/** Projects: named working directories, each with environments (dev, next…) whose variables sessions get. */
import { EnvironmentName, REDACTED_SECRET, type EngineSettings, type Project, type ProjectEnvironment } from "@hub/protocol";
import { open } from "@tauri-apps/plugin-dialog";
import { Bot, Check, ChevronDown, Eye, EyeOff, FolderGit2, FolderKanban, FolderPlus, KeyRound, Layers, Lock, LockOpen, Plus, ShieldAlert, Trash2, Undo2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { SUGGESTED_WORK_ITEM_STATES, claudeInstructions, draftProblem, environmentKey, isAllowedDirectory, parseWorkItemStates, projectsOf, runCommand } from "../../lib/environments";
import { isDeliberateConfirm } from "../../lib/confirm";
import { LOCAL } from "../../lib/ipc";
import { useHub } from "../../lib/store";
import { EnvironmentDot } from "../../ui/EnvironmentChip";
import { Button, Card, EmptyState, IconTile, Input, TextField } from "../../ui/kit";
import { CopyBlock } from "../../ui/CopyBlock";
import { ScriptLine } from "../../ui/ScriptLine";
import { useHubctlPath } from "../useHubctlPath";
import { useToasts } from "../../ui/toasts";

interface SectionProps {
  device: string;
  settings: EngineSettings;
  update: (patch: Partial<EngineSettings>, success?: string) => Promise<unknown>;
  /** The page has room for project cards side by side. */
  wide?: boolean;
}

const SUGGESTED_ENVIRONMENTS = ["dev", "next", "staging", "prod"] as const;
const LIST_SPRING = { type: "spring", stiffness: 500, damping: 38 } as const;
/** How long a destructive button waits for its second click. */
const CONFIRM_WINDOW_MS = 3000;

function baseName(directory: string): string {
  return directory.split(/[\\/]/).filter(Boolean).pop() ?? directory;
}

export function ProjectsSection({ device, settings, update, wide = false }: SectionProps) {
  const projects = projectsOf(settings);
  const platform = useHub((state) => state.devices[device]?.info?.platform ?? "");
  const hubctlPath = useHubctlPath(device);
  const [typedPath, setTypedPath] = useState<string | null>(null);
  const { push } = useToasts();

  const unallowed = projects.filter((project) => !isAllowedDirectory(project.directory, settings.allowedDirectories));
  const allowAll = () => {
    const directories = [...new Set(unallowed.map((project) => project.directory))];
    void update({ allowedDirectories: [...settings.allowedDirectories, ...directories] }, `${directories.length} dizin izin listesine eklendi`);
  };

  const save = (next: Project[], success?: string) => update({ projects: next }, success);
  const replace = (project: Project, success?: string) => save(projects.map((item) => (item.id === project.id ? project : item)), success);

  const addProject = async (directory: string) => {
    const trimmed = directory.trim();
    if (!trimmed) return;
    if (projects.some((item) => item.directory === trimmed)) {
      push("info", "Bu dizin zaten bir proje");
      return;
    }
    const project: Project = { id: crypto.randomUUID(), name: baseName(trimmed), directory: trimmed, environments: [] };
    await save([...projects, project], "Proje eklendi");
    setTypedPath(null);
  };

  const pickDirectory = async () => {
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked === "string") await addProject(picked);
  };

  // Remote devices have their own folders: their path is typed, not picked from this machine's dialog.
  const addAction =
    device === LOCAL ? (
      <Button size="sm" icon={FolderPlus} onClick={() => void pickDirectory()}>
        Proje ekle
      </Button>
    ) : (
      <Button size="sm" icon={Plus} onClick={() => setTypedPath((value) => (value === null ? "" : null))}>
        Proje ekle
      </Button>
    );

  if (settings.projects === undefined) {
    return (
      <Card>
        <div className="py-6">
          <EmptyState icon={Layers} title="Bu cihaz projeleri henüz desteklemiyor" body="Projeler ve ortamlar Session Hub 0.3.0 ile geldi. O cihazı güncelleyince buradan yönetebilirsin." />
        </div>
      </Card>
    );
  }

  return (
    <>
      <Card
        title="Projeler ve ortamlar"
        icon={FolderKanban}
        description="Her proje bir çalışma dizini ve onun ortamlarıdır (dev, next…). Oturumlar dizinlerine göre projeye bağlanır; seçtiğin ortamın değişkenleri oturuma geçer ve listede o ortamın sekmesinde görünür."
        actions={addAction}
      >
        <AnimatePresence initial={false}>
          {typedPath !== null && (
            <motion.form
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={LIST_SPRING}
              className="overflow-hidden"
              onSubmit={(event) => {
                event.preventDefault();
                void addProject(typedPath);
              }}
            >
              <div className="flex gap-2 pb-1">
                <Input autoFocus value={typedPath} onChange={(event) => setTypedPath(event.target.value)} placeholder="Bu cihazdaki tam yol, ör. /Users/qa/e2e" mono className="flex-1" />
                <Button type="submit" variant="primary" disabled={typedPath.trim() === ""}>
                  Ekle
                </Button>
              </div>
            </motion.form>
          )}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {unallowed.length > 1 && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={LIST_SPRING} className="overflow-hidden">
              <div className="mb-3 flex items-center gap-3 rounded-xl border border-beacon-400/30 bg-beacon-400/[0.08] p-3 text-[12.5px] text-beacon-200">
                <ShieldAlert className="size-4 shrink-0" />
                <span className="flex-1">{unallowed.length} proje izin listesinde değil; uygulamadan bu projelerde oturum başlatılamaz.</span>
                <Button size="sm" variant="ghost" onClick={allowAll}>
                  Hepsini ekle
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <p className="text-[12.5px] leading-relaxed text-ink-400">
          Bir ortamın değişkenleri, o ortamla uygulamadan başlatılan oturumlara ve <span className="font-mono text-[11.5px] text-ink-200">hubctl run --env</span> ile başlayan
          script'lere geçer. Yalnızca <span className="font-mono text-[11.5px] text-ink-200">HUB_ENV=dev</span> veren bir script ortamına yazılır ama değişken almaz. Ortamını hiç
          söylemeyen bir <span className="font-mono text-[11.5px] text-ink-200">claude -p</span> çalışmasının ortamı prompt'undan tahmin edilir.
        </p>
      </Card>

      {projects.length === 0 ? (
        <Card>
          <div className="py-6">
            <EmptyState
              icon={Layers}
              title="Henüz proje yok"
              body="Örneğin test otomasyonunun klasörünü ekle, içine dev ve next ortamlarını tanımla; her ortamın BASE_URL'i oturuma kendiliğinden geçsin."
              action={addAction}
            />
          </div>
        </Card>
      ) : (
        // Wide pages lay project cards out in two columns; each card is independent, so nothing reads across.
        <div className={wide ? "grid grid-cols-2 items-start gap-4" : "space-y-4"}>
          <AnimatePresence initial={false}>
            {projects.map((project) => (
              <motion.div key={project.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 24 }} transition={LIST_SPRING}>
                <ProjectCard
                  project={project}
                  platform={platform}
                  hubctlPath={hubctlPath}
                  allowed={isAllowedDirectory(project.directory, settings.allowedDirectories)}
                  onAllow={() => void update({ allowedDirectories: [...settings.allowedDirectories, project.directory] }, "Dizin izin listesine eklendi")}
                  onChange={(next, success) => replace(next, success)}
                  onDelete={() => void save(projects.filter((item) => item.id !== project.id), "Proje kaldırıldı")}
                />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </>
  );
}

function ProjectCard({ project, platform, hubctlPath, allowed, onAllow, onChange, onDelete }: {
  project: Project;
  platform: string;
  hubctlPath: string | null;
  allowed: boolean;
  onAllow: () => void;
  onChange: (next: Project, success?: string) => Promise<unknown>;
  onDelete: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const parsedName = EnvironmentName.safeParse(draftName);
  const taken = new Set(project.environments.map((environment) => environmentKey(environment.name)));
  const nameError = draftName.trim() === "" ? null : !parsedName.success ? "Yalnızca harf, rakam, . _ -" : taken.has(environmentKey(parsedName.data)) ? "Bu ortam zaten var" : null;

  const addEnvironment = async (name: string) => {
    const environment: ProjectEnvironment = { id: crypto.randomUUID(), name, variables: [] };
    await onChange({ ...project, environments: [...project.environments, environment] }, `${name} ortamı eklendi`);
    setDraftName("");
    setOpenId(environment.id);
  };

  return (
    <Card>
      <header className="mb-4 flex items-start gap-3">
        <IconTile icon={FolderGit2} />
        <div className="min-w-0 flex-1">
          <TextField
            label="Proje adı"
            value={project.name}
            onCommit={(name) => name.trim() && void onChange({ ...project, name: name.trim() }, "Proje adı kaydedildi")}
            className="h-7 w-full max-w-[320px] border-transparent bg-transparent px-1.5 font-display text-[15px] font-semibold tracking-tight hover:border-white/10"
          />
          <div className="mt-0.5 truncate px-1.5 font-mono text-[11.5px] text-ink-500" title={project.directory}>
            {project.directory}
          </div>
        </div>
        <ConfirmButton label="Projeyi kaldır" confirmLabel="Kaldırılsın mı?" onConfirm={onDelete} />
      </header>

      <AnimatePresence initial={false}>
        {!allowed && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <div className="mb-3 flex items-center gap-3 rounded-xl border border-beacon-400/30 bg-beacon-400/[0.08] p-3 text-[12.5px] text-beacon-200">
              <ShieldAlert className="size-4 shrink-0" />
              <span className="flex-1">Bu dizin izin listesinde değil. Uygulamadan oturum başlatmak için eklemen gerekir; script'ten gelen oturumlar yine görünür.</span>
              <Button size="sm" variant="ghost" onClick={onAllow}>
                Listeye ekle
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {project.environments.length === 0 && <p className="mb-3 text-[12.5px] text-ink-500">Henüz ortam yok. Aşağıdan dev, next gibi bir ortam ekle.</p>}
      <ul className="space-y-1.5">
        <AnimatePresence initial={false}>
          {project.environments.map((environment) => (
            <motion.li key={environment.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 20 }} transition={LIST_SPRING}>
              <EnvironmentRow
                environment={environment}
                platform={platform}
                hubctlPath={hubctlPath}
                expanded={openId === environment.id}
                onToggle={() => setOpenId((current) => (current === environment.id ? null : environment.id))}
                siblings={project.environments.filter((other) => other.id !== environment.id).map((other) => environmentKey(other.name))}
                statesElsewhere={new Map(project.environments.filter((other) => other.id !== environment.id).flatMap((other) => (other.workItemStates ?? []).map((state) => [state.toLowerCase(), other.name] as const)))}
                onChange={(next, success) => onChange({ ...project, environments: project.environments.map((item) => (item.id === next.id ? next : item)) }, success)}
                onDelete={() => void onChange({ ...project, environments: project.environments.filter((item) => item.id !== environment.id) }, `${environment.name} ortamı kaldırıldı`)}
              />
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.05] pt-3">
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (parsedName.success && !nameError) void addEnvironment(parsedName.data);
          }}
        >
          <Input value={draftName} onChange={(event) => setDraftName(event.target.value)} placeholder="Yeni ortam" aria-label="Yeni ortam adı" mono className="h-8 w-[150px]" />
          <Button type="submit" size="sm" icon={Plus} disabled={!parsedName.success || nameError !== null}>
            Ortam ekle
          </Button>
        </form>
        {SUGGESTED_ENVIRONMENTS.filter((name) => !taken.has(name)).map((name) => (
          <motion.button
            key={name}
            type="button"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => void addEnvironment(name)}
            className="inline-flex h-6 items-center gap-1.5 rounded-md border border-dashed border-white/15 px-2 font-mono text-[11.5px] text-ink-400 transition-colors hover:border-white/25 hover:text-ink-50"
          >
            <EnvironmentDot name={name} />+ {name}
          </motion.button>
        ))}
        {nameError && <span className="text-[11.5px] text-rose-glow">{nameError}</span>}
      </div>
      {project.environments.length > 0 && <TeachClaude project={project} hubctlPath={hubctlPath} />}
    </Card>
  );
}

/**
 * The CLAUDE.md section that makes the owner's own Claude start its headless runs with an environment, so
 * they land in the right tab with the right variables instead of being guessed from the prompt.
 */
function TeachClaude({ project, hubctlPath }: { project: Project; hubctlPath: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3 border-t border-white/[0.05] pt-3">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none"
      >
        <Bot className="size-4 shrink-0 text-harbor-300" />
        <span className="flex-1">
          <span className="block text-[13px] font-medium text-ink-50">Claude'una öğret</span>
          <span className="block text-[12px] text-ink-400">CLAUDE.md'ye eklenince Claude, claude -p çalıştırırken ortamı hep söyler ve değişkenleri kullanır.</span>
        </span>
        <ChevronDown className={`size-4 shrink-0 text-ink-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={LIST_SPRING} className="overflow-hidden">
            <div className="pt-3">
              <CopyBlock text={claudeInstructions(project, hubctlPath)} label="Kopyala" />
              <p className="mt-2 text-[11.5px] leading-relaxed text-ink-500">
                Projenin CLAUDE.md dosyasına ya da bu bilgisayardaki ~/.claude/CLAUDE.md'ye yapıştır. Değerler değil yalnızca değişken adları yazılır; komutta bu bilgisayardaki hubctl'in yolu var.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

interface VariableDraft {
  key: string;
  name: string;
  /** REDACTED_SECRET while a paired device's secret is left untouched. */
  value: string;
  secret: boolean;
}

function toDrafts(environment: ProjectEnvironment): VariableDraft[] {
  return environment.variables.map((variable) => ({ key: crypto.randomUUID(), ...variable }));
}

function draftsEqual(drafts: readonly VariableDraft[], environment: ProjectEnvironment): boolean {
  return (
    drafts.length === environment.variables.length &&
    drafts.every((draft, index) => {
      const saved = environment.variables[index];
      return saved !== undefined && saved.name === draft.name && saved.value === draft.value && saved.secret === draft.secret;
    })
  );
}

function EnvironmentRow({ environment, platform, hubctlPath, expanded, siblings, statesElsewhere, onToggle, onChange, onDelete }: {
  environment: ProjectEnvironment;
  platform: string;
  hubctlPath: string | null;
  expanded: boolean;
  siblings: readonly string[];
  /** Work item states other environments of the project already take (lower case → environment). */
  statesElsewhere: ReadonlyMap<string, string>;
  onToggle: () => void;
  onChange: (next: ProjectEnvironment, success?: string) => Promise<unknown>;
  onDelete: () => void;
}) {
  const [drafts, setDrafts] = useState<VariableDraft[]>(() => toDrafts(environment));
  const [saving, setSaving] = useState(false);
  // A save from elsewhere (or a rollback) replaces the drafts only while there are no local edits.
  const dirty = !draftsEqual(drafts, environment);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    if (!dirtyRef.current) setDrafts(toDrafts(environment));
  }, [environment]);

  const problem = draftProblem(drafts);
  const secrets = environment.variables.filter((variable) => variable.secret).length;
  const command = runCommand(environment.name, hubctlPath, platform);

  const rename = (raw: string) => {
    const parsed = EnvironmentName.safeParse(raw);
    if (!parsed.success || parsed.data === environment.name) return;
    if (siblings.includes(environmentKey(parsed.data))) return;
    void onChange({ ...environment, name: parsed.data }, `Ortam ${parsed.data} olarak adlandırıldı; oturumları da taşındı`);
  };

  const saveVariables = async () => {
    setSaving(true);
    try {
      await onChange({ ...environment, variables: drafts.map(({ name, value, secret }) => ({ name: name.trim(), value, secret })) }, `${environment.name} değişkenleri kaydedildi`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`rounded-xl transition-colors ${expanded ? "bg-harbor-950/50 ring-1 ring-white/[0.06]" : "bg-harbor-950/30 hover:bg-harbor-950/45"}`}>
      <div className="flex items-center gap-2.5 px-3 py-2">
        <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
          <EnvironmentDot name={environment.name} />
          <span className="truncate font-mono text-[13px] text-ink-50">{environment.name}</span>
          <span className="text-[11.5px] text-ink-500">
            {environment.variables.length === 0 ? "değişken yok" : `${environment.variables.length} değişken`}
            {secrets > 0 && ` · ${secrets} gizli`}
            {(environment.workItemStates ?? []).length > 0 && ` · ${(environment.workItemStates ?? []).join(", ")}`}
          </span>
          <motion.span animate={{ rotate: expanded ? 180 : 0 }} transition={LIST_SPRING} className="ml-auto text-ink-500">
            <ChevronDown className="size-3.5" />
          </motion.span>
        </button>
        <ConfirmButton label={`${environment.name} ortamını kaldır`} confirmLabel="Kaldırılsın mı?" onConfirm={onDelete} />
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }} className="overflow-hidden">
            <div className="space-y-3 border-t border-white/[0.05] px-3 pt-3 pb-3">
              <div className="flex items-center gap-3">
                <span className="w-[92px] shrink-0 text-[12px] text-ink-400">Ad</span>
                <TextField label="Ortam adı" value={environment.name} onCommit={rename} mono className="h-7 w-[180px]" />
                <span className="text-[11.5px] text-ink-500">Değişince bu projedeki oturumlar da yeni ada geçer.</span>
              </div>

              <WorkItemStatesField environment={environment} statesElsewhere={statesElsewhere} onChange={onChange} />

              <div>
                <div className="mb-1.5 flex items-center gap-2 text-[12px] text-ink-400">
                  <KeyRound className="size-3.5" />
                  Değişkenler
                  <span className="text-ink-500">· yeni oturumlara geçer; çalışan oturumlar başladıkları değerlerle devam eder</span>
                </div>
                {drafts.length === 0 && <p className="py-1 text-[12px] text-ink-500">Örn. BASE_URL, TEST_USER. Gizli işaretlediğin değerler eşleşmiş cihazlara gitmez ve çıktıda maskelenir.</p>}
                <ul className="space-y-1.5">
                  <AnimatePresence initial={false}>
                    {drafts.map((draft) => (
                      <motion.li key={draft.key} layout initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 16 }} transition={LIST_SPRING}>
                        <VariableRow
                          draft={draft}
                          onChange={(next) => setDrafts((current) => current.map((item) => (item.key === draft.key ? next : item)))}
                          onRemove={() => setDrafts((current) => current.filter((item) => item.key !== draft.key))}
                        />
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
                <div className="mt-2 flex items-center gap-2">
                  <Button size="sm" variant="subtle" icon={Plus} onClick={() => setDrafts((current) => [...current, { key: crypto.randomUUID(), name: "", value: "", secret: false }])}>
                    Değişken ekle
                  </Button>
                  <AnimatePresence>
                    {dirty && (
                      <motion.div initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -6 }} transition={LIST_SPRING} className="ml-auto flex items-center gap-2">
                        {problem && <span className="text-[11.5px] text-rose-glow">{problem}</span>}
                        <Button size="sm" variant="ghost" icon={Undo2} onClick={() => setDrafts(toDrafts(environment))}>
                          Vazgeç
                        </Button>
                        <Button size="sm" variant="primary" icon={Check} loading={saving} disabled={problem !== null} onClick={() => void saveVariables()}>
                          Kaydet
                        </Button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <ScriptLine command={command} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * Which work item states are tested in this environment ("Next Merged" on next). Claude learns the rule from
 * "Claude'una öğret", and a prompt that states one ("State: Next Merged") files its run here.
 */
function WorkItemStatesField({ environment, statesElsewhere, onChange }: {
  environment: ProjectEnvironment;
  statesElsewhere: ReadonlyMap<string, string>;
  onChange: (next: ProjectEnvironment, success?: string) => Promise<unknown>;
}) {
  const [conflict, setConflict] = useState<string | null>(null);
  const states = environment.workItemStates ?? [];
  const suggestion = SUGGESTED_WORK_ITEM_STATES[environmentKey(environment.name)];
  const commit = (next: string[]) => {
    const taken = next.find((state) => statesElsewhere.has(state.toLowerCase()));
    if (taken) {
      setConflict(`${taken} zaten ${statesElsewhere.get(taken.toLowerCase())} ortamında`);
      return;
    }
    setConflict(null);
    if (next.join("\u0000") !== states.join("\u0000")) void onChange({ ...environment, workItemStates: next }, `${environment.name} iş durumları kaydedildi`);
  };
  return (
    <div className="flex items-start gap-3">
      <span className="mt-1.5 w-[92px] shrink-0 text-[12px] text-ink-400">İş durumu</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <TextField label="İş durumları" value={states.join(", ")} placeholder={suggestion ?? "Örn. Next Merged"} onCommit={(raw) => commit(parseWorkItemStates(raw))} className="h-7 w-[220px]" />
          {states.length === 0 && suggestion && !statesElsewhere.has(suggestion.toLowerCase()) && (
            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => commit([suggestion])}
              className="inline-flex h-6 items-center rounded-md border border-dashed border-white/15 px-2 text-[11.5px] text-ink-400 transition-colors hover:border-white/25 hover:text-ink-50"
            >
              + {suggestion}
            </motion.button>
          )}
        </div>
        <p className={`mt-1 text-[11.5px] leading-relaxed ${conflict ? "text-rose-glow" : "text-ink-500"}`}>
          {conflict ?? "Bu durumdaki ADO iş maddeleri bu ortamda test edilir. Claude'una öğret metnine kural olarak girer; prompt'unda \"State: …\" geçen çalışma da bu ortama yazılır."}
        </p>
      </div>
    </div>
  );
}

function VariableRow({ draft, onChange, onRemove }: { draft: VariableDraft; onChange: (next: VariableDraft) => void; onRemove: () => void }) {
  const [revealed, setRevealed] = useState(false);
  const untouchedRemote = draft.value === REDACTED_SECRET;
  const masked = draft.secret && !revealed;
  return (
    <div className="flex items-center gap-1.5">
      <input
        value={draft.name}
        onChange={(event) => onChange({ ...draft, name: event.target.value.replace(/[^A-Za-z0-9_]/g, "_") })}
        placeholder="BASE_URL"
        aria-label="Değişken adı"
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        className="h-8 w-[170px] rounded-lg border border-white/10 bg-harbor-950/70 px-2.5 font-mono text-[12px] text-ink-50 outline-none placeholder:text-ink-500 focus:border-beacon-400/60"
      />
      <input
        type={masked ? "password" : "text"}
        value={untouchedRemote ? "" : draft.value}
        onChange={(event) => onChange({ ...draft, value: event.target.value })}
        placeholder={untouchedRemote ? "kayıtlı · değiştirmek için yaz" : "değer"}
        aria-label={`${draft.name || "Değişken"} değeri`}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        className="h-8 min-w-0 flex-1 rounded-lg border border-white/10 bg-harbor-950/70 px-2.5 font-mono text-[12px] text-ink-50 outline-none placeholder:font-sans placeholder:text-ink-500 focus:border-beacon-400/60"
      />
      {draft.secret && !untouchedRemote && (
        <IconButton label={revealed ? "Gizle" : "Göster"} onClick={() => setRevealed((value) => !value)}>
          {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        </IconButton>
      )}
      <IconButton
        label={draft.secret ? "Gizli: eşleşmiş cihazlara gitmez, çıktıda maskelenir" : "Gizli yap"}
        active={draft.secret}
        onClick={() => onChange({ ...draft, secret: !draft.secret, ...(untouchedRemote ? { value: "" } : {}) })}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={draft.secret ? "on" : "off"} initial={{ scale: 0.5, rotate: -30, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} exit={{ scale: 0.5, rotate: 30, opacity: 0 }} transition={{ type: "spring", stiffness: 600, damping: 30 }}>
            {draft.secret ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
          </motion.span>
        </AnimatePresence>
      </IconButton>
      <IconButton label="Değişkeni sil" onClick={onRemove}>
        <Trash2 className="size-3.5" />
      </IconButton>
    </div>
  );
}

function IconButton({ label, active = false, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <motion.button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      whileTap={{ scale: 0.9 }}
      onClick={onClick}
      className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-beacon-400/60 focus-visible:outline-none ${
        active ? "bg-beacon-400/10 text-beacon-300 ring-1 ring-beacon-400/25" : "text-ink-500 hover:bg-white/[0.05] hover:text-ink-50"
      }`}
    >
      {children}
    </motion.button>
  );
}

/** A delete button that asks once more in place: the first click arms it, the second within a few seconds acts. */
function ConfirmButton({ label, confirmLabel, onConfirm }: { label: string; confirmLabel: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  const armedAt = useRef(0);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), CONFIRM_WINDOW_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);
  return armed ? (
    <Button
      size="sm"
      variant="danger"
      icon={Trash2}
      onClick={(event) => isDeliberateConfirm({ armedAt: armedAt.current, now: performance.now(), clickCount: event.detail }) && onConfirm()}
    >
      {confirmLabel}
    </Button>
  ) : (
    <Button
      size="sm"
      variant="subtle"
      icon={Trash2}
      aria-label={label}
      title={label}
      onClick={() => {
        armedAt.current = performance.now();
        setArmed(true);
      }}
    />
  );
}
