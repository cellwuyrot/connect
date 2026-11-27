"use strict";
// Electron and the desktop builder/rebuild tooling require >=22.12.
function assertDesktopBuildNode(version = process.versions.node) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  const major = Number(match?.[1]), minor = Number(match?.[2]);
  if (!match || major < 22 || (major === 22 && minor < 12)) {
    throw new Error(`Desktop builds require Node.js >=22.12.0 (found ${version})`);
  }
}
if (require.main === module) {
  try { assertDesktopBuildNode(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { assertDesktopBuildNode };
