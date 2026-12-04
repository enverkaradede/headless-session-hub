/** Projects and their environments: which project a directory belongs to, and what a session in an environment gets. */
import { ENVIRONMENT_ENV_VAR, EnvironmentName, REDACTED_SECRET, type Project, type ProjectEnvironment } from "@hub/protocol";
import { EngineError } from "./errors.ts";
import { isInside } from "./paths.ts";

/** Shorter secrets are not masked as literals: masking "abc" would shred ordinary text. */
const MIN_MASKED_SECRET_LENGTH = 4;

/** Comparable form of a path: forward slashes, no trailing slash, and case-folded on Windows. */
function comparablePath(value: string, platform: NodeJS.Platform): string {
  const slashed = platform === "win32" ? value.replaceAll("\\", "/").toLowerCase() : value;
  return slashed.length > 1 ? slashed.replace(/\/+$/, "") : slashed;
}


/** The project whose directory holds `cwd`; the deepest one wins when projects are nested. */
export function projectForDirectory(projects: readonly Project[], cwd: string, platform: NodeJS.Platform = process.platform): Project | null {
  let best: Project | null = null;
  for (const project of projects) {
    if (!isInside(cwd, project.directory, platform)) continue;
    if (!best || comparablePath(project.directory, platform).length > comparablePath(best.directory, platform).length) best = project;
  }
  return best;
}

/** Environment names compare case-insensitively, so `HUB_ENV=Dev` lands in "dev". */
export function sameEnvironmentName(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export function findEnvironment(project: Project, name: string): ProjectEnvironment | null {
  return project.environments.find((environment) => sameEnvironmentName(environment.name, name)) ?? null;
}

/** A valid environment name from untrusted input (a script's HUB_ENV), or null. */
export function parseEnvironmentName(raw: unknown): string | null {
  const parsed = EnvironmentName.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export interface ResolvedEnvironment {
  /** The defined environment's own spelling when one matches, else the requested name. */
  name: string;
  /** Variables of the matching project environment; empty when none is defined. */
  variables: Record<string, string>;
  /** False when no project environment of this name exists for the directory. */
  defined: boolean;
}

/** Resolves a requested environment name against the project that owns `cwd`. */
export function resolveEnvironment(projects: readonly Project[], cwd: string, requested: string, platform: NodeJS.Platform = process.platform): ResolvedEnvironment {
  const project = projectForDirectory(projects, cwd, platform);
  const environment = project ? findEnvironment(project, requested) : null;
  if (!environment) return { name: requested, variables: {}, defined: false };
  return { name: environment.name, variables: Object.fromEntries(environment.variables.map((variable) => [variable.name, variable.value])), defined: true };
}

/** Environment for a session's child process: project variables, then explicit ones, then HUB_ENV. */
export function sessionEnvironment(resolved: ResolvedEnvironment | null, explicit: Record<string, string> | undefined): Record<string, string> | undefined {
  const merged = { ...(resolved?.variables ?? {}), ...(explicit ?? {}), ...(resolved ? { [ENVIRONMENT_ENV_VAR]: resolved.name } : {}) };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/** Values of every variable marked secret, longest first so a secret containing another is masked whole. */
export function secretValues(projects: readonly Project[]): string[] {
  const values = new Set<string>();
  for (const project of projects) {
    for (const environment of project.environments) {
      for (const variable of environment.variables) {
        if (variable.secret && variable.value.length >= MIN_MASKED_SECRET_LENGTH) values.add(variable.value);
      }
    }
  }
  return [...values].sort((a, b) => b.length - a.length);
}

/** Projects as paired devices see them: secret values replaced by REDACTED_SECRET. */
export function redactProjects(projects: readonly Project[]): Project[] {
  return projects.map((project) => ({
    ...project,
    environments: project.environments.map((environment) => ({
      ...environment,
      variables: environment.variables.map((variable) => (variable.secret ? { ...variable, value: REDACTED_SECRET } : variable)),
    })),
  }));
}

/**
 * Puts back secret values a device sent as REDACTED_SECRET ("unchanged"), matched by project id, environment id
 * and variable name. A redacted value with nothing to restore is rejected rather than stored as the literal.
 */
export function restoreRedactedSecrets(next: readonly Project[], previous: readonly Project[]): Project[] {
  return next.map((project) => {
    const oldProject = previous.find((candidate) => candidate.id === project.id);
    return {
      ...project,
      environments: project.environments.map((environment) => {
        const oldEnvironment = oldProject?.environments.find((candidate) => candidate.id === environment.id);
        return {
          ...environment,
          variables: environment.variables.map((variable) => {
            if (variable.value !== REDACTED_SECRET) return variable;
            const old = oldEnvironment?.variables.find((candidate) => candidate.name === variable.name && candidate.secret);
            if (!old) throw new EngineError("BAD_REQUEST", `Enter a value for ${environment.name} / ${variable.name}`);
            return { ...variable, value: old.value };
          }),
        };
      }),
    };
  });
}

/** Checks what the schema cannot: absolute, distinct directories and names unique where they must be. */
export function validateProjects(projects: readonly Project[], isAbsolute: (value: string) => boolean, platform: NodeJS.Platform = process.platform): void {
  const projectIds = new Set<string>();
  const directories = new Set<string>();
  const environmentIds = new Set<string>();
  for (const project of projects) {
    if (!isAbsolute(project.directory)) throw new EngineError("BAD_REQUEST", `Project directory must be absolute: ${project.directory}`);
    if (projectIds.has(project.id)) throw new EngineError("BAD_REQUEST", "Project ids must be unique");
    projectIds.add(project.id);
    const directory = comparablePath(project.directory, platform);
    if (directories.has(directory)) throw new EngineError("BAD_REQUEST", `Two projects use the same directory: ${project.directory}`);
    directories.add(directory);
    const names = new Set<string>();
    for (const environment of project.environments) {
      if (environmentIds.has(environment.id)) throw new EngineError("BAD_REQUEST", "Environment ids must be unique");
      environmentIds.add(environment.id);
      const name = environment.name.toLowerCase();
      if (names.has(name)) throw new EngineError("BAD_REQUEST", `${project.name} has two environments named ${environment.name}`);
      names.add(name);
      const variables = new Set<string>();
      for (const variable of environment.variables) {
        if (variables.has(variable.name)) throw new EngineError("BAD_REQUEST", `${environment.name} sets ${variable.name} twice`);
        variables.add(variable.name);
      }
    }
  }
}

export interface EnvironmentRename {
  from: string;
  to: string;
  /** Only sessions under this directory follow the rename; other projects may use the same name. */
  directory: string;
}

/** Environments that kept their id but changed their name between two saves. */
export function environmentRenames(previous: readonly Project[], next: readonly Project[]): EnvironmentRename[] {
  const renames: EnvironmentRename[] = [];
  for (const project of next) {
    const oldProject = previous.find((candidate) => candidate.id === project.id);
    if (!oldProject) continue;
    for (const environment of project.environments) {
      const old = oldProject.environments.find((candidate) => candidate.id === environment.id);
      if (old && old.name !== environment.name) renames.push({ from: old.name, to: environment.name, directory: oldProject.directory });
    }
  }
  return renames;
}
