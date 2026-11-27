/** Public origin is supplied at deployment, never inferred from Host headers. */
export function getPublicOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = (env.NEXTAUTH_URL || "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}
