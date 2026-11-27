"use strict";
require("./scripts/check-build-node.cjs").assertDesktopBuildNode();
const { getBuildConfig } = require("./scripts/build-config.cjs");
const { openSync, readSync, closeSync } = require("node:fs");
const path = require("node:path");
function verifyNativeAddon(context) {
  if (context.electronPlatformName !== "win32") return;
  const addon = path.join(__dirname, "build/Release/wasapi_capture.node");
  let descriptor;
  try {
    descriptor = openSync(addon, "r");
    const header = Buffer.alloc(2);
    if (readSync(descriptor, header, 0, 2, 0) !== 2 || header.toString("ascii") !== "MZ") throw new Error();
  } catch {
    throw new Error("Windows packaging requires a Windows-built WASAPI native addon; a Linux/macOS stub cannot be published");
  } finally { if (descriptor !== undefined) closeSync(descriptor); }
}
// Loaded for every standard electron-builder invocation, including direct CLI.
// Failure occurs before packaging when either new-project URL is missing.
module.exports = () => {
  const { appOrigin, updateUrl } = getBuildConfig();
  const config = {
    extends: "./electron-builder.base.yml",
    beforePack: verifyNativeAddon,
    extraMetadata: { desktopAppOrigin: appOrigin, desktopUpdateUrl: updateUrl },
    nsisWeb: { appPackageUrl: updateUrl },
    publish: [{ provider: "generic", url: updateUrl }],
  };
  if (process.env.TRIOZ_DESKTOP_MAINTAINER) config.linux = { maintainer: process.env.TRIOZ_DESKTOP_MAINTAINER };
  return config;
};
