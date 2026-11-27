import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
const script = fileURLToPath(new URL("./publish-desktop.mjs", import.meta.url));
const put = (d, name, text = name) => writeFileSync(join(d, name), text);
function feed(dir, filename = "new.exe", feedname = "latest.yml") {
  const data = readFileSync(join(dir, filename));
  const hash = createHash("sha512").update(data).digest("base64");
  put(dir, feedname, `version: 1.0.0\nfiles:\n  - url: ${filename}\n    sha512: ${hash}\n    size: ${data.length}\npath: ${filename}\nsha512: ${hash}\n`);
}
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "tz-publish-")); t.after(() => rmSync(dir, {recursive:true,force:true}));
  const src = join(dir, "release"), dst = join(dir, "store"); mkdirSync(src); mkdirSync(dst);
  const run = () => spawnSync(process.execPath, [script,"--clean"], {encoding:"utf8",env:{...process.env,DESKTOP_RELEASE_DIR:src,DESKTOP_DOWNLOAD_DIR:dst}});
  return {src,dst,run};
}
test("scoped cleanup preserves Android and other desktop platforms", t => {
  const {src,dst,run}=fixture(t);
  for (const n of ["old.exe","latest.yml","connect.apk","old.dmg","latest-mac.yml","README.md"]) put(dst,n);
  for (const n of ["new.exe","new.exe.blockmap"]) put(src,n); feed(src);
  const r=run(); assert.equal(r.status,0,r.stderr); assert.deepEqual(readdirSync(dst).sort(),["README.md","connect.apk","latest-mac.yml","latest.yml","new.exe","new.exe.blockmap","old.dmg"].sort());
  assert.match(readFileSync(join(dst,"latest.yml"),"utf8"),/version: 1.0.0/);
});
test("empty or incomplete input fails before touching the destination", t => {
  const {src,dst,run}=fixture(t); put(dst,"old.exe"); put(dst,"latest.yml");
  assert.notEqual(run().status,0); put(src,"new.exe"); assert.notEqual(run().status,0);
  assert.deepEqual(readdirSync(dst).sort(),["latest.yml","old.exe"]);
});
test("web installer without package and symlinked artifacts are rejected", t => {
  const {src,dst,run}=fixture(t); put(dst,"old.exe"); put(src,"latest.yml"); put(src,"Web Setup.exe");
  assert.notEqual(run().status,0); put(src,"new.nsis.7z"); symlinkSync(join(src,"Web Setup.exe"),join(src,"link.exe"));
  assert.notEqual(run().status,0); assert.deepEqual(readdirSync(dst),["old.exe"]);
});

test("feed integrity checked before touching destination", t => {
  const {src,dst,run}=fixture(t); put(dst,"old.exe"); put(src,"new.exe"); feed(src);
  put(src,"new.exe", "tampered");
  const r=run(); assert.notEqual(r.status,0); assert.match(r.stderr,/mismatch/); assert.deepEqual(readdirSync(dst),["old.exe"]);
});
test("feed references cannot escape or point at absent files", t => {
  const {src,dst,run}=fixture(t); put(dst,"old.exe"); put(src,"new.exe"); feed(src);
  let text=readFileSync(join(src,"latest.yml"),"utf8");
  for (const bad of ["../new.exe", "https://example.invalid/new.exe", "missing.exe"]) {
    put(src,"latest.yml",text.replaceAll("new.exe",bad));
    assert.notEqual(run().status,0); assert.deepEqual(readdirSync(dst),["old.exe"]);
  }
});
test("primary feed hash and size must match", t => {
  const {src,dst,run}=fixture(t); put(dst,"old.exe"); put(src,"new.exe"); feed(src);
  const text=readFileSync(join(src,"latest.yml"),"utf8");
  put(src,"latest.yml",text.replace(/size: \d+/,"size: 999")); assert.notEqual(run().status,0);
  put(src,"latest.yml",text.replace(/sha512: ([A-Za-z0-9+/]{86}==)\n$/,`sha512: ${"A".repeat(86)}==\n`)); assert.notEqual(run().status,0);
  assert.deepEqual(readdirSync(dst),["old.exe"]);
});
test("Windows package in feed is hashed too", t => {
  const {src,dst,run}=fixture(t); put(dst,"old.exe"); put(src,"new.exe"); put(src,"new.nsis.7z"); feed(src);
  const data = readFileSync(join(src,"new.nsis.7z"));
  const hash = createHash("sha512").update(data).digest("base64");
  const text = readFileSync(join(src,"latest.yml"),"utf8") + `packages:\n  x64:\n    path: new.nsis.7z\n    sha512: ${hash}\n    size: ${data.length}\n`;
  put(src,"latest.yml",text); put(src,"new.nsis.7z","tampered"); assert.notEqual(run().status,0);
  assert.deepEqual(readdirSync(dst),["old.exe"]);
  put(src,"new.nsis.7z",data); assert.equal(run().status,0);
});
test("mac and linux feeds validate matching installers", t => {
  const {src,run}=fixture(t);
  for (const n of ["app.zip","app.dmg","app.AppImage"]) put(src,n);
  const hash = createHash("sha512").update(readFileSync(join(src,"app.dmg"))).digest("base64");
  const zip = createHash("sha512").update(readFileSync(join(src,"app.zip"))).digest("base64");
  put(src,"latest-mac.yml",`version: 1.0.0\nfiles:\n  - url: app.dmg\n    sha512: ${hash}\n  - url: app.zip\n    sha512: ${zip}\npath: app.zip\nsha512: ${zip}\n`);
  feed(src,"app.AppImage","latest-linux.yml"); assert.equal(run().status,0);
});
