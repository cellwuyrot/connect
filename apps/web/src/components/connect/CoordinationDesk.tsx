"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import type { CoordinationStatus, CoordinationAction } from "@prisma/client";

const statuses: Record<CoordinationStatus, string> = {
  DRAFT: "Черновик", SENT: "Ожидает ответа", ACKNOWLEDGED: "Принято сообществом", CLOSED: "Закрыто", WITHDRAWN: "Отозвано",
};
const actions: Record<CoordinationAction, string> = {
  CREATED: "Создано", EDITED: "Черновик изменён", SENT: "Передано", ACKNOWLEDGED: "Принято", CLOSED: "Закрыто", WITHDRAWN: "Отозвано",
};
const style = {
  panel: "space-y-3 rounded-xl border border-neutral-300 p-4 dark:border-neutral-700",
  input: "mt-1 block w-full rounded-md border border-neutral-400 bg-transparent px-3 py-2 dark:border-neutral-600",
  button: "rounded-md border border-neutral-400 px-3 py-1.5 text-sm hover:bg-neutral-500/15 disabled:opacity-50 dark:border-neutral-600",
  link: "text-sm underline underline-offset-4",
};

type Item = {
  id: string; title: string; brief: string; response: string | null; status: CoordinationStatus; revision: number; sentAt: string | null;
  groupId?: string | null; groupLabel?: string; internalNote?: string;
  events?: { actorId: string; action: CoordinationAction; createdAt: string; revision: number }[];
};
type Group = { id: string; name: string };

type Draft = { title: string; brief: string; internalNote: string };
const emptyDraft: Draft = { title: "", brief: "", internalNote: "" };

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...options, cache: "no-store" });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || "Не удалось выполнить запрос");
  return data;
}

function DraftForm({ initial, disabled, submit, cancel }: { initial: Draft; disabled: boolean; submit: (data: Draft) => void; cancel?: () => void }) {
  const [draft, setDraft] = useState(initial);
  return <form className="space-y-3" onSubmit={e => { e.preventDefault(); submit(draft); }}>
    <label className="block">Тема<input className={style.input} required maxLength={120} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
    <label className="block">Поручение для руководства сообщества<textarea className={style.input} required maxLength={4000} rows={4} value={draft.brief} onChange={e => setDraft({ ...draft, brief: e.target.value })} /></label>
    <label className="block">Внутренняя заметка · только MAIN<textarea className={style.input} maxLength={4000} rows={3} value={draft.internalNote} onChange={e => setDraft({ ...draft, internalNote: e.target.value })} /></label>
    <div className="flex flex-wrap gap-2">
      <button className={style.button} disabled={disabled}>Сохранить черновик</button>
      {cancel && <button className={style.button} type="button" onClick={cancel}>Отмена</button>}
    </div>
  </form>;
}

export default function CoordinationDesk({ groupId }: { groupId?: string }) {
  const project = !groupId;
  const endpoint = groupId ? `/api/groups/${encodeURIComponent(groupId)}/coordination` : "/api/admin/main";
  const [items, setItems] = useState<Item[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [error, setError] = useState("");
  const [groups, setGroups] = useState<Group[]>([]);
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState(false);
  const [editId, setEditId] = useState("");
  const [formVersion, setFormVersion] = useState(0);
  const [responses, setResponses] = useState<Record<string, string>>({});

  const load = useCallback(async (before?: string) => {
    setLoading(true);
    try {
      const page = await request<{ items: Item[]; next: string | null }>(`${endpoint}${before ? `?before=${encodeURIComponent(before)}` : ""}`);
      setAllowed(true);
      setItems(current => before ? [...current, ...page.items.filter(item => !current.some(previous => previous.id === item.id))] : page.items);
      setNext(page.next);
    } catch (err) {
      setAllowed(false);
      setItems([]);
      setNext(null);
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => { void load(); }, [load]);

  async function search(e: FormEvent) {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      const result = await request<{ groups: Group[] }>(`${endpoint}?groups=${encodeURIComponent(query)}`);
      setGroups(result.groups); setSelected(""); setSearched(true);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function save(method: "POST" | "PATCH", body: Record<string, unknown>) {
    setError(""); setBusy(true);
    try {
      await request(endpoint, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      setEditId("");
      if (method === "POST") setFormVersion(n => n + 1);
      setResponses({});
      await load();
    } catch (err) { setError((err as Error).message); await load(); }
    finally { setBusy(false); }
  }

  function act(item: Item, action: CoordinationAction, fields: Record<string, unknown> = {}) {
    if (action === "SENT" && !window.confirm("Передать тему и поручение руководству выбранного сообщества? Внутренняя заметка не передаётся.")) return;
    if (action === "WITHDRAWN" && !window.confirm("Отозвать поручение? Оно исчезнет из раздела сообщества, но уже просмотренное отозвать нельзя.")) return;
    void save("PATCH", { id: item.id, revision: item.revision, action, ...fields });
  }

  return <main className="mx-auto max-w-4xl space-y-5 px-4 py-8">
    <Link className={style.link} href={project ? "/admin" : "/connect"}>← {project ? "Администрирование" : "Мессенджер"}</Link>
    <header>
      <h1 className="text-3xl font-semibold">{project ? "MAIN" : "Поручения проекта"}</h1>
      <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">{project ? "Закрытый штаб администраторов проекта. Создайте черновик, передайте поручение руководству одного сообщества, дождитесь подтверждения и закройте его." : "Здесь руководство сообщества видит только поручения, переданные этому сообществу. Принятие подтверждает получение, а не выполнение."}</p>
    </header>
    {error && <p role="alert" className="rounded-md border border-red-500 p-3">{error}</p>}
    <button className={style.button} disabled={busy || loading} onClick={() => { setError(""); void load(); }}>Обновить список</button>
    {project && allowed && <section className={style.panel}>
      <h2 className="text-lg font-semibold">Новое поручение</h2>
      <form className="flex flex-wrap items-end gap-2" onSubmit={search}>
        <label className="min-w-52 flex-1">Сообщество по названию или ID<input type="search" className={style.input} value={query} maxLength={100} onChange={e => setQuery(e.target.value)} /></label>
        <button className={style.button} disabled={busy}>Найти</button>
      </form>
      {groups.length > 0 && <label className="block">Выберите адресата из результатов
        <select className={style.input} value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">— Сообщество —</option>
          {groups.map(g => <option key={g.id} value={g.id}>{g.name} · {g.id}</option>)}
        </select>
      </label>}
      {searched && groups.length === 0 && <p>Сообщества не найдены.</p>}
      {selected && <DraftForm key={formVersion} initial={emptyDraft} disabled={busy} submit={draft => void save("POST", { ...draft, groupId: selected })} />}
    </section>}
    {loading && <p role="status">Загрузка…</p>}
    {!loading && allowed && items.length === 0 && <p>Поручений пока нет.</p>}
    {items.map(item => <article key={item.id} className={style.panel}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="break-all text-lg font-semibold">{item.title}</h2><span className="text-sm font-medium">{statuses[item.status]}</span>
      </div>
      {project && <p className="text-sm">Сообщество: {item.groupLabel}{!item.groupId ? " (удалено)" : ` · ${item.groupId}`}</p>}
      <p className="whitespace-pre-wrap break-words">{item.brief}</p>
      {item.sentAt && <p className="text-sm">Передано: {new Date(item.sentAt).toLocaleString("ru-RU")}</p>}
      {item.internalNote && <p className="whitespace-pre-wrap break-words border-l-2 border-neutral-400 pl-3"><strong>Внутренняя заметка:</strong> {item.internalNote}</p>}
      {item.response && <p className="whitespace-pre-wrap break-words"><strong>Ответ сообщества:</strong> {item.response}</p>}
      {project && item.events && <details className="text-sm"><summary className="cursor-pointer">Журнал · последние события</summary>
        <ul className="ml-4 mt-2 list-disc">{item.events.map(event => <li key={event.revision}>{actions[event.action]} · {new Date(event.createdAt).toLocaleString("ru-RU")} · ID автора: {event.actorId}</li>)}</ul>
      </details>}
      {project && item.status === "DRAFT" && editId === item.id && <DraftForm key={`${item.id}:${item.revision}`} initial={{ title: item.title, brief: item.brief, internalNote: item.internalNote ?? "" }} disabled={busy} cancel={() => setEditId("")} submit={draft => act(item, "EDITED", draft)} />}
      {project && <div className="flex flex-wrap gap-2">
        {item.status === "DRAFT" && editId !== item.id && <button className={style.button} disabled={busy} onClick={() => setEditId(item.id)}>Изменить черновик</button>}
        {item.status === "DRAFT" && item.groupId && <button className={style.button} disabled={busy || editId === item.id} onClick={() => act(item, "SENT")}>Передать</button>}
        {item.status === "ACKNOWLEDGED" && <button className={style.button} disabled={busy} onClick={() => act(item, "CLOSED")}>Закрыть</button>}
        {(["DRAFT", "SENT", "ACKNOWLEDGED"] as const).some(status => status === item.status) && <button className={style.button} disabled={busy} onClick={() => act(item, "WITHDRAWN")}>Отозвать</button>}
      </div>}
      {!project && item.status === "SENT" && <form onSubmit={e => { e.preventDefault(); act(item, "ACKNOWLEDGED", { response: responses[item.id] ?? "" }); }}>
        <label className="block">Ответ (необязательно)<textarea className={style.input} maxLength={2000} rows={2} value={responses[item.id] ?? ""} onChange={e => setResponses({ ...responses, [item.id]: e.target.value })} /></label>
        <button className={`${style.button} mt-2`} disabled={busy}>Подтвердить получение</button>
      </form>}
    </article>)}
    {next && <button className={style.button} disabled={loading || busy} onClick={() => void load(next)}>Показать ещё</button>}
  </main>;
}
