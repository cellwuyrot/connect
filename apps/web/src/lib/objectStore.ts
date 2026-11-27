/**
 * STORAGE-PRIORITY: разговор с объектным хранилищем узла.
 *
 * Минимальный клиент S3-совместимого хранилища: положить, забрать, удалить,
 * спросить размер. Ровно четыре действия — больше от узла ничего не нужно.
 *
 * Почему без готовой библиотеки. Официальный набор пакетов для этого протокола
 * тянет за собой несколько десятков зависимостей ради вещей, которых здесь нет:
 * составная загрузка, потоковая подпись, ускорение передачи, обход регионов.
 * Нам нужен один запрос с подписью — а это сорок строк на стандартной криптографии
 * и fetch. Меньше кода, который надо обновлять из-за чужих уязвимостей.
 *
 * Адресация путём (`https://узел/корзина/ключ`), а не поддоменом: у собственной
 * машины обычно один сертификат на имя, и поддомены под каждую корзину означали
 * бы отдельный сертификат и отдельную запись в DNS на ровном месте.
 *
 * Ошибки здесь НЕ глушатся: вызывающий обязан знать, что файл не лёг. Решение
 * «оставить на главном сервере» принимается выше (uploadOffload.ts), и принять
 * его можно, только увидев ошибку.
 */

import { createHash, createHmac } from "crypto";
import { DOMParser, type Element as XmlElement } from "@xmldom/xmldom";

export interface StorageTarget {
  endpoint: string;
  bucket: string;
  region: string;
  keyId: string;
  secret: string;
}

const ALGORITHM = "AWS4-HMAC-SHA256";
const SERVICE = "s3";
/** Дольше ждать нечего: узел либо рядом, либо его нет. */
const DEFAULT_TIMEOUT_MS = 20_000;

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

/**
 * Кодирование по правилам подписи, а не по правилам ссылок.
 *
 * `encodeURIComponent` оставляет `!'()*` как есть, а подпись требует их
 * закодированными — иначе хранилище посчитает подпись по другой строке и вернёт
 * отказ. Ловится это только на файлах со скобками в имени, поэтому лучше сразу.
 */
function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Путь в ссылке: слэши между сегментами остаются слэшами. */
function encodeKeyPath(key: string): string {
  return key.split("/").map(uriEncode).join("/");
}

/** Время в двух видах, как того требует подпись: 20260101T120000Z и 20260101. */
export function amzDates(now: Date): { amzDate: string; dateStamp: string } {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

export interface SignedRequest {
  url: string;
  headers: Record<string, string>;
}

/**
 * Подписанный запрос к объекту.
 *
 * Отделено от отправки намеренно: подпись — это чистое преобразование, и
 * проверять её нужно сравнением строк, а не попаданием в живое хранилище.
 */
export function signObjectRequest(params: {
  target: StorageTarget;
  method: "GET" | "PUT" | "DELETE" | "HEAD";
  key: string;
  payload?: Buffer;
  extraHeaders?: Record<string, string>;
  query?: Record<string, string>;
  now?: Date;
}): SignedRequest {
  const { target, method, key } = params;
  const now = params.now ?? new Date();
  const { amzDate, dateStamp } = amzDates(now);

  const base = new URL(target.endpoint);
  const basePath = base.pathname.replace(/\/+$/, "");
  const canonicalUri = `${basePath}/${uriEncode(target.bucket)}/${encodeKeyPath(key)}`;
  const canonicalQuery = Object.entries(params.query ?? {}).map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)
    .map(([k, v]) => `${k}=${v}`).join("&");
  const url = `${base.origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ""}`;

  /* Тело подписывается целиком. Для чтения и удаления тела нет — тогда
     подписывается хеш пустой строки, это часть протокола, а не заглушка. */
  const payloadHash = sha256Hex(params.payload ?? "");

  const headers: Record<string, string> = {
    host: base.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...Object.fromEntries(Object.entries(params.extraHeaders ?? {}).map(([k, v]) => [k.toLowerCase(), v])),
  };

  const sortedNames = Object.keys(headers).sort();
  const canonicalHeaders = sortedNames.map((name) => `${name}:${headers[name]!.trim()}\n`).join("");
  const signedHeaders = sortedNames.join(";");

  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/${target.region}/${SERVICE}/aws4_request`;
  const stringToSign = [ALGORITHM, amzDate, scope, sha256Hex(canonicalRequest)].join("\n");

  const signingKey = hmac(hmac(hmac(hmac(`AWS4${target.secret}`, dateStamp), target.region), SERVICE), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");

  return {
    url,
    headers: {
      ...headers,
      Authorization: `${ALGORITHM} Credential=${target.keyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

export class ObjectStoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ObjectStoreError";
  }
}

async function send(signed: SignedRequest, method: string, body?: Buffer, timeoutMs = DEFAULT_TIMEOUT_MS) {
  /* Собственный срок ожидания: без него зависший узел держал бы запрос
     человека столько, сколько решит операционная система. */
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(signed.url, {
      method,
      headers: signed.headers,
      body: body as unknown as BodyInit | undefined,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Положить объект. Возвращает управление только после подтверждения узла. */
export async function putObject(
  target: StorageTarget,
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  const signed = signObjectRequest({
    target,
    method: "PUT",
    key,
    payload: body,
    extraHeaders: { "content-type": contentType, "content-length": String(body.length) },
  });
  const res = await send(signed, "PUT", body);
  if (!res.ok) {
    throw new ObjectStoreError(`запись в хранилище отклонена (${res.status})`, res.status);
  }
}

/**
 * Забрать объект.
 *
 * `range` — заголовок HTTP как есть, строкой, без разбора. Разбирать его здесь
 * было бы лишней работой с шансом ошибиться: форма «последние N байт» требует
 * знать размер, а хранилище его знает и так. Пересылаем дословно и возвращаем
 * ответ вместе с его 206 и Content-Range — перемотка внутри голосового
 * сообщения работает с узла ровно так же, как с диска.
 */
export async function getObject(target: StorageTarget, key: string, range?: string): Promise<Response> {
  const signed = signObjectRequest({
    target,
    method: "GET",
    key,
    extraHeaders: range ? { range } : undefined,
  });
  const res = await send(signed, "GET");
  if (!res.ok && res.status !== 206) {
    throw new ObjectStoreError(`чтение из хранилища не удалось (${res.status})`, res.status);
  }
  return res;
}

/** Размер объекта или null, если его там нет. */
export async function headObject(target: StorageTarget, key: string): Promise<number | null> {
  const signed = signObjectRequest({ target, method: "HEAD", key });
  const res = await send(signed, "HEAD");
  if (res.status === 404) return null;
  if (!res.ok) throw new ObjectStoreError(`опрос хранилища не удался (${res.status})`, res.status);
  const length = res.headers.get("content-length");
  if (length === null || !/^\d+$/.test(length) || !Number.isSafeInteger(Number(length))) {
    throw new ObjectStoreError("хранилище не сообщило корректный размер объекта", res.status);
  }
  return Number(length);
}

/** Удалить объект. Отсутствие объекта ошибкой не считается. */
export async function deleteObject(target: StorageTarget, key: string): Promise<void> {
  const signed = signObjectRequest({ target, method: "DELETE", key });
  const res = await send(signed, "DELETE");
  if (!res.ok && res.status !== 404) {
    throw new ObjectStoreError(`удаление из хранилища не удалось (${res.status})`, res.status);
  }
}

/** Страница текущих объектов, только для инвентаря; версии и delete markers не входят. */
export async function listObjects(target: StorageTarget, continuation?: string, limit = 200): Promise<{ keys: string[]; next: string | null }> {
  if (continuation && (continuation.length > 4096 || /[\x00-\x1f]/.test(continuation))) throw new Error("недопустимый курсор хранилища");
  const query: Record<string, string> = { "list-type": "2", "max-keys": String(Math.max(1, Math.min(200, Math.floor(limit)))), "encoding-type": "url" };
  if (continuation) query["continuation-token"] = continuation;
  const res = await send(signObjectRequest({ target, method: "GET", key: "", query }), "GET");
  if (!res.ok) throw new ObjectStoreError(`инвентаризация хранилища отклонена (${res.status})`, res.status);
  // Лимитируем тело до разбора; заголовку Content-Length доверять нельзя.
  if (!res.body) throw new Error("пустой ответ хранилища");
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = []; let total = 0; let expired = false;
  const timer = setTimeout(() => { expired = true; void reader.cancel().catch(() => undefined); }, DEFAULT_TIMEOUT_MS);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 2_000_000) { await reader.cancel(); throw new Error("слишком большой ответ хранилища"); }
      chunks.push(value);
    }
  } finally { clearTimeout(timer); reader.releaseLock(); }
  if (expired) throw new Error("тайм-аут чтения списка объектов");
  const xml = Buffer.concat(chunks).toString("utf8");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("недопустимый XML хранилища");
  let invalid = false;
  const doc = new DOMParser({ onError: () => { invalid = true; } }).parseFromString(xml, "application/xml");
  const root = doc.documentElement;
  if (invalid || root?.localName !== "ListBucketResult") throw new Error("некорректный XML хранилища");
  const direct = (el: XmlElement, name: string) => Array.from(el.childNodes).filter((n): n is XmlElement => n.nodeType === 1 && (n as XmlElement).localName === name);
  const entries = direct(root, "Contents");
  if (entries.length > 200) throw new Error("слишком много объектов в ответе");
  const keys = entries.map((entry) => {
    const fields = direct(entry, "Key");
    if (fields.length !== 1) throw new Error("ключ объекта не указан");
    const raw = fields[0]!.textContent ?? "";
    try { return decodeURIComponent(raw); } catch { throw new Error("некорректный ключ объекта"); }
  });
  const truncated = direct(root, "IsTruncated");
  if (truncated.length !== 1 || !["true", "false"].includes(truncated[0]!.textContent ?? "")) throw new Error("не указан признак продолжения");
  const tokens = direct(root, "NextContinuationToken");
  const next = truncated[0]!.textContent === "true" ? tokens[0]?.textContent || null : null;
  if (truncated[0]!.textContent === "true" && (!next || tokens.length !== 1 || next.length > 4096)) throw new Error("не указан курсор продолжения");
  return { keys, next };
}
