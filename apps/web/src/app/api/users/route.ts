import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { positiveInteger } from "@/lib/adminPagination";

/**
 * ADM-USERS: список пользователей админ-панели — с поиском и листами.
 *
 * Раньше маршрут отдавал ВСЕХ пользователей одним массивом. На сотне
 * аккаунтов это ещё терпимо, на десяти тысячах — уже нет: весь список
 * едет по сети и целиком рисуется в DOM.
 *
 * ── Обратная совместимость ──────────────────────────────────────
 *
 * Этот же маршрут дёргают ещё страница — «Значки», которая
 * ждут голый массив (`.then(setUsers)`). Поэтому форма ответа зависит от
 * запроса: без параметров — старый массив целиком, с параметрами листания —
 * конверт `{ users, total, page, pages, perPage }`. Так новая страница пользователей
 * получает листы, а соседние два экрана продолжают работать без правок.
 */

/** Сколько пользователей на одном листе по умолчанию. */
export const USERS_PER_PAGE = 15;
/** Потолок размера листа: чтобы `?perPage=100000` не вернул всю таблицу. */
const MAX_PER_PAGE = 100;

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }


  const select = {
    id: true,
    name: true,
    username: true,
    avatar: true,
    role: true,

    banned: true,
    lastSeen: true,
    createdAt: true,
    _count: { select: { messages: true } },
    email: true, banReason: true, bannedUntil: true,
  };

  const { searchParams } = new URL(req.url);
  const query = (searchParams.get("q") ?? "").trim();

  /* Листание включается только явным параметром. См. комментарий о совместимости
     выше: старые вызовы без параметров обязаны получить ровно то же, что и раньше. */
  const paginated = searchParams.has("page") || searchParams.has("perPage") || searchParams.has("q");

  /* Поиск доступен только администратору. */
  const where = query
    ? {
        OR: [
          { name: { contains: query, mode: "insensitive" as const } },
          { username: { contains: query, mode: "insensitive" as const } },
          { email: { contains: query, mode: "insensitive" as const } },
        ],
      }
    : {};

  if (!paginated) {
    const users = await prisma.user.findMany({
      select,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return NextResponse.json(users);
  }

  const perPage = positiveInteger(searchParams.get("perPage"), USERS_PER_PAGE, MAX_PER_PAGE);

  const total = await prisma.user.count({ where });
  const pages = Math.max(1, Math.ceil(total / perPage));

  /* Номер листа зажимаем в границы УЖЕ после подсчёта. Случай из жизни:
     админ стоит на пятом листе и вводит поиск, под который подходят три
     человека. Без зажима он увидел бы пустой экран вместо найденного. */
  const page = Math.min(positiveInteger(searchParams.get("page"), 1), pages);

  const users = await prisma.user.findMany({
    where,
    select,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * perPage,
    take: perPage,
  });

  return NextResponse.json({ users, total, page, pages, perPage });
}
