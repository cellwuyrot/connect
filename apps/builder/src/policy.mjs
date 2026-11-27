// The privileged agent must not send its bearer token to an implicit or
// malformed endpoint, or follow an HTTP redirect to another endpoint.
export function builderOrigin(value) {
  if (typeof value !== "string" || !/^https:\/\/[^\s\\/?#@]+\/?$/i.test(value)) throw new Error("TRIOZ_MAIN_URL must be an explicit HTTPS origin");
  let url;
  try { url = new URL(value); } catch { throw new Error("TRIOZ_MAIN_URL must be an explicit HTTPS origin"); }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.pathname !== "/" || url.search || url.hash || url.port === "0" || value.replace(/\/$/, "").endsWith(":")) throw new Error("TRIOZ_MAIN_URL must be an explicit HTTPS origin");
  return url.origin;
}
