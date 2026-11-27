import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import "dotenv/config";
import { validateUsername } from "../src/lib/username";

const prisma = new PrismaClient();
async function main() {
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL || "").trim().toLowerCase();
  const username = validateUsername(process.env.BOOTSTRAP_ADMIN_USERNAME);
  const name = (process.env.BOOTSTRAP_ADMIN_NAME || "").trim();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error("Укажите корректный BOOTSTRAP_ADMIN_EMAIL");
  if (!username.ok) throw new Error(`Некорректный BOOTSTRAP_ADMIN_USERNAME: ${username.error}`);
  if (name.length < 2 || name.length > 50) throw new Error("BOOTSTRAP_ADMIN_NAME должен содержать 2–50 символов");
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72 || !password.trim()) throw new Error("BOOTSTRAP_ADMIN_PASSWORD: не менее 12 символов и не более 72 байт UTF-8");
  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.$transaction(async (tx) => {
    // Serialize concurrent bootstrap invocations within this database.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(2143738951)`;
    if (await tx.user.count({ where: { role: "ADMIN" } })) throw new Error("Администратор уже существует; bootstrap остановлен");
    if (await tx.user.findFirst({ where: { OR: [{ email: { equals: email, mode: "insensitive" } }, { username: username.value }] }, select: { id: true } })) throw new Error("Email или ник уже заняты; bootstrap не изменяет существующие аккаунты");
    await tx.user.create({ data: { email, username: username.value, name, password: passwordHash, role: "ADMIN", emailVerified: true } });
  });
  console.log("Первый администратор создан. Удалите секреты bootstrap из окружения.");
}
main().catch((error) => { console.error(error instanceof Error ? error.message : "Bootstrap failed"); process.exitCode = 1; }).finally(async () => { await prisma.$disconnect(); });
