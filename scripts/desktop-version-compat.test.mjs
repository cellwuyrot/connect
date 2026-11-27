import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { assertDesktopBuildNode } = require("../apps/desktop/scripts/check-build-node.cjs");
const desktop = require("../apps/desktop/package.json");
test("desktop build checks Node before packaging", () => {
  for (const version of ["20.19.0", "22.11.0", "invalid"]) assert.throws(() => assertDesktopBuildNode(version));
  for (const version of ["22.12.0", "24.0.0"]) assert.doesNotThrow(() => assertDesktopBuildNode(version));
});
test("native Electron target follows pinned Electron", () => {
  assert.match(desktop.devDependencies.electron, /^\d+\.\d+\.\d+$/);
  assert.ok(desktop.scripts["build:native"].includes(`--target=${desktop.devDependencies.electron}`));
});
