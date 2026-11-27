#!/usr/bin/env node
// Publish desktop artifacts from one or more completed platform builds.
// Validation and staging precede modification of the public store. This does
// not authenticate binaries, verify signatures or prove their embedded URLs.
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import yaml from "js-yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = resolve(process.env.DESKTOP_RELEASE_DIR || join(ROOT, "apps/desktop/release"));
const DEST = resolve(process.env.DESKTOP_DOWNLOAD_DIR || join(ROOT, "apps/web/public/desktop"));
const CLEAN = process.argv.includes("--clean") || process.env.DESKTOP_PUBLISH_CLEAN === "1";
const AGENT = process.argv.includes("--agent");

function classify(name) {
  const n = name.toLowerCase();
  if (/^latest\.ya?ml$/.test(n)) return ["windows", "feed"];
  if (/^latest-mac\.ya?ml$/.test(n)) return ["mac", "feed"];
  if (/^latest-linux\.ya?ml$/.test(n)) return ["linux", "feed"];
  if (n.endsWith(".blockmap")) {
    const base = classify(name.slice(0, -9));
    return base && base[1] === "installer" ? [base[0], "blockmap"] : null;
  }
  if (n.endsWith(".exe")) return ["windows", "installer"];
  if (n.endsWith(".7z")) return ["windows", "package"];
  if (n.endsWith(".dmg") || n.endsWith(".zip")) return ["mac", "installer"];
  if (n.endsWith(".appimage") || n.endsWith(".deb")) return ["linux", "installer"];
  return null;
}
function fail(message) { throw new Error(message); }
// Hash staged files: validating only source files leaves a copy-time race.
async function validateFeeds(stage, files) {
  const names = new Map(files.map(f => [f.name, f]));
  const hashFile = async (p) => {
    const h = createHash("sha512");
    for await (const chunk of createReadStream(p)) h.update(chunk);
    return h.digest("base64");
  };
  for (const feed of files.filter(f => f.role === "feed")) {
    const feedPath = join(stage, feed.name);
    if (lstatSync(feedPath).size > 1024 * 1024) fail(`Feed too large: ${feed.name}`);
    const doc = yaml.load(readFileSync(feedPath, "utf8"), { schema: yaml.JSON_SCHEMA });
    if (!doc || typeof doc !== "object" || typeof doc.version !== "string" || !doc.version.trim() || !Array.isArray(doc.files) || !doc.files.length) fail(`Invalid feed: ${feed.name}`);
    const seen = new Set();
    const validate = async (entry, expectedRole) => {
      if (!entry || typeof entry !== "object" || typeof entry.url !== "string" || typeof entry.sha512 !== "string") fail(`Invalid feed entry: ${feed.name}`);
      let name;
      try { name = decodeURIComponent(entry.url); } catch { fail(`Invalid feed URL: ${feed.name}`); }
      if (!name || name === "." || name === ".." || /[\/\\?#:%\x00-\x1f\x7f]/.test(name) || seen.has(name)) fail(`Unsafe or duplicate feed URL: ${feed.name}`);
      seen.add(name);
      const item = names.get(name);
      if (!item || item.platform !== feed.platform || item.role !== expectedRole) fail(`Missing or wrong-platform feed file: ${name}`);
      if (entry.size !== undefined && (!Number.isSafeInteger(entry.size) || entry.size !== lstatSync(join(stage, name)).size)) fail(`Size mismatch: ${name}`);
      const expected = entry.sha512;
      if (!/^[A-Za-z0-9+/]{86}==$/.test(expected) || await hashFile(join(stage, name)) !== expected) fail(`SHA-512 mismatch: ${name}`);
      return name;
    };
    const entries = [];
    for (const entry of doc.files) entries.push(await validate(entry, "installer"));
    if (typeof doc.path !== "string" || typeof doc.sha512 !== "string") fail(`Missing primary feed file: ${feed.name}`);
    let primary;
    try { primary = decodeURIComponent(doc.path); } catch { fail(`Invalid primary feed path: ${feed.name}`); }
    const index = entries.indexOf(primary);
    if (index < 0 || doc.sha512 !== doc.files[index].sha512) fail(`Inconsistent primary feed file: ${feed.name}`);
    if (doc.packages !== undefined) {
      if (!doc.packages || typeof doc.packages !== "object" || Array.isArray(doc.packages)) fail(`Invalid packages: ${feed.name}`);
      for (const p of Object.values(doc.packages)) await validate({ ...p, url: p?.path }, "package");
    }
  }
}
try {
  if (!existsSync(SRC)) fail(`No build output at ${SRC}`);
  const source = realpathSync(SRC);
  const lexicalDest = resolve(DEST);
  if (lexicalDest === source || lexicalDest.startsWith(source + sep)) fail("Source and destination must be separate directories");
  const files = [];
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const role = classify(entry.name);
    if (!role) continue;
    if (!entry.isFile() || /[\x00-\x1f\x7f]/.test(entry.name)) fail(`Invalid artifact: ${entry.name}`);
    const path = join(source, entry.name);
    if (lstatSync(path).size === 0) fail(`Empty artifact: ${entry.name}`);
    files.push({ name: entry.name, platform: role[0], role: role[1] });
  }
  if (!files.length) fail("No desktop artifacts found; nothing was changed");
  const platforms = new Set(files.map((f) => f.platform));
  for (const platform of platforms) {
    const part = files.filter((f) => f.platform === platform);
    if (!part.some((f) => f.role === "installer") || part.filter((f) => f.role === "feed").length !== 1)
      fail(`Incomplete ${platform} release: installer and exactly one update feed are required`);
    if (platform === "windows" && part.some((f) => f.role === "installer" && /web/i.test(f.name)) && !part.some((f) => f.role === "package"))
      fail("Windows web installer requires its .7z package");
  }
  // Prevent aliases to source; do not create the destination on empty input.
  mkdirSync(DEST, { recursive: true });
  const dest = realpathSync(DEST);
  if (dest === source || dest.startsWith(source + sep) || source.startsWith(dest + sep)) fail("Source and destination must be separate directories");
  const lock = join(dest, ".desktop-publish.lock");
  try { mkdirSync(lock); } catch { fail("Desktop publication is locked; check for an active publisher or a stale lock"); }
  let stage;
  try {
    stage = mkdtempSync(join(dest, ".desktop-release-"));
    for (const f of files) copyFileSync(join(source, f.name), join(stage, f.name));
    await validateFeeds(stage, files);
    // Install payloads before feeds; the set is not crash-atomic.
    files.sort((a, b) => Number(a.role === "feed") - Number(b.role === "feed"));
    for (const f of files) {
      renameSync(join(stage, f.name), join(dest, f.name));
      console.log(AGENT ? `TRIOZ_ARTIFACT=${f.name}` : `  + ${f.name}`);
    }
    if (CLEAN) {
      const current = new Set(files.map((f) => f.name));
      for (const entry of readdirSync(dest, { withFileTypes: true })) {
        const role = classify(entry.name);
        if (entry.isFile() && role && platforms.has(role[0]) && !current.has(entry.name)) {
          rmSync(join(dest, entry.name));
          console.log(`  - ${entry.name}`);
        }
      }
    }
    console.log(`Published ${files.length} file(s) for ${[...platforms].join(", ")} to ${dest}`);
  } finally {
    if (stage) rmSync(stage, { recursive: true, force: true });
    rmSync(lock, { recursive: true, force: true });
  }
} catch (error) {
  console.error(`Desktop publication failed: ${error.message}`);
  process.exitCode = 1;
}
