"use client";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
export const SYSTEM_SECTIONS = [
  ["monitor", "Мониторинг проектов"],
  ["restrictions", "Настройки ограничений"],
  ["logs", "Логи редактора"],
  ["builds", "Сборки"],
  ["servers", "Серверы"],
  ["mail", "Email и обработка данных"],
] as const;
export function systemSection(path: string) {
  return SYSTEM_SECTIONS.find(
    ([key]) => path === `/admin/${key}` || path.startsWith(`/admin/${key}/`),
  );
}
/** Shared visual shell only. Each page keeps its existing role checks, forms and actions. */
export default function AdminSystemShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const sections = SYSTEM_SECTIONS;
  const path = usePathname() || "",
    router = useRouter(),
    section = systemSection(path);
  if (!section) return <>{children}</>;
  return (
    <div className="system-admin">
      <div className="system-admin-nav">
        <div className="flex min-w-0 items-center gap-3">
          <span className="system-admin-mark" aria-hidden="true">
            TZ
          </span>
          <div>
            <Link
              href="/admin"
              className="system-admin-back"
            >
              ← Администрирование
            </Link>
            <p>Сервисы и система</p>
          </div>
        </div>
        <label className="system-admin-section">
          <span className="sr-only">Раздел системы</span>
          <select
            aria-label="Раздел системы"
            value={section[0]}
            onChange={(e) => router.push(`/admin/${e.target.value}`)}
          >
            {sections.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="system-admin-content">{children}</div>
    </div>
  );
}
