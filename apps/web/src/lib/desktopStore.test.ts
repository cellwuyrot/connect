import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desktopStoreDirs, listInstallerFiles, resolveInstallerPath } from "./desktopStore";

describe("desktop download store", () => {
  const old = process.env.DESKTOP_DOWNLOAD_DIR;
  const dir = mkdtempSync(join(tmpdir(), "tz-store-"));
  afterEach(() => { if (old === undefined) delete process.env.DESKTOP_DOWNLOAD_DIR; else process.env.DESKTOP_DOWNLOAD_DIR = old; rmSync(dir,{recursive:true,force:true}); });
  it("uses only the explicit store and refuses symlinks or traversal", async () => {
    const store=join(dir,"store"); mkdirSync(store); process.env.DESKTOP_DOWNLOAD_DIR=store;
    writeFileSync(join(store,"connect.apk"),"release");
    writeFileSync(join(dir,"other.exe"),"outside"); symlinkSync(join(dir,"other.exe"),join(store,"link.exe"));
    expect(desktopStoreDirs()).toEqual([store]);
    expect(await listInstallerFiles()).toEqual(["connect.apk"]);
    expect(resolveInstallerPath("connect.apk")).toBe(join(store,"connect.apk"));
    expect(resolveInstallerPath("link.exe")).toBeNull();
    expect(resolveInstallerPath("../other.exe")).toBeNull();
    process.env.DESKTOP_DOWNLOAD_DIR=join(dir,"missing");
    expect(await listInstallerFiles()).toEqual([]);
  });
});
