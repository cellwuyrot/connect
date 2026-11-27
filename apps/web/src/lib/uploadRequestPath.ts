import path from "node:path";

/** Запретить альтернативные записи /uploads до того, как запрос попадёт в Next static. */
export function unsafeUploadRequestPath(rawPath: string): boolean {
  let decoded = rawPath;
  // Повторное кодирование не должно обходить проверку на другом слое.
  for (let i = 0; i < 8; i++) {
    let next: string;
    try { next = decodeURIComponent(decoded); } catch { return true; }
    const canonical = path.posix.normalize(next.replace(/\\/g, "/"));
    if ((canonical === "/uploads" || canonical.startsWith("/uploads/")) && canonical !== rawPath) return true;
    if (next === decoded) return false;
    decoded = next;
  }
  // Неизвестная глубина кодирования: не передавать её статической раздаче.
  return decoded.includes("%");
}
