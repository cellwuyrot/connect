import prisma from "./prisma";
import { validateUsername, usernameCooldownLeftMs, formatCooldownLeft, USERNAME_COOLDOWN_DAYS } from "./username";

export class HubError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function textField(
  value: unknown,
  label: string,
  max: number,
  min = 1,
): string {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.trim().length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
  )
    throw new HubError(`${label}: от ${min} до ${max} символов`);
  return value.trim();
}
export function contactAddress(value: unknown): string | null {
  if (value === null || value === "") return null;
  return textField(value, "Контактный адрес", 500);
}
export async function identityPatch(
  userId: string,
  input: Record<string, unknown>,
) {
  const data: {
    name?: string;
    username?: string;
    usernameChangedAt?: Date;
    contactAddress?: string | null;
  } = {};
  if (input.name !== undefined) data.name = textField(input.name, "Имя", 50, 2);
  if (input.contactAddress !== undefined)
    data.contactAddress = contactAddress(input.contactAddress);
  if (input.username !== undefined) {
    const result = validateUsername(input.username);
    if (!result.ok) throw new HubError(result.error);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        username: true,
        usernameChangedAt: true,
      },
    });
    if (!user) throw new HubError("Пользователь не найден", 404);
    if (user.username !== result.value) {
      const left = usernameCooldownLeftMs(user.usernameChangedAt);
      if (left > 0)
        throw new HubError(
          `Ник можно менять раз в ${USERNAME_COOLDOWN_DAYS} дней — ${formatCooldownLeft(left)}`,
          429,
        );
      const taken = await prisma.user.findUnique({
        where: { username: result.value },
        select: { id: true },
      });
      if (taken && taken.id !== userId)
        throw new HubError("Юзернейм уже занят", 409);
      data.username = result.value;
      data.usernameChangedAt = new Date();
    }
  }
  return data;
}
