"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import DesktopDownload from "@/components/DesktopDownload";
import CosmicBackground from "@/components/about/CosmicBackground";
import { LEGAL_DEFAULTS, LEGAL_SECTIONS, legalKeys } from "@/lib/legal";

export default function AboutPage() {
  return (
    <div className="relative min-h-screen overflow-x-hidden text-neutral-900 dark:text-white">
      <CosmicBackground />
      <main className="relative z-10 mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <Link href="/" className="inline-flex min-h-[44px] items-center text-sm underline">Назад в мессенджер</Link>
        <h1 className="mt-8 text-4xl font-display font-bold">TZ.Connect</h1>
        <div id="download"><DesktopDownload /></div>
        <LegalSection />
      </main>
    </div>
  );
}

/* ─────────────────────────── Legal (unchanged behaviour) ─────────────────────────── */


function LegalSection() {
  const [open, setOpen] = useState(false);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  /* FIX-LEGAL: действующая редакция приходит из админки (Админ → Контент
     сайта → Правовая информация). Значения из lib/legal.ts — резерв: пока
     администратор ничего не менял (или запрос не дошёл), страница
     показывает ту же редакцию, что и раньше, а не пустые блоки. */
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    fetch("/api/site-content")
      .then((r) => (r.ok ? r.json() : {}))
      .then((data: Record<string, string>) => {
        if (alive && data && typeof data === "object") setOverrides(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const pick = (key: string, def: string) => {
    const v = overrides[key];
    return v && v.trim() ? v : def;
  };
  const legalSections = LEGAL_SECTIONS.map((s, i) => ({
    title: pick(legalKeys.sectionTitle(i), s.title),
    content: pick(legalKeys.sectionContent(i), s.content),
  }));

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 1 }}
      className="mt-20"
    >
      {/* Divider */}
      <div className="mb-8 flex items-center gap-4">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-neutral-300 dark:via-white/10 to-transparent" />
        <span className="text-xs font-medium uppercase tracking-widest text-neutral-400 dark:text-gray-600">Юридическая информация</span>
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-neutral-300 dark:via-white/10 to-transparent" />
      </div>

      {/* Toggle button */}
      <button
        onClick={() => setOpen(!open)}
        className="group relative w-full overflow-hidden rounded-2xl border border-neutral-200/80 dark:border-white/[0.07] bg-white/70 dark:bg-white/[0.03] backdrop-blur-xl transition-all duration-300 hover:border-neutral-300 dark:hover:border-white/[0.13] hover:shadow-lg dark:hover:shadow-none"
      >
        <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-neutral-400 dark:bg-gray-500 opacity-30 transition-opacity group-hover:opacity-60" />
        <div className="flex items-center justify-between p-5 pl-7">
          <div className="flex items-center gap-3">
            <svg className="h-5 w-5 text-neutral-500 dark:text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            <div className="text-left">
              <div className="text-sm font-semibold text-neutral-800 dark:text-white">{pick(legalKeys.heading, LEGAL_DEFAULTS.heading)}</div>
              <div className="mt-0.5 text-xs text-neutral-400 dark:text-gray-500">{pick(legalKeys.subheading, LEGAL_DEFAULTS.subheading)}</div>
            </div>
          </div>
          <motion.svg
            animate={{ rotate: open ? 180 : 0 }}
            transition={{ duration: 0.3 }}
            className="h-5 w-5 flex-shrink-0 text-neutral-400 dark:text-gray-500"
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </motion.svg>
        </div>
      </button>

      {/* Expandable content */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.4, ease: [0.25, 0.1, 0.25, 1] }}
            className="overflow-hidden"
          >
            <div className="mt-3 rounded-2xl border border-neutral-200/80 dark:border-white/[0.07] bg-white/70 dark:bg-white/[0.02] backdrop-blur-xl p-6 md:p-8">
              {/* Preamble */}
              <p className="mb-6 text-sm leading-relaxed text-neutral-600 dark:text-gray-400">
                {overrides[legalKeys.preamble]?.trim() ? (
                  <span className="whitespace-pre-line">{overrides[legalKeys.preamble]}</span>
                ) : (
                  <>
                Настоящий документ представляет собой официальное публичное предложение (публичную оферту) проекта TRIOZ, доступного в сети Интернет по адресу{" "}
                <a href="https://trioz.ru" className="text-accent hover:underline">trioz.ru</a>,
                адресованное любому физическому лицу, индивидуальному предпринимателю или юридическому лицу (далее — «Пользователь»).
                В соответствии с пунктом 2 статьи 437 ГК РФ, принятие условий и использование Платформы является акцептом данной оферты.
              </>
                )}
              </p>

              {/* Accordion sections */}
              <div className="space-y-2">
                {legalSections.map((s, i) => (
                  <div key={i} className="overflow-hidden rounded-xl border border-neutral-100 dark:border-white/[0.05]">
                    <button
                      onClick={() => setExpandedIdx(expandedIdx === i ? null : i)}
                      className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-neutral-50 dark:hover:bg-white/[0.02]"
                    >
                      <span className="text-sm font-medium text-neutral-700 dark:text-gray-300">{s.title}</span>
                      <motion.svg
                        animate={{ rotate: expandedIdx === i ? 180 : 0 }}
                        transition={{ duration: 0.2 }}
                        className="h-4 w-4 flex-shrink-0 text-neutral-400 dark:text-gray-600"
                        fill="none" stroke="currentColor" viewBox="0 0 24 24"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </motion.svg>
                    </button>
                    <AnimatePresence>
                      {expandedIdx === i && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.3 }}
                          className="overflow-hidden"
                        >
                          <div className="whitespace-pre-line px-4 pb-4 text-sm leading-relaxed text-neutral-500 dark:text-gray-400">
                            {s.content}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                ))}
              </div>

              {/* Contact footer */}
              <div className="mt-6 flex flex-col items-start justify-between gap-3 border-t border-neutral-100 dark:border-white/[0.05] pt-5 sm:flex-row sm:items-center">
                <div className="text-xs text-neutral-400 dark:text-gray-600">
                  Для юридических запросов:{" "}
                  <a href="mailto:legal@trioz.ru" className="text-accent hover:underline">legal@trioz.ru</a>
                </div>
                <div className="text-xs text-neutral-400 dark:text-gray-600">
                  trioz.ru — Юридическая документация
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
