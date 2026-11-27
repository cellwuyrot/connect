/**
 * Пределы длины сообщения — одни и те же для клиента и сервера.
 *
 * Раньше предел был только в символах (4000) и жил тремя копиями: в маршруте
 * каналов, в маршруте личных сообщений и атрибутом maxLength у поля ввода ЛС.
 * В канале ограничения на вводе не было вовсе: человек писал длинный текст,
 * нажимал отправить и получал отказ сервера уже после того, как всё набрал.
 *
 * Считаем и слова, и символы. Слова — то, чем человек мерит длину («не больше
 * четырёх тысяч слов»), символы — то, чем мерит база и стоимость отрисовки:
 * вставленный код или сплошная строка без пробелов почти не содержат слов, но
 * весят много.
 *
 * Единый технический предел применяется и на клиенте, и на сервере.
 */

/** Единые технические пределы, подлежащие нагрузочной проверке. */
export const MESSAGE_WORDS = 4000;
export const MESSAGE_CHARS = 25_000;
export const ENCRYPTED_CHARS = 40_000;

/** С этого объёма сообщение показывается свёрнутым. */
export const COLLAPSE_WORDS = 1200;

/**
 * …и то же по символам: длинный кусок кода бывает «одним словом» на сотню
 * строк, а занимает экран целиком.
 */
export const COLLAPSE_CHARS = 6000;

export interface MessageLimits {
  words: number;
  chars: number;
  encryptedChars: number;
}

/** Единый технический предел для всех пользователей. */
export function messageLimits(): MessageLimits {
  return { words: MESSAGE_WORDS, chars: MESSAGE_CHARS, encryptedChars: ENCRYPTED_CHARS };
}

/** Слова считаем по разделителям — этого достаточно и для русского, и для кода. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export interface LengthCheckOptions {
  /** Текст уже зашифрован — считать только символы, слов в шифротексте нет. */
  encrypted?: boolean;
}

/**
 * Проверка перед отправкой. Возвращает готовое сообщение об ошибке или null.
 * Текст один и тот же на клиенте и на сервере, чтобы человек не получал два
 * разных объяснения одного отказа.
 */
export function messageLengthError(text: string, options: LengthCheckOptions = {}): string | null {
  const limits = messageLimits();
  const maxChars = options.encrypted ? limits.encryptedChars : limits.chars;

  if (text.length > maxChars) {
    return `Сообщение длиннее ${maxChars.toLocaleString("ru-RU")} знаков — разделите его на несколько.`;
  }
  if (!options.encrypted && countWords(text) > limits.words) {
    return `Сообщение длиннее ${limits.words.toLocaleString("ru-RU")} слов — разделите его на несколько.`;
  }
  return null;
}

/** Показывать ли сообщение свёрнутым. Порог общий: он про чтение, не про тариф. */
export function isLongMessage(text: string): boolean {
  return text.length > COLLAPSE_CHARS || countWords(text) > COLLAPSE_WORDS;
}
