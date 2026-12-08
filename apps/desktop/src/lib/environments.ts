/** Environment tabs, colours and project lookup for the UI; the engine owns the authoritative resolution. */
import { AUTH_ENV_VARS, EnvironmentVariable, type EngineSettings, type Project, type SessionSummary } from "@hub/protocol";

export const ENVIRONMENT_TONES = ["jade", "sky", "violet", "pink", "lime", "harbor"] as const;
export type EnvironmentTone = (typeof ENVIRONMENT_TONES)[number];

/** Well-known names keep a meaning across projects: dev is always green, production always pink. */
const KNOWN_TONES: Readonly<Record<string, EnvironmentTone>> = {
  dev: "jade",
  develop: "jade",
  development: "jade",
  next: "sky",
  staging: "sky",
  stage: "sky",
  test: "violet",
  qa: "violet",
  uat: "lime",
  preprod: "lime",
  prod: "pink",
  production: "pink",
  live: "pink",
  local: "harbor",
};

/** Literal class strings, so Tailwind sees every one of them at build time. */
export const ENVIRONMENT_TONE_CLASS: Readonly<Record<EnvironmentTone, { dot: string; chip: string; tab: string }>> = {
  jade: { dot: "bg-jade shadow-[0_0_6px_rgba(95,212,160,0.7)]", chip: "border-jade/30 bg-jade/10 text-jade", tab: "from-jade/[0.18] to-jade/[0.05] ring-jade/30" },
  sky: { dot: "bg-sky-glow shadow-[0_0_6px_rgba(108,196,255,0.7)]", chip: "border-sky-glow/30 bg-sky-glow/10 text-sky-glow", tab: "from-sky-glow/[0.18] to-sky-glow/[0.05] ring-sky-glow/30" },
  violet: { dot: "bg-violet-glow shadow-[0_0_6px_rgba(167,139,250,0.7)]", chip: "border-violet-glow/30 bg-violet-glow/10 text-violet-glow", tab: "from-violet-glow/[0.18] to-violet-glow/[0.05] ring-violet-glow/30" },
  pink: { dot: "bg-pink-glow shadow-[0_0_6px_rgba(244,143,198,0.7)]", chip: "border-pink-glow/30 bg-pink-glow/10 text-pink-glow", tab: "from-pink-glow/[0.18] to-pink-glow/[0.05] ring-pink-glow/30" },
  lime: { dot: "bg-lime-glow shadow-[0_0_6px_rgba(185,231,105,0.7)]", chip: "border-lime-glow/30 bg-lime-glow/10 text-lime-glow", tab: "from-lime-glow/[0.18] to-lime-glow/[0.05] ring-lime-glow/30" },
  harbor: { dot: "bg-harbor-300 shadow-[0_0_6px_rgba(127,182,199,0.7)]", chip: "border-harbor-300/30 bg-harbor-300/10 text-harbor-300", tab: "from-harbor-300/[0.18] to-harbor-300/[0.05] ring-harbor-300/30" },
};

/** Grouping key: environment names compare case-insensitively everywhere (engine, scripts, tabs). */
export function environmentKey(name: string): string {
  return name.toLowerCase();
}

/** The same name always gets the same colour, on every device and in every project. */
export function environmentTone(name: string): EnvironmentTone {
  const key = environmentKey(name);
  const known = KNOWN_TONES[key];
  if (known) return known;
  let hash = 2166136261; // FNV-1a: stable and spread well enough for a handful of names
  for (const char of key) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  return ENVIRONMENT_TONES[Math.abs(hash) % ENVIRONMENT_TONES.length] ?? "harbor";
}

export const ALL_ENVIRONMENTS = "*all";
export const NO_ENVIRONMENT = "*none";
/** ALL_ENVIRONMENTS, NO_ENVIRONMENT or an environmentKey. "*" never appears in a valid environment name. */
export type EnvironmentFilter = string;

export interface EnvironmentTab {
  key: string;
  name: string;
  count: number;
}

/** One tab per environment the sessions use, named by its most common spelling, alphabetical. */
export function environmentTabs(sessions: readonly SessionSummary[]): { tabs: EnvironmentTab[]; unassigned: number } {
  const groups = new Map<string, { count: number; spellings: Map<string, number> }>();
  let unassigned = 0;
  for (const session of sessions) {
    if (!session.environment) {
      unassigned++;
      continue;
    }
    const key = environmentKey(session.environment);
    const group = groups.get(key) ?? { count: 0, spellings: new Map<string, number>() };
    group.count++;
    group.spellings.set(session.environment, (group.spellings.get(session.environment) ?? 0) + 1);
    groups.set(key, group);
  }
  const tabs = [...groups.entries()].map(([key, group]) => {
    const name = [...group.spellings.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? key;
    return { key, name, count: group.count };
  });
  tabs.sort((a, b) => a.name.localeCompare(b.name, "tr"));
  return { tabs, unassigned };
}

export function matchesEnvironment(session: SessionSummary, filter: EnvironmentFilter): boolean {
  if (filter === ALL_ENVIRONMENTS) return true;
  if (filter === NO_ENVIRONMENT) return session.environment === null;
  return session.environment !== null && environmentKey(session.environment) === filter;
}

/** Projects of a device; a paired device on a 0.2.x engine has none. */
export function projectsOf(settings: EngineSettings | null): Project[] {
  return settings?.projects ?? [];
}

const WINDOWS_PATH = /^[a-z]:[\\/]/i;

function comparable(value: string): string {
  const windows = WINDOWS_PATH.test(value);
  const slashed = windows ? value.replaceAll("\\", "/").toLowerCase() : value;
  return slashed.length > 1 ? slashed.replace(/\/+$/, "") : slashed;
}

/**
 * Whether `child` is `parent` or below it, by path segments (e2e-old is not inside e2e). Windows paths compare
 * case-insensitively. Advisory only: the engine decides on the real, symlink-resolved paths.
 */
export function isInsideDirectory(child: string, parent: string): boolean {
  const inner = comparable(child.trim());
  const outer = comparable(parent.trim());
  if (!inner || !outer) return false;
  return inner === outer || inner.startsWith(outer.endsWith("/") ? outer : `${outer}/`);
}

/** Whether sessions may start in `directory`, as far as the UI can tell from the allowlist. */
export function isAllowedDirectory(directory: string, allowlist: readonly string[]): boolean {
  return allowlist.some((entry) => isInsideDirectory(directory, entry));
}

/** Projects whose directory an allowlist entry holds. */
export function projectsCoveredBy(projects: readonly Project[], entry: string): Project[] {
  return projects.filter((project) => isInsideDirectory(project.directory, entry));
}

/** Projects that removing `entry` from the allowlist would leave unable to start sessions. */
export function projectsUncoveredWithout(projects: readonly Project[], allowlist: readonly string[], entry: string): Project[] {
  const remaining = allowlist.filter((item) => item !== entry);
  return projectsCoveredBy(projects, entry).filter((project) => !isAllowedDirectory(project.directory, remaining));
}

/** The deepest project holding `cwd`, so the form can preselect it as the user types a path. */
export function projectForCwd(projects: readonly Project[], cwd: string): Project | null {
  let best: Project | null = null;
  for (const project of projects) {
    if (isInsideDirectory(cwd, project.directory) && (!best || comparable(project.directory).length > comparable(best.directory).length)) best = project;
  }
  return best;
}

/**
 * hubctl as a shell invokes it. The app bundles hubctl outside PATH, so it is its full path, quoted for the
 * shell: PowerShell for the owner's commands on Windows, bash everywhere else and for Claude Code, which runs
 * bash on every platform (Git Bash on Windows, where forward slashes keep the path valid).
 */
export function hubctlInvocation(hubctlPath: string | null, shell: "bash" | "powershell"): string {
  if (!hubctlPath) return "hubctl";
  if (shell === "powershell") return `& "${hubctlPath}"`;
  return `'${hubctlPath.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`;
}

/** The command that runs claude -p in an environment with its variables, in the device's own shell. */
export function runCommand(environment: string, hubctlPath: string | null, platform: string): string {
  return `${hubctlInvocation(hubctlPath, platform === "win32" ? "powershell" : "bash")} run --env ${environment} -- -p "…"`;
}

/**
 * A CLAUDE.md section that makes the owner's Claude start headless runs through hubctl with an environment,
 * so they land in the right tab with the right variables. Variable names only; values never leave settings.
 */
export function claudeInstructions(project: Project, hubctlPath: string | null): string {
  const names = project.environments.map((environment) => environment.name);
  const variables = [...new Set(project.environments.flatMap((environment) => environment.variables.map((variable) => variable.name)))];
  const first = names[0] ?? "dev";
  return [
    "## Session Hub test environments",
    "",
    `This project is tested against these environments: ${names.join(", ")}.`,
    "Whenever you start a headless Claude run (`claude -p`) for this project, start it through hubctl and name the environment the task targets:",
    "",
    "```bash",
    `${hubctlInvocation(hubctlPath, "bash")} run --env ${first} -- -p "<prompt>"`,
    "```",
    "",
    variables.length > 0
      ? `hubctl files the run under that environment in Session Hub and gives it that environment's variables (${variables.map((name) => `$${name}`).join(", ")}); use them instead of hard-coded URLs or accounts.`
      : "hubctl files the run under that environment in Session Hub.",
    ...stateRules(project),
    "If the task does not make the environment clear, ask before starting the run. Do not start a bare `claude -p` here.",
    "",
  ].join("\n");
}

/** The work item state → environment rule of a project, as lines of the CLAUDE.md section (none when unmapped). */
function stateRules(project: Project): string[] {
  const rules = project.environments.flatMap((environment) => (environment.workItemStates ?? []).map((state) => `- ${state} → \`--env ${environment.name}\``));
  if (rules.length === 0) return [];
  return [
    "",
    "When the run tests an Azure DevOps work item, the environment follows from the item's state:",
    ...rules,
    "Read the state when you start the run and pass that environment; the state may move on while the test runs, the run keeps the one it started with. Also write the state in the run's prompt (e.g. `State: Next Merged`).",
    "",
  ];
}

/** Common states for the usual environment names, offered with one click. */
export const SUGGESTED_WORK_ITEM_STATES: Readonly<Record<string, string>> = { dev: "Resolved", next: "Next Merged" };

/** States typed as "Resolved, Next Merged": trimmed, empty parts dropped, duplicates (any case) once. */
export function parseWorkItemStates(raw: string): string[] {
  const byKey = new Map<string, string>();
  for (const part of raw.split(",")) {
    const state = part.trim();
    if (state !== "" && !byKey.has(state.toLowerCase())) byKey.set(state.toLowerCase(), state);
  }
  return [...byKey.values()];
}

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The first problem in the drafts, phrased for the owner, or null when they can be saved. */
export function draftProblem(drafts: ReadonlyArray<{ name: string; value: string; secret: boolean }>): string | null {
  const names = new Set<string>();
  for (const draft of drafts) {
    const name = draft.name.trim();
    if (name === "") return "Her değişkenin bir adı olmalı";
    if (!VARIABLE_NAME.test(name)) return `${name}: harf, rakam ve _ olmalı, rakamla başlamamalı`;
    if (AUTH_ENV_VARS.includes(name.toUpperCase())) return `${name}: Claude girişini değiştiren değişkenler ayarlanamaz`;
    if (name.toUpperCase().startsWith("HUB_")) return `${name}: HUB_ ile başlayanlar Session Hub'a ayrılmış`;
    // The schema is the last word; anything it still rejects (e.g. a value over the length limit) lands here.
    if (!EnvironmentVariable.safeParse({ ...draft, name }).success) return `${name}: değer geçersiz ya da çok uzun`;
    if (names.has(name)) return `${name} iki kez tanımlı`;
    names.add(name);
  }
  return null;
}

/** The newest `limit` sessions that ran in `directory` or below it, for the new-session context panel. */
export function recentSessionsIn(sessions: readonly SessionSummary[], directory: string, limit: number): SessionSummary[] {
  if (!directory.trim()) return [];
  return sessions
    .filter((session) => isInsideDirectory(session.cwd, directory))
    .sort((left, right) => right.lastActivityAt - left.lastActivityAt)
    .slice(0, limit);
}
