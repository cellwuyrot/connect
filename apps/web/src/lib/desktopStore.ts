import { existsSync, readFileSync, lstatSync } from "fs";
import { readdir } from "fs/promises";
import { basename, dirname, extname, join, resolve } from "path";

// One explicit store only. Never discover builds or debug APKs from a checkout
// or public root: building a file must not silently publish it.
// Existing files in the selected store still require operator review.

export type DesktopOs = "windows" | "mac" | "linux" | "android";

// Installer packages the /about button hands out.
const INSTALLER_EXT = new Set([".exe", ".dmg", ".zip", ".appimage", ".deb", ".apk"]);

// Everything the store legitimately serves: installers plus the
// electron-updater feed and its companions (block maps, the nsis-web *.7z
// package). Used to bound what `/desktop/<file>` will resolve.
const SERVE_EXT = new Set([...INSTALLER_EXT, ".7z", ".blockmap", ".yml", ".yaml"]);

// Walk up from the working directory to the monorepo root — the directory whose
// package.json declares npm workspaces. Returns null if not found.
function findMonorepoRoot(start: string): string | null {
  let dir = resolve(start);
  for (let i = 0; i < 8; i++) {
    try {
      const pkgPath = join(dir, "package.json");
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        if (pkg && pkg.workspaces) return dir;
      }
    } catch {
      /* unreadable/!json — keep climbing */
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

// An explicit override replaces the default, rather than adding fallbacks.
// In a root-run process use the monorepo's web public folder; in the standard
// web workspace use cwd/public/desktop, including the Docker deployment.
export function desktopStoreDirs(): string[] {
  if (process.env.DESKTOP_DOWNLOAD_DIR) return [resolve(process.env.DESKTOP_DOWNLOAD_DIR)];
  const cwd = process.cwd();
  const root = findMonorepoRoot(cwd);
  return [root === cwd ? join(root, "apps", "web", "public", "desktop") : resolve(cwd, "public", "desktop")];
}

function isRelevant(name: string): boolean {
  const ext = extname(name).toLowerCase();
  if (INSTALLER_EXT.has(ext)) return true;
  return /^latest.*\.ya?ml$/i.test(name); // the electron-updater feed only
}

// Installer-related filenames in the selected store.
export async function listInstallerFiles(): Promise<string[]> {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const dir of desktopStoreDirs()) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue; // selected store does not exist
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!isRelevant(entry.name)) continue;
      if (seen.has(entry.name)) continue;
      seen.add(entry.name);
      names.push(entry.name);
    }
  }
  return names;
}

// Only flat regular files are served, never symlinks or nested paths.
export function resolveInstallerPath(name: string): string | null {
  if (!name || basename(name) !== name || name.includes("\\") || name.includes("\0")) return null;
  const ext = extname(name).toLowerCase();
  if (!SERVE_EXT.has(ext) || ((ext === ".yml" || ext === ".yaml") && !/^latest.*\.ya?ml$/i.test(name))) return null;
  const target = join(desktopStoreDirs()[0], name);
  try { return lstatSync(target).isFile() ? target : null; } catch { return null; }
}

// Choose the installer that matches an OS. electron-builder stamps the version
// into the file name, so we match on extension rather than a fixed name. For
// Windows we prefer the standalone (offline) NSIS installer over the smaller
// "web" stub, which needs a populated download host to finish installing.
// ANDROID-APK: для Android каноничное имя — `connect.apk`; если его нет,
// подойдёт любой .apk (например, app-release.apk прямо из сборки).
export function pickInstaller(names: string[], os: DesktopOs): string | undefined {
  const find = (pred: (name: string) => boolean) =>
    names.find((f) => pred(f.toLowerCase()));

  if (os === "windows") {
    return (
      find((n) => n.endsWith(".exe") && !n.includes("web")) ||
      find((n) => n.endsWith(".exe"))
    );
  }
  if (os === "mac") {
    return find((n) => n.endsWith(".dmg")) || find((n) => n.endsWith(".zip"));
  }
  if (os === "android") {
    return (
      find((n) => n === "connect.apk") ||
      find((n) => n.endsWith("-release.apk")) ||
      find((n) => n.endsWith(".apk"))
    );
  }
  return find((n) => n.endsWith(".appimage")) || find((n) => n.endsWith(".deb"));
}

// electron-builder drops `latest*.yml` update feeds next to the installers; the
// version lives there. Fall back to a semver found in any installer file name.
export async function readInstallerVersion(
  names: string[],
): Promise<string | undefined> {
  const yml = names.find((f) => /^latest.*\.yml$/i.test(f));
  if (yml) {
    const ymlPath = resolveInstallerPath(yml);
    if (ymlPath) {
      try {
        const text = readFileSync(ymlPath, "utf8");
        const m = text.match(/version:\s*([^\s]+)/i);
        if (m) return m[1];
      } catch {
        /* ignore and fall through */
      }
    }
  }
  for (const f of names) {
    // Strip the installer extension first so ".exe" isn't mistaken for a
    // build-metadata suffix (e.g. "…0.1.0.exe" → "0.1.0", not "0.1.0.exe").
    const base = f.slice(0, f.length - extname(f).length);
    const m = base.match(/\d+\.\d+\.\d+(?:[-.][0-9A-Za-z]+)?/);
    if (m) return m[0];
  }
  return undefined;
}
