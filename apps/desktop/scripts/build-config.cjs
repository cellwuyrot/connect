"use strict";
// Build-time values are public addresses, not secrets. No domain is assumed.
function readHttpsUrl(value, name, originOnly) {
  if (typeof value !== "string" || !/^https:\/\/[^\s\\/?#@]+(?:\/[^\s\\?#]*)?$/i.test(value)) {
    throw new Error(`${name} must be an explicit HTTPS URL without credentials, query or fragment`);
  }
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} is not a valid HTTPS URL`); }
  const rawPath = value.slice(value.indexOf("//") + 2).replace(/^[^/]+/, "") || "/";
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.port === "0" ||
      value.replace(/\/$/, "").endsWith(":") || (originOnly && rawPath !== "/")) {
    throw new Error(`${name} must be ${originOnly ? "an HTTPS origin without a path" : "a valid HTTPS URL"}`);
  }
  if (!originOnly && rawPath.split("/").some(segment => {
    try { const s = decodeURIComponent(segment); return s === "." || s === ".." || s.includes("/") || s.includes("\\"); }
    catch { return true; }
  })) throw new Error(`${name} contains an unsafe path`);
  return originOnly ? url.origin : url.href.replace(/\/?$/, "/");
}
function getBuildConfig(env = process.env) {
  return {
    appOrigin: readHttpsUrl(env.TRIOZ_DESKTOP_APP_URL, "TRIOZ_DESKTOP_APP_URL", true),
    updateUrl: readHttpsUrl(env.TRIOZ_DESKTOP_UPDATE_URL, "TRIOZ_DESKTOP_UPDATE_URL", false),
  };
}
if (require.main === module) {
  try { getBuildConfig(); console.log("Desktop HTTPS addresses configured"); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { readHttpsUrl, getBuildConfig };
