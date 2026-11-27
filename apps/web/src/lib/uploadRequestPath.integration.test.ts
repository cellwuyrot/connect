import { describe, expect, it } from "vitest";
import http from "node:http";
import { stat } from "node:fs/promises";
import path from "node:path";

// Для интеграционного прогона указать существующий тестовый файл в public/uploads/documents.
const base = process.env.UPLOAD_PATH_INTEGRATION_BASE_URL;
const file = process.env.UPLOAD_PATH_INTEGRATION_LEGACY_FILE;

describe.skipIf(!base || !file)("сервер: закодированные адреса старых загрузок", () => {
  it("не даёт неавторизованному запросу попасть в статическую раздачу", async () => {
    const url = new URL(base!);
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname) || !/^[A-Za-z0-9._-]+$/.test(file!)) throw new Error("Only local test server and a filename are allowed");
    expect((await stat(path.join(process.cwd(), "public", "uploads", "documents", file!))).isFile()).toBe(true);
    const get = (path: string) => new Promise<number>((resolve, reject) => {
      const req = http.request({ hostname: url.hostname, port: url.port, path, method: "GET" }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on("error", reject); req.end();
    });
    expect(await get(`/uploads/documents/${file}`)).toBe(401);
    for (const p of [
      `/uploads/%64ocuments/${file}`, `/uploads/documents%2F${file}`,
      `/uploads/%2e/documents/${file}`, `/%75ploads/documents/${file}`,
      `/uploads/%2564ocuments/${file}`, `/uploads//documents/${file}`,
    ]) expect(await get(p)).toBe(404);
  });
});
