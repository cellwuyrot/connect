"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type Item = { id: string; subject: string; body: string; status: string; createdAt: string; author: { id: string; name: string; username: string } };
export default function FeedbackInbox() {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  async function load(next?: string) {
    setLoading(true); setError("");
    try {
      const res = await fetch(`/api/feedback${next ? `?cursor=${encodeURIComponent(next)}` : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setItems(previous => next ? [...previous, ...data.items] : data.items);
      setCursor(data.nextCursor);
    } catch { setError("Не удалось загрузить обращения"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  async function act(item: Item, action: "chat" | "in-progress") {
    if (pending) return;
    setPending(item.id); setError(""); setNotice("");
    try {
      const res = await fetch(`/api/feedback/${encodeURIComponent(item.id)}/${action}`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) { setError(data?.error || "Не удалось выполнить действие"); return; }
      if (action === "chat") {
        // The server created/reused a PERSONAL conversation for this pair.
        router.push(`/connect?section=dm&conv=${encodeURIComponent(data.conversationId)}`);
      } else {
        setItems(previous => previous.map(entry => entry.id === item.id ? { ...entry, status: "IN_PROGRESS" } : entry));
        setNotice(data.changed ? "Пользователю отправлено уведомление: обращение в работе." : "Обращение уже в работе.");
      }
    } catch { setError("Нет соединения с сервером"); }
    finally { setPending(null); }
  }
  return <main className="mx-auto max-w-4xl p-6">
    <h1 className="text-2xl font-semibold">Обращения</h1>
    <p className="my-3 text-sm text-neutral-500">Автору можно ответить в личном чате или сообщить, что обращение в работе.</p>
    {error && <p role="alert" className="mb-3 text-red-500">{error}</p>}
    {notice && <p role="status" className="mb-3 text-green-600">{notice}</p>}
    {!loading && !items.length && !error && <p>Обращений пока нет.</p>}
    <div className="space-y-3">{items.map(item => <article key={item.id} className="rounded-xl border border-neutral-300 p-4 dark:border-neutral-700">
      <h2 className="font-semibold">{item.subject}</h2>
      <p className="text-sm text-neutral-500">{item.author.name} · @{item.author.username} · {new Date(item.createdAt).toLocaleString("ru-RU")} · {item.status === "IN_PROGRESS" ? "В работе" : "Новое"}</p>
      <p className="mt-2 whitespace-pre-wrap break-words">{item.body}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={!!pending} onClick={() => void act(item, "chat")} className="rounded-lg bg-violet-600 px-3 py-2 text-sm text-white disabled:opacity-40">Ответить в чате</button>
        <button type="button" disabled={!!pending || item.status !== "OPEN"} onClick={() => void act(item, "in-progress")} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40">Взять в работу</button>
      </div>
    </article>)}</div>
    {cursor && <button type="button" disabled={loading} onClick={() => void load(cursor)} className="mt-4 rounded-lg border px-4 py-2">Показать ещё</button>}
    {loading && <p role="status">Загрузка…</p>}
  </main>;
}
