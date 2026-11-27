import { randomInt } from "crypto";
import prisma from "./prisma";
import { sendFromMailbox } from "./mailSmtp";
import { getMailDomain, mailboxAddress } from "./projectMail";
import { buildVerificationMail, type VerificationMailType } from "./verificationMail";

/** Cryptographically secure six-digit verification code. */
export function generateCode(): string {
  return randomInt(100000, 1000000).toString();
}

type EmailType = VerificationMailType;

export async function sendVerificationEmail(
  email: string,
  code: string,
  type: EmailType,
  verificationCodeId?: string,
): Promise<boolean> {
  const content = buildVerificationMail(code, type);
  const localPart = "noreply";

  if (!verificationCodeId) {
    console.error("[email] для verification-письма не передан verificationCodeId");
    return false;
  }

  if (!getMailDomain()) {
    await prisma.verificationCode.update({ where: { id: verificationCodeId }, data: { sendStatus: "failed", sendError: "MAIL_DOMAIN не настроен или недопустим" } });
    return false;
  }
  const from = mailboxAddress(localPart);
  const mailbox = await prisma.projectMailbox.upsert({
    where: { localPart },
    update: {},
    create: {
      address: from,
      localPart,
      label: "Подтверждения",
      purpose: "Коды регистрации, входа и восстановления аккаунта",
      order: 4,
    },
  });

  if (mailbox.address.toLowerCase() !== from) {
    await prisma.verificationCode.update({ where: { id: verificationCodeId }, data: { sendStatus: "failed", sendError: "MAIL_DOMAIN не соответствует существующему ящику" } });
    return false;
  }

  const pendingKey = `pending:verification:${verificationCodeId}`;

  const message = await prisma.$transaction(async (tx) => {
    await tx.verificationCode.update({
      where: { id: verificationCodeId },
      data: { sendStatus: "pending", sendError: null },
    });
    return tx.mailMessage.create({
      data: {
        mailboxId: mailbox.id,
        direction: "outgoing",
        fromAddr: from,
        fromName: "TZ.Connect",
        toAddr: email,
        subject: content.subject,
        preview: content.text.slice(0, 160),
        bodyText: content.text,
        bodyHtml: content.html,
        messageId: pendingKey,
        verificationCodeId,
        deliveryStatus: "pending",
        sentAt: new Date(),
      },
    });
  });

  let result;
  try {
    // ВАЖНО: используем тот же путь, что и ручная отправка из админки:
    // The configured infrastructure SMTP accepts mail from the noreply mailbox.
    result = await sendFromMailbox(localPart, {
      fromName: "TZ.Connect",
      to: [email],
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
  } catch (error) {
    result = { ok: false, messageId: null, error: error instanceof Error ? error.message : String(error) };
  }

  if (!result.ok) {
    const error = result.error || "Отправка кода не удалась";
    await prisma.$transaction(async (tx) => {
      await tx.mailMessage.update({
        where: { id: message.id },
        data: { deliveryStatus: "failed", deliveryError: error },
      });
      await tx.verificationCode.update({
        where: { id: verificationCodeId },
        data: { sendStatus: "failed", sendError: error.slice(0, 2000) },
      });
    }).catch(() => {});
    console.error("[email] verification mail failed:", error);
    return false;
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.mailMessage.update({
        where: { id: message.id },
        data: {
          deliveryStatus: "sent",
          deliveryError: null,
          messageId: result.messageId || pendingKey,
          sentAt: new Date(),
        },
      });
      await tx.verificationCode.update({
        where: { id: verificationCodeId },
        data: { sendStatus: "sent", sendError: null },
      });
    });
  } catch (error) {
    // SMTP уже принял письмо — не считаем доставку неуспешной и не провоцируем повторную отправку.
    console.error("[email] verification mail accepted but history update failed:", error);
  }

  return true;
}
