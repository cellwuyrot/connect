"use client";

import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";
import Spinner from "@/components/ui/Spinner";
import BackButton from "@/components/ui/BackButton";
import SystemStatsPanel from "@/components/admin/SystemStatsPanel";

type Category = "users" | "system";
const categories: { id: Category; title: string }[] = [
  { id: "users", title: "Пользователи" },
  { id: "system", title: "Сервисы и система" },
];
const groups: Record<Category, { title: string; description: string; href: string }[]> = {
  users: [
    { title: "Пользователи", description: "Управление, баны и роли", href: "/admin/users" },
    { title: "Обращения", description: "Обратная связь пользователей", href: "/admin/feedback" },
    { title: "Рассылка", description: "Уведомления пользователям", href: "/admin/broadcast" },
  ],
  system: [
    { title: "MAIN", description: "Закрытый штаб координации сообществ", href: "/admin/main" },
    { title: "Мониторинг проектов", description: "Состояние и ресурсы", href: "/admin/monitor" },
    { title: "Настройки ограничений", description: "Правила регистрации", href: "/admin/restrictions" },
    { title: "Логи", description: "Журнал действий", href: "/admin/logs" },
    { title: "Сборки", description: "Клиентские приложения и журнал сборок", href: "/admin/builds" },
    { title: "Серверы", description: "Серверные узлы и агенты", href: "/admin/servers" },
    { title: "Email и обработка данных", description: "Почтовые ящики и сообщения", href: "/admin/mail" },
  ],
};

export default function AdminPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [active, setActive] = useState<Category>("users");
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => {
    if (status === "authenticated" && session?.user?.role !== "ADMIN") router.push("/connect");
  }, [session, status, router]);
  if (status === "loading") return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>;
  if (session?.user?.role !== "ADMIN") return null;
  const title = categories.find((category) => category.id === active)?.title;
  return (
    <div className="min-h-screen bg-neutral-50 px-4 pb-12 pt-8 dark:bg-neutral-950 max-md:px-3">
      <div className="mx-auto max-w-5xl md:flex md:gap-6">
        <aside className={`md:w-64 md:flex-shrink-0 ${mobileOpen ? "hidden md:block" : "block"}`}>
          <div className="md:sticky md:top-8">
            <div className="mb-4 flex items-center gap-3 px-1">
              <BackButton fallback="/connect" className="text-neutral-500" aria-label="Назад в TZ Connect">←</BackButton>
              <h1 className="text-xl font-bold text-neutral-900 dark:text-white">Админ-панель</h1>
            </div>
            <nav aria-label="Разделы админ-панели" className="space-y-1">
              {categories.map((category) => <button key={category.id} onClick={() => { setActive(category.id); setMobileOpen(true); }} aria-current={active === category.id ? "page" : undefined} className={`block w-full rounded-xl px-3 py-2 text-left text-sm ${active === category.id ? "bg-violet-500/10 text-violet-700 dark:text-cyan-300" : "text-neutral-600 dark:text-gray-300"}`}>{category.title}</button>)}
            </nav>
          </div>
        </aside>
        <main className={`min-w-0 flex-1 ${mobileOpen ? "block" : "hidden md:block"}`}>
          <button onClick={() => setMobileOpen(false)} className="mb-4 text-sm text-neutral-600 dark:text-gray-300 md:hidden">← {title}</button>
          <div className="space-y-6">
            {active === "system" && <SystemStatsPanel />}
            <div className="space-y-2.5">
              {groups[active].map((item) => <Link key={item.href} href={item.href} className="group flex items-center justify-between rounded-xl border border-neutral-200 bg-white px-4 py-3.5 hover:border-violet-400/60 dark:border-white/10 dark:bg-neutral-900"><span><span className="block text-sm font-semibold text-neutral-900 dark:text-white">{item.title}</span><span className="block text-xs text-neutral-500 dark:text-gray-400">{item.description}</span></span><span aria-hidden="true" className="text-neutral-400">›</span></Link>)}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
