/** Environment-only mailbox and infrastructure SMTP configuration. */

import { getMailDomain, mailboxAddress } from "./projectMail";

export interface MailCreds {
  user: string;
  pass: string;
}

export interface ImapConfig {
  host: string;
  port: number;
  secure: boolean;
  rejectUnauthorized: boolean;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  rejectUnauthorized: boolean;
}

type Env = Record<string, string | undefined>;

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return value === "true" || value === "1";
}

/**
 * Разобрать MAIL_ACCOUNTS. Битый JSON не должен ронять весь модуль — почта
 * не стоит того, чтобы из-за опечатки в env упала вся админка.
 */
export function parseAccounts(env: Env = process.env): Map<string, MailCreds> {
  const map = new Map<string, MailCreds>();
  const raw = env.MAIL_ACCOUNTS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string | { user?: string; pass?: string }>;
      for (const [localPart, val] of Object.entries(parsed)) {
        const key = localPart.trim().toLowerCase();
        if (typeof val === "string") {
          if (val && getMailDomain(env)) map.set(key, { user: mailboxAddress(key, env), pass: val });
        } else if (val && typeof val === "object" && val.pass) {
          const user = val.user || (getMailDomain(env) ? mailboxAddress(key, env) : "");
          if (user) map.set(key, { user, pass: val.pass });
        }
      }
    } catch {
      console.error("[mail] MAIL_ACCOUNTS: неверный JSON — игнорирую");
    }
  }
  return map;
}

/**
 * Учётные данные конкретного ящика: сначала явно из MAIL_ACCOUNTS, иначе
 * общий пароль MAIL_ACCOUNT_PASSWORD с логином = полный адрес.
 */
export function getAccount(localPart: string, env: Env = process.env): MailCreds | null {
  const key = localPart.trim().toLowerCase();
  const explicit = parseAccounts(env).get(key);
  if (explicit) return explicit;
  const shared = env.MAIL_ACCOUNT_PASSWORD;
  if (shared && getMailDomain(env)) return { user: mailboxAddress(key, env), pass: shared };
  return null;
}

/**
 * IMAP-подключение к хостингу домена. Без MAIL_IMAP_HOST — null: читать
 * почту неоткуда, и об этом надо сказать явно.
 */
export function getImapConfig(env: Env = process.env): ImapConfig | null {
  const host = env.MAIL_IMAP_HOST;
  if (!host) return null;
  const port = parseInt(env.MAIL_IMAP_PORT || "993", 10);
  return {
    host,
    port,
    secure: bool(env.MAIL_IMAP_SECURE, port === 993),
    rejectUnauthorized: env.MAIL_IMAP_TLS_REJECT_UNAUTHORIZED !== "false",
  };
}

/**
 * SMTP-подключение для отправки с ящиков. Коды подтверждения теперь тоже
 * проходят через этот mailbox-путь с адреса noreply на MAIL_DOMAIN, как и ручная
 * отправка из админки. По умолчанию берём
 * MAIL_SMTP_HOST, но если отдельного нет — откатываемся на SMTP_HOST проекта.
 */
export function getSmtpConfig(env: Env = process.env): SmtpConfig | null {
  const host = env.MAIL_SMTP_HOST || env.SMTP_HOST;
  if (!host) return null;
  const rawPort = env.MAIL_SMTP_PORT || env.SMTP_PORT;
  if (!rawPort || !/^\d+$/.test(rawPort)) return null;
  const port = Number(rawPort);
  if (port < 1 || port > 65535) return null;
  return {
    host,
    port,
    secure: bool(env.MAIL_SMTP_SECURE ?? env.SMTP_SECURE, port === 465),
    requireTLS: env.SMTP_REQUIRE_TLS !== "false",
    rejectUnauthorized: env.SMTP_TLS_REJECT_UNAUTHORIZED !== "false",
  };
}

/** SMTP credentials are distinct from IMAP. Anonymous relay is an explicit opt-in. */
export function getSmtpAuth(localPart: string, env: Env = process.env):
  | { ok: true; auth: MailCreds | null }
  | { ok: false; error: string } {
  const mode = (env.SMTP_AUTH_MODE || "password").trim().toLowerCase();
  const user = env.SMTP_USER || "";
  const pass = env.SMTP_PASSWORD || "";
  if (mode === "none") {
    if (user || pass) return { ok: false, error: "SMTP_AUTH_MODE=none нельзя сочетать с SMTP_USER или SMTP_PASSWORD" };
    return { ok: true, auth: null };
  }
  if (mode !== "password") return { ok: false, error: "Недопустимый SMTP_AUTH_MODE" };
  if (user || pass) {
    return user && pass ? { ok: true, auth: { user, pass } } : { ok: false, error: "Укажите SMTP_USER и SMTP_PASSWORD" };
  }
  const account = getAccount(localPart, env);
  return account ? { ok: true, auth: account } : { ok: false, error: "SMTP: укажите учётные данные или явно выберите SMTP_AUTH_MODE=none" };
}
