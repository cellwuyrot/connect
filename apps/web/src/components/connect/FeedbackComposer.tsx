"use client";

import { useEffect, useRef, useState } from "react";

export default function FeedbackComposer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const formRef = useRef<HTMLFormElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const [viewport, setViewport] = useState<{ top: number; height: number } | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const requestKey = useRef<string | null>(null);
  const busy = useRef(false);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const updateViewport = () => {
      const visual = window.visualViewport;
      setViewport({ top: visual?.offsetTop ?? 0, height: visual?.height ?? window.innerHeight });
    };
    updateViewport();
    window.addEventListener("resize", updateViewport);
    window.visualViewport?.addEventListener("resize", updateViewport);
    window.visualViewport?.addEventListener("scroll", updateViewport);
    return () => {
      window.removeEventListener("resize", updateViewport);
      window.visualViewport?.removeEventListener("resize", updateViewport);
      window.visualViewport?.removeEventListener("scroll", updateViewport);
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!busy.current) onCloseRef.current();
      } else if (event.key === "Tab") {
        const controls = Array.from(formRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])') ?? []);
        if (!controls.length) { event.preventDefault(); return; }
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || !formRef.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !formRef.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", handleKey, true);
    return () => document.removeEventListener("keydown", handleKey, true);
  }, [open]);
  const edit = () => { requestKey.current = null; setError(""); setSent(false); };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy.current || !subject.trim() || !body.trim()) return;
    busy.current = true;
    setSending(true); setError(""); setSent(false);
    requestKey.current ??= crypto.randomUUID();
    try {
      const res = await fetch("/api/feedback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, body, requestKey: requestKey.current }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { setError(data?.error || "Не удалось отправить обращение"); return; }
      setSubject(""); setBody(""); requestKey.current = null; setSent(true);
    } catch { setError("Нет соединения с сервером. Попробуйте ещё раз."); }
    finally { busy.current = false; setSending(false); }
  };
  return open ? <div
    className="fixed left-0 right-0 z-[230] flex items-center justify-center overflow-hidden bg-black/55 px-4 py-[max(1rem,env(safe-area-inset-top,0px))]"
    style={{ top: viewport?.top ?? 0, height: viewport ? `${viewport.height}px` : "var(--tz-app-h, 100dvh)", paddingBottom: "max(1rem, env(safe-area-inset-bottom, 0px))" }}
    onMouseDown={() => { if (!sending) onClose(); }}
  >
      <form ref={formRef} role="dialog" aria-modal="true" aria-labelledby="feedback-title" className="max-h-full w-full max-w-md space-y-3 overflow-y-auto overscroll-contain rounded-2xl bg-white p-5 text-neutral-900 shadow-2xl dark:bg-neutral-900 dark:text-white" onMouseDown={e => e.stopPropagation()} onSubmit={submit}>
        <div className="flex items-center justify-between"><h2 id="feedback-title" className="font-semibold">Обратная связь</h2><button ref={closeRef} type="button" aria-label="Закрыть" disabled={sending} onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-500"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button></div>
        <label className="block text-sm">Тема<input required maxLength={120} value={subject} disabled={sending} onChange={e => { edit(); setSubject(e.target.value); }} className="mt-1 w-full rounded-xl border border-neutral-300 bg-transparent px-3 py-2" /></label>
        <label className="block text-sm">Сообщение<textarea required maxLength={4000} rows={6} value={body} disabled={sending} onChange={e => { edit(); setBody(e.target.value); }} className="mt-1 w-full rounded-xl border border-neutral-300 bg-transparent px-3 py-2" /></label>
        {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
        {sent && <p role="status" className="text-sm text-green-600">Обращение отправлено. Можно отправить новое.</p>}
        <div className="flex justify-end"><button type="submit" disabled={sending || !subject.trim() || !body.trim()} className="min-h-11 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{sending ? "Отправка…" : "Отправить"}</button></div>
      </form>
    </div> : null;
}
