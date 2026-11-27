/** No implicit server. Packaged clients accept HTTPS origins only; a local
 * HTTP loopback URL is permitted solely when explicitly running in dev. */
export function normalizeAppOrigin(value: unknown, allowLocalHttp = false): string | null {
  if (typeof value !== "string" || !/^(?:https?|HTTPS?):\/\/[^\s\\/?#@]+\/?$/.test(value)) return null;
  try {
    const u = new URL(value);
    if (!u.hostname || u.username || u.password || u.port === "0" || value.replace(/\/$/, "").endsWith(":")) return null;
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !(allowLocalHttp && u.protocol === "http:" && loopback)) return null;
    return u.origin;
  } catch { return null; }
}

/** Update feeds are explicit HTTPS URLs, not an implicit electron-updater feed. */
export function normalizeUpdateUrl(value: unknown): string | null {
  if (typeof value !== "string" || !/^https:\/\/[^\s\\/?#@]+(?:\/[^\s\\?#]*)?$/i.test(value)) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || !u.hostname || u.username || u.password || u.port === "0" || value.replace(/\/$/, "").endsWith(":")) return null;
    const rawPath = value.slice(value.indexOf("//") + 2).replace(/^[^/]+/, "") || "/";
    if (rawPath.split("/").some(segment => {
      try { const s = decodeURIComponent(segment); return s === "." || s === ".." || s.includes("/") || s.includes("\\"); }
      catch { return true; }
    })) return null;
    return u.href.replace(/\/?$/, "/");
  } catch { return null; }
}
