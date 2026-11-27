"use client";

import { useCallback, useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import { confirmDialog } from "@/components/ui/ConfirmDialog";

const card = "rounded-xl border border-neutral-200 bg-white p-5 dark:border-white/10 dark:bg-white/[0.03] space-y-4";
const button = "min-h-[44px] rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium hover:bg-neutral-100 dark:border-white/20 dark:hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-50";
type Session = { id: string; userAgent: string | null; ip: string | null; lastUsed: string; current: boolean };

export default function SessionPanel() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/profile/sessions", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Не удалось загрузить сеансы. Попробуйте ещё раз.");
      const data = await response.json();
      if (!signal?.aborted) setSessions(data);
    } catch (e) {
      if (!signal?.aborted) setError(e instanceof Error ? e.message : "Не удалось загрузить сеансы");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  async function revoke(id?: string, current = false) {
    if (!(await confirmDialog({ title: "Завершить сеанс?", message: "Этот сеанс больше не сможет использовать ваш аккаунт.", confirmText: "Подтвердить", danger: true }))) return;
    setBusy(true); setError("");
    try {
      const endpoint = `/api/profile/sessions${id ? `?sessionId=${encodeURIComponent(id)}` : ""}`;
      const response = await fetch(endpoint, { method: "DELETE" });
      if (!response.ok) throw new Error("Не удалось завершить сеанс");
      if (current) await signOut({ callbackUrl: "/auth/signin" });
      else await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось завершить сеанс"); }
    finally { setBusy(false); }
  }
  return <section className={card}>
    <div><h2 className="text-xl font-semibold">Устройства и сеансы</h2>
      <p className="mt-2 text-sm text-neutral-600 dark:text-gray-400">Здесь можно просмотреть свои устройства и завершить сеансы.</p></div>
    {loading ? <p role="status">Загрузка…</p> : error ? <div role="alert"><p>{error}</p><button className={button} onClick={() => void load()}>Повторить</button></div> : <>
      <button disabled={busy} className={button} onClick={() => void revoke()}>Завершить другие сеансы</button>
      {sessions.map(row => <article key={row.id} className="border-t border-neutral-200 dark:border-white/10 pt-4 space-y-2">
        <h3 className="font-medium break-all">{row.current ? "Этот сеанс" : "Другой сеанс"}</h3>
        <p className="text-sm break-all text-neutral-600 dark:text-gray-400">{row.userAgent || "Неизвестное устройство"}</p>
        <p className="text-sm">{row.ip || "IP неизвестен"} · {new Date(row.lastUsed).toLocaleString("ru-RU")}</p>
        <button disabled={busy} className={button} onClick={() => void revoke(row.id, row.current)}>Завершить{row.current ? " и выйти" : ""}</button>
      </article>)}
    </>}
  </section>;
}
