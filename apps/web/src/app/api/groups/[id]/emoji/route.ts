import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { checkBan } from "@/lib/banCheck";
import { emitToGroup } from "@/lib/socketEmit";
import { rateLimit } from "@/lib/rateLimit";
import { validateImageFile } from "@/lib/fileValidation";
import { EMOJI_SIZE_PX, GROUP_EMOJI_LIMIT } from "@/lib/resourceLimits";
/* Эмодзи — не секрет: их видно в каждом сообщении, поэтому каталог публичный
   (см. lib/uploadPaths: "emoji" не в списке приватных). */
import { uploadDirRoot } from "@/lib/uploadPaths";
import { mkdir, writeFile, unlink } from "fs/promises";
import path from "path";
import { imageExtensionFromBuffer, imageSize } from "@/lib/imageResize"; // FIX-NOSHARP
import { v4 as uuid } from "uuid";

/** Имя без двоеточий: его набирают руками в сообщении, поэтому только нижний
 *  регистр, цифры и подчёркивание — иначе `:Смех:` и `:smeh:` были бы разными
 *  эмодзи, а найти нужный стало бы делом угадывания. */
/* Хотя бы одна буква обязательна. Имя из одних цифр ломало бы обычный текст:
   эмодзи с именем «30» превращает «12:30:45» в картинку посреди времени. */
const NAME_RE = /^(?=.*[a-z])[a-z0-9_]{2,32}$/;

/** Вход ограничен 5 МБ: браузер присылает уже квадрат 128×128, и файл
 *  крупнее этого — только лишний трафик. */
const MAX_INPUT_BYTES = 5 * 1024 * 1024;

const UPLOAD_DIR = "emoji";

/** Проверка существования сообщества и роли участника. */
async function emojiAccess(userId: string, groupId: string) {
  const [group, membership] = await Promise.all([
    prisma.group.findUnique({
      where: { id: groupId },
      select: { id: true },
    }),
    prisma.groupMember.findUnique({
      where: { userId_groupId: { userId, groupId } },
      select: { role: true },
    }),
  ]);
  if (!group) return null;
  return {
    isMember: !!membership,
    // Добавлять и удалять эмодзи может владелец и администратор сообщества:
    // это оформление места, а не мера модерации, поэтому модератора здесь нет.
    canManage: membership?.role === "OWNER" || membership?.role === "ADMIN",
  };
}

// GET /api/groups/[id]/emoji — набор сообщества для любого его участника.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const access = await emojiAccess(session.user.id, id);
  if (!access) return NextResponse.json({ error: "Сообщество не найдено" }, { status: 404 });
  if (!access.isMember) return NextResponse.json({ error: "Вы не участник сообщества" }, { status: 403 });

  const emojis = await prisma.groupEmoji.findMany({
    where: { groupId: id },
    select: { id: true, name: true, url: true },
    orderBy: { createdAt: "asc" },
  });

  /* `limit` и `total` отдаём вместе со списком, чтобы настройки показали «5 из
     20» без второго запроса и без своей копии чисел из resourceLimits. */
  return NextResponse.json({
    emojis,
    total: emojis.length,
    limit: GROUP_EMOJI_LIMIT,
    canManage: access.canManage,
  });
}

// POST /api/groups/[id]/emoji — multipart: file + name.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const limited = await rateLimit(req, `group-emoji:${session.user.id}`, { limit: 20, windowMs: 60_000 });
  if (limited) return limited;

  // Сессия на JWT не аннулируется при бане — без проверки забаненный с живым
  // токеном мог бы продолжать заливать картинки в сообщество.
  const banned = await checkBan(session.user.id);
  if (banned) return banned;

  const { id } = await params;
  const access = await emojiAccess(session.user.id, id);
  if (!access) return NextResponse.json({ error: "Сообщество не найдено" }, { status: 404 });
  if (!access.canManage) {
    return NextResponse.json({ error: "Добавлять эмодзи может создатель или админ сообщества" }, { status: 403 });
  }

  const formData = await req.formData();
  const file = formData.get("file");
  const rawName = formData.get("name");

  if (!(file instanceof File)) return NextResponse.json({ error: "Файл не передан" }, { status: 400 });
  if (typeof rawName !== "string") return NextResponse.json({ error: "Имя не передано" }, { status: 400 });

  const name = rawName.trim().toLowerCase();
  if (!NAME_RE.test(name)) {
    return NextResponse.json(
      { error: "Имя эмодзи: от 2 до 32 символов, только латиница в нижнем регистре, цифры и подчёркивание" },
      { status: 400 },
    );
  }

  if (file.size <= 0 || file.size > MAX_INPUT_BYTES) {
    return NextResponse.json({ error: "Картинка должна быть не больше 5 МБ" }, { status: 413 });
  }

  const limit = GROUP_EMOJI_LIMIT;

  const buffer = Buffer.from(await file.arrayBuffer());
  /* Тип проверяем по самим байтам, а не по заголовку из браузера: заявить
     «image/png» может кто угодно, а файл с чужим содержимым так легла бы на диск. */
  const check = validateImageFile(buffer, file.type);
  if (!check.valid) return NextResponse.json({ error: check.error }, { status: 400 });

  /* FIX-NOSHARP: расширение — по самим байтам: файл ложится в том формате, в
     котором пришёл, перекодирования на сервере больше нет. */
  const detectedExt = imageExtensionFromBuffer(buffer);
  if (!detectedExt) {
    return NextResponse.json({ error: "Не удалось разобрать картинку" }, { status: 400 });
  }
  const fileName = `${uuid()}.${detectedExt}`;
  const dir = uploadDirRoot(UPLOAD_DIR);
  const url = `/uploads/${UPLOAD_DIR}/${fileName}`;

  try {
    /* FIX-NOSHARP: квадрат EMOJI_SIZE_PX делает браузер перед отправкой
       (lib/clientImageResize). Сервер проверяет сторону: иначе в наборе
       оказалась бы фотография во весь экран, и строка переписки разъехалась бы. */
    const maxSide = EMOJI_SIZE_PX * 4;
    const size = imageSize(buffer);
    if (size && Math.max(size.width, size.height) > maxSide) {
      return NextResponse.json(
        {
          error: `Картинка слишком большая: ${size.width}×${size.height}. Нужна квадратная, до ${maxSide} px по стороне`,
        },
        { status: 400 },
      );
    }
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, fileName), buffer, { flag: "wx" });
  } catch (error) {
    console.error("[GroupEmoji] convert/write failed:", error);
    return NextResponse.json({ error: "Не удалось обработать картинку" }, { status: 500 });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Group" WHERE id = ${id} FOR UPDATE`;
      if (!locked.length) return { kind: "missing" as const };
      const member = await tx.groupMember.findUnique({ where: { userId_groupId: { userId: session.user.id, groupId: id } }, select: { role: true } });
      if (!member || (member.role !== "OWNER" && member.role !== "ADMIN")) return { kind: "forbidden" as const };
      const [total, existing] = await Promise.all([
        tx.groupEmoji.count({ where: { groupId: id } }),
        tx.groupEmoji.findUnique({ where: { groupId_name: { groupId: id, name } }, select: { id: true } }),
      ]);
      if (existing) return { kind: "duplicate" as const };
      if (total >= limit) return { kind: "full" as const, total };
      const emoji = await tx.groupEmoji.create({ data: { groupId: id, name, url, createdById: session.user.id }, select: { id: true, name: true, url: true } });
      return { kind: "ok" as const, emoji, total: total + 1 };
    });
    if (result.kind !== "ok") {
      await unlink(path.join(dir, fileName)).catch(() => {});
      if (result.kind === "missing") return NextResponse.json({ error: "Сообщество не найдено" }, { status: 404 });
      if (result.kind === "forbidden") return NextResponse.json({ error: "Нет прав добавлять эмодзи" }, { status: 403 });
      if (result.kind === "duplicate") return NextResponse.json({ error: `Эмодзи «:${name}:» в этом сообществе уже есть` }, { status: 409 });
      return NextResponse.json({ error: `Набор заполнен: ${result.total} из ${limit}. Удалите ненужный эмодзи.` }, { status: 409 });
    }
    emitToGroup(id, "group-emoji-updated", { groupId: id });
    return NextResponse.json({ emoji: result.emoji, total: result.total, limit });
  } catch (error) {
    /* Строка не легла (например, гонка за одно и то же имя) — картинку с диска
       убираем сразу, иначе каталог загрузок обрастает файлами без владельца. */
    await unlink(path.join(dir, fileName)).catch(() => {});
    console.error("[GroupEmoji] create failed:", error);
    return NextResponse.json({ error: `Эмодзи «:${name}:» не удалось сохранить` }, { status: 409 });
  }
}
