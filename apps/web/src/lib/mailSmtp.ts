/**
 * PROJECT-MAIL: отправка письма от имени конкретного ящика домена.
 */
import nodemailer from "nodemailer";
import { getSmtpConfig, getSmtpAuth } from "./mailAccounts";
import { getMailDomain, mailboxAddress, findMailbox } from "./projectMail";

export interface SendFromMailboxInput {
  to: string[];
  cc?: string[];
  bcc?: string[];
  fromName?: string;
  subject: string;
  text?: string;
  html?: string | null;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string; cid?: string }>;
  inReplyTo?: string;
}

export interface SendResult {
  ok: boolean;
  messageId: string | null;
  error?: string;
}

export async function sendFromMailbox(localPart: string, input: SendFromMailboxInput): Promise<SendResult> {
  if (!getMailDomain()) return { ok: false, messageId: null, error: "MAIL_DOMAIN не настроен или недопустим" };
  const def = findMailbox(localPart);
  if (!def) return { ok: false, messageId: null, error: "unknown mailbox" };
  const config = getSmtpConfig();
  if (!config) return { ok: false, messageId: null, error: "SMTP не настроен: задайте хост и корректный порт" };
  const credentials = getSmtpAuth(def.localPart);
  if (!credentials.ok) return { ok: false, messageId: null, error: credentials.error };
  const address = mailboxAddress(def.localPart);
  const transport = nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.secure, requireTLS: config.requireTLS,
    ...(credentials.auth ? { auth: credentials.auth } : {}),
    tls: { rejectUnauthorized: config.rejectUnauthorized },
  });
  const from = input.fromName ? { name: input.fromName, address } : { name: `TZ.Connect — ${def.label}`, address };
  try {
    const info = await transport.sendMail({
      from,
      to: input.to.join(", "),
      cc: input.cc?.length ? input.cc.join(", ") : undefined,
      bcc: input.bcc?.length ? input.bcc.join(", ") : undefined,
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
      attachments: input.attachments,
      inReplyTo: input.inReplyTo,
      headers: {
        "X-Mailer": "TZ.Connect",
        ...(input.inReplyTo ? { References: input.inReplyTo } : {}),
      },
    });
    return { ok: true, messageId: info.messageId || null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[mail] отправка с ${address} не удалась:`, message);
    return { ok: false, messageId: null, error: message };
  }
}
