// Publishes the bundle built on this machine to the GitHub Release v<version> and updates latest.json,
// the manifest the in-app updater reads. Run after `pnpm bundle`, on each platform you ship.
// Needs: gh (logged in), the signed bundle (TAURI_SIGNING_PRIVATE_KEY was set during `pnpm bundle`).
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "enverkaradede/headless-session-hub";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(path.join(root, "apps", "desktop", "package.json"), "utf8"));
const tag = `v${version}`;

const gh = (args, options = {}) => execFileSync("gh", args, { cwd: root, encoding: "utf8", ...options });

/**
 * A release stays a draft until every platform below is in latest.json, so installs never see a version
 * their platform cannot download. `pnpm release -- --publish` publishes with whatever is there.
 */
const REQUIRED_PLATFORMS = ["darwin-aarch64", "windows-x86_64"];
const PUBLISH_ANYWAY = process.argv.includes("--publish");

/** Updater platform key for each Rust target triple that `pnpm bundle --target` can produce. */
const PLATFORM_BY_TRIPLE = {
  "x86_64-pc-windows-msvc": "windows-x86_64",
  "aarch64-pc-windows-msvc": "windows-aarch64",
  "aarch64-apple-darwin": "darwin-aarch64",
  "x86_64-apple-darwin": "darwin-x86_64",
  "x86_64-unknown-linux-gnu": "linux-x86_64",
};
/**
 * Updater artifacts per bundle folder. macOS names its updater archive without a version, so the version is
 * read from the .app it was made from, and the asset gets a versioned, per-architecture name.
 */
const UPDATER_ARTIFACTS = [
  { dir: "nsis", match: (name) => name.endsWith("-setup.exe") && name.includes(version) },
  { dir: "macos", match: (name) => name.endsWith(".app.tar.gz") },
  { dir: "appimage", match: (name) => name.endsWith(".AppImage") && name.includes(version) },
];
/** First-install files that are not updater artifacts (Windows' setup.exe is both). */
const INSTALLERS = [{ dir: "dmg", match: (name) => name.endsWith(".dmg") && name.includes(`_${version}_`) }];

/** GitHub turns spaces in asset names into dots; naming assets that way keeps manifest URLs exact. */
const assetName = (name) => name.replaceAll(" ", ".");

function appVersion(appTarGz) {
  const plist = path.join(appTarGz.replace(/\.tar\.gz$/, ""), "Contents", "Info.plist");
  if (!existsSync(plist)) return null;
  const match = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(readFileSync(plist, "utf8"));
  return match?.[1] ?? null;
}

/** Signed updater artifacts and installers under target/<triple>/release/bundle for this version. */
function findArtifacts() {
  const targetDir = path.join(root, "target");
  const updaters = [];
  const installers = [];
  for (const triple of existsSync(targetDir) ? readdirSync(targetDir) : []) {
    const platform = PLATFORM_BY_TRIPLE[triple];
    const bundleDir = path.join(targetDir, triple, "release", "bundle");
    if (!platform || !existsSync(bundleDir)) continue;
    for (const kind of UPDATER_ARTIFACTS) {
      const dir = path.join(bundleDir, kind.dir);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) {
        if (!kind.match(name)) continue;
        const file = path.join(dir, name);
        let asset = assetName(name);
        if (kind.dir === "macos") {
          const built = appVersion(file);
          if (built !== version) {
            console.warn(`skipping ${file}: it was built as ${built ?? "an unknown version"}, not ${version}`);
            continue;
          }
          asset = assetName(`${name.replace(/\.app\.tar\.gz$/, "")}_${version}_${platform.split("-")[1]}.app.tar.gz`);
        }
        const signature = `${file}.sig`;
        if (!existsSync(signature)) throw new Error(`${name} has no .sig: was the signing key loaded during pnpm bundle?`);
        updaters.push({ platform, file, asset, signature: readFileSync(signature, "utf8").trim() });
      }
    }
    for (const kind of INSTALLERS) {
      const dir = path.join(bundleDir, kind.dir);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir).filter(kind.match)) installers.push({ file: path.join(dir, name), asset: assetName(name) });
    }
  }
  if (updaters.length === 0) throw new Error(`no ${version} bundle found under target/<triple>/release/bundle; run pnpm bundle first`);
  return { updaters, installers };
}

/** The release notes are this version's CHANGELOG section. */
function releaseNotes() {
  const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
  const start = changelog.indexOf(`## ${version}`);
  if (start < 0) return `Session Hub ${version}`;
  const rest = changelog.slice(start).split("\n").slice(1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return rest.slice(0, end < 0 ? undefined : end).join("\n").trim();
}

function releaseExists() {
  try {
    gh(["release", "view", tag, "--repo", REPO], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Blocks without using the CPU (a real wait, not a spin loop). */
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Uploads over a flaky connection: a few attempts with a growing pause, then the error. */
const UPLOAD_ATTEMPTS = 3;
const UPLOAD_BACKOFF_MS = 5_000;
function uploadWithRetry(file) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      gh(["release", "upload", tag, "--repo", REPO, "--clobber", file], { stdio: "inherit" });
      return;
    } catch (err) {
      if (attempt >= UPLOAD_ATTEMPTS) throw err;
      console.warn(`Upload of ${path.basename(file)} failed (attempt ${attempt}/${UPLOAD_ATTEMPTS}); retrying.`);
      pause(UPLOAD_BACKOFF_MS * attempt);
    }
  }
}

/** The latest.json on the release right now, or null when there is none yet. Each read gets its own folder. */
function currentManifest() {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-manifest-"));
  try {
    gh(["release", "download", tag, "--repo", REPO, "--pattern", "latest.json", "--dir", dir, "--clobber"], { stdio: "ignore" });
    return JSON.parse(readFileSync(path.join(dir, "latest.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Writes this machine's platforms into latest.json. Both platforms release at the same time from different
 * machines, and a write replaces the whole file, so a manifest read at the start would drop what the other
 * machine wrote meanwhile (0.4.1 lost Windows that way). The manifest is therefore re-read right before each
 * write, and read again after a pause long enough for a concurrent write to have landed: if this machine's
 * entries are gone, it writes again.
 */
const MANIFEST_ATTEMPTS = 5;
const MANIFEST_SETTLE_MS = 20_000;
function publishManifest(entries, notes) {
  const manifestFile = path.join(workDir, "latest.json");
  for (let attempt = 1; attempt <= MANIFEST_ATTEMPTS; attempt += 1) {
    const current = currentManifest();
    const manifest = { version, notes, pub_date: new Date().toISOString(), platforms: { ...(current?.platforms ?? {}), ...entries } };
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    uploadWithRetry(manifestFile);
    pause(MANIFEST_SETTLE_MS);
    const settled = currentManifest();
    const lost = Object.entries(entries).filter(([platform, entry]) => settled?.platforms?.[platform]?.signature !== entry.signature);
    if (lost.length === 0) return settled;
    console.warn(`latest.json lost ${lost.map(([platform]) => platform).join(", ")} to a concurrent release; writing it again (${attempt}/${MANIFEST_ATTEMPTS}).`);
  }
  throw new Error("latest.json kept losing this platform's entry; run pnpm release again");
}

const { updaters: artifacts, installers } = findArtifacts();
const notes = releaseNotes();
const workDir = mkdtempSync(path.join(tmpdir(), "hub-release-"));

if (!releaseExists()) {
  const notesFile = path.join(workDir, "notes.md");
  writeFileSync(notesFile, notes);
  try {
    gh(["release", "create", tag, "--repo", REPO, "--draft", "--title", `Session Hub ${version}`, "--notes-file", notesFile], { stdio: "inherit" });
  } catch (err) {
    // The other machine created it in the same moment; carry on with that one.
    if (!releaseExists()) throw err;
  }
}

const entries = Object.fromEntries(
  artifacts.map((artifact) => [artifact.platform, { signature: artifact.signature, url: `https://github.com/${REPO}/releases/download/${tag}/${encodeURIComponent(artifact.asset)}` }]),
);

// Upload copies under their asset names, so what the manifest points at is exactly what is uploaded.
const uploads = [...artifacts, ...installers].map(({ file, asset }) => {
  const copy = path.join(workDir, asset);
  copyFileSync(file, copy);
  return copy;
});
// Installers first, the manifest last: a manifest that names an asset which never finished uploading would
// let installs try to download a file that is not there.
for (const file of uploads) uploadWithRetry(file);
const manifest = publishManifest(entries, notes);
console.log(`Uploaded ${artifacts.map((artifact) => artifact.platform).join(", ")} to ${tag}; latest.json has ${Object.keys(manifest.platforms).join(", ")}.`);

const assetNames = new Set(JSON.parse(gh(["release", "view", tag, "--repo", REPO, "--json", "assets"])).assets.map((asset) => asset.name));
const unreachable = Object.entries(manifest.platforms)
  .filter(([, entry]) => !assetNames.has(decodeURIComponent(entry.url.split("/").pop() ?? "")))
  .map(([platform]) => platform);
if (unreachable.length > 0) {
  console.error(`latest.json names assets that are not on ${tag}: ${unreachable.join(", ")}. Not publishing; run pnpm release again on that platform.`);
  process.exit(1);
}

const isDraft = gh(["release", "view", tag, "--repo", REPO, "--json", "isDraft", "--jq", ".isDraft"]).trim() === "true";
const missing = REQUIRED_PLATFORMS.filter((platform) => !manifest.platforms[platform]);
if (!isDraft) {
  console.log(`${tag} is already public; installs pick up the new latest.json.`);
} else if (missing.length === 0 || PUBLISH_ANYWAY) {
  gh(["release", "edit", tag, "--repo", REPO, "--draft=false", "--latest"], { stdio: "inherit" });
  console.log(`Published ${tag}; installs will offer the update.`);
} else {
  console.log(`${tag} stays a draft until ${missing.join(", ")} is uploaded (or run: pnpm release -- --publish).`);
}
