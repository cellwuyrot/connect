"use client";

import { useVoice } from "@/contexts/VoiceContext";

const reasonText: Record<string, string> = {
  declined: "Кто-то из участников отказал: запись не началась.",
  withdrawn: "Участник отозвал согласие: повтор остановлен.",
  expired: "За минуту не все участники ответили. Запись не началась.",
  "membership-changed": "Состав канала изменился. Запрос согласия сброшен.",
  replaced: "Запрос заменён другим участником.",
  "requester-cancelled": "Запрос отменён.",
  "channel-closed": "Голосовой канал закрыт.",
};

export default function VoiceReplayConsentBridge() {
  const voice = useVoice();
  const consent = voice.replayConsent;
  if (!voice.isConnected || !voice.channelId) return null;

  const canRequest = voice.replayEnabled &&
    (!consent || consent.status === "cancelled" || consent.status === "denied");

  return (
    <div className="fixed bottom-24 right-4 z-[130] w-[min(26rem,calc(100vw-2rem))] space-y-2">
      {canRequest && (
        <section
          className="rounded-2xl border border-amber-400/50 bg-neutral-950/95 p-4 text-white shadow-2xl backdrop-blur"
          aria-label="Запрос согласия на мгновенный повтор"
        >
          <p className="text-sm font-semibold">Мгновенный повтор выключен до согласия участников</p>
          <p className="mt-1 text-xs leading-relaxed text-neutral-300">
            Запрос уведомит всех в голосовом канале. После согласия каждого буфер
            локально на вашем устройстве будет захватывать ваш микрофон, голоса
            участников и звук/видео трансляций. Сохранённый файл останется у вас.
          </p>
          {consent?.status === "cancelled" || consent?.status === "denied" ? (
            <p role="status" className="mt-2 text-xs text-amber-300">
              {reasonText[consent.reason ?? ""] ?? "Согласие не получено; запись остановлена."}
            </p>
          ) : null}
          <button
            type="button"
            onClick={voice.requestReplayConsent}
            className="mt-3 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-black hover:bg-amber-400"
          >
            Запросить согласие
          </button>
        </section>
      )}

      {consent?.status === "pending" && consent.isRequester && (
        <section className="rounded-2xl border border-sky-400/50 bg-neutral-950/95 p-4 text-white shadow-2xl" role="status">
          <p className="text-sm font-semibold">Ожидаем согласия участников</p>
          <p className="mt-1 text-xs text-neutral-300">
            Ответили: {consent.approved ?? 0} из {consent.required ?? 0}. Буфер пока не записывает.
          </p>
          <button
            type="button"
            onClick={voice.cancelReplayConsent}
            className="mt-3 rounded-lg border border-white/20 px-3 py-1.5 text-xs hover:bg-white/10"
          >
            Отменить запрос
          </button>
        </section>
      )}

      {consent?.status === "pending" && !consent.isRequester && (
        <section
          className="rounded-2xl border border-violet-400/60 bg-neutral-950/95 p-4 text-white shadow-2xl"
          role="dialog"
          aria-label="Запрос согласия на запись голоса"
          aria-live="polite"
        >
          <p className="text-sm font-semibold">
            {consent.requesterName ?? "Участник"} запрашивает согласие на мгновенный повтор
          </p>
          <p className="mt-1 text-xs leading-relaxed text-neutral-300">
            При согласии на его устройстве будет локально записываться ваш голос,
            голоса других участников и звук/видео трансляций. Ничего не отправляется
            на сервер. Согласие можно отозвать в любой момент — запись остановится.
          </p>
          {consent.responded ? (
            <>
              <p className="mt-2 text-xs text-sky-300">Ответ принят. Ожидаем остальных участников; запись ещё не началась.</p>
              <button
                type="button"
                onClick={voice.cancelReplayConsent}
                className="mt-3 rounded-lg border border-white/20 px-3 py-1.5 text-xs hover:bg-white/10"
              >
                Отозвать согласие
              </button>
            </>
          ) : (
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => voice.respondReplayConsent(true)}
                className="rounded-lg bg-violet-500 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-400"
              >
                Согласен
              </button>
              <button
                type="button"
                onClick={() => voice.respondReplayConsent(false)}
                className="rounded-lg border border-white/20 px-3 py-2 text-sm hover:bg-white/10"
              >
                Отказать
              </button>
            </div>
          )}
        </section>
      )}

      {consent?.status === "active" && (
        <section className="rounded-2xl border border-emerald-400/50 bg-neutral-950/95 p-4 text-white shadow-2xl" role="status">
          <p className="text-sm font-semibold">
            {consent.isRequester ? "Мгновенный повтор активен" : "Согласие на мгновенный повтор активно"}
          </p>
          <p className="mt-1 text-xs text-neutral-300">
            {consent.isRequester
              ? "Все участники согласились. Буфер работает локально на этом устройстве."
              : `${consent.requesterName ?? "Участник"} записывает буфер локально на своём устройстве.`}
          </p>
          <button
            type="button"
            onClick={voice.cancelReplayConsent}
            className="mt-3 rounded-lg border border-white/20 px-3 py-1.5 text-xs hover:bg-white/10"
          >
            {consent.isRequester ? "Остановить повтор" : "Отозвать согласие"}
          </button>
        </section>
      )}
    </div>
  );
}