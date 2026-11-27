import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { findNodeByToken } from "@/lib/serverMesh";
// Серверные агенты без доступа к базе присылают отчёт раз в минуту.
const ALLOWED_KEYS = ["version", "uptimeSeconds", "load", "peers", "rxBytes", "txBytes", "mbitsIn", "mbitsOut", "storageUsedMb", "diskFreeMb", "message"] as const;
const MAX_STRING = 200;

/** Дополнительные поля только для MEDIA/VOICE; чужие ключи не сохраняются. */
function sanitizeVoiceReport(value: unknown): Record<string, string | number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const src = value as Record<string, unknown>;
  if (src.serviceType !== "VOICE") return {};
  const out: Record<string, string | number> = { serviceType: "VOICE" };
  if (src.capabilities === "VOICE,VIDEO,WEBRTC,TURN,SFU,API") out.capabilities = src.capabilities;
  if (src.agentStatus === "running") out.agentStatus = src.agentStatus;
  if (src.apiStatus === "reachable" || src.apiStatus === "unreachable") out.apiStatus = src.apiStatus;
  // Проверка только локального UDP STUN Binding — она не доказывает TURN relay.
  if (src.turnProbe === "stun_ok" || src.turnProbe === "timeout" || src.turnProbe === "error") out.turnProbe = src.turnProbe;
  if (typeof src.turnCheckedAtMs === "number" && Number.isSafeInteger(src.turnCheckedAtMs) && src.turnCheckedAtMs >= 0) out.turnCheckedAtMs = src.turnCheckedAtMs;
  for (const key of ["cpuPercent", "memoryUsedMb", "memoryTotalMb"] as const) {
    const v = src[key];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && (key !== "cpuPercent" || v <= 100)) out[key] = v;
  }
  return out;
}

function sanitizeReport(value: unknown): Record<string, string | number> {
  if (!value || typeof value !== "object") return {};
  const source = value as Record<string, unknown>;
  const out: Record<string, string | number> = {};
  for (const key of ALLOWED_KEYS) {
    const raw = source[key];
    if (typeof raw === "number" && Number.isFinite(raw)) out[key] = raw;
    else if (typeof raw === "string") out[key] = raw.slice(0, MAX_STRING);
  }
  return out;
}

export async function POST(req: Request) {
  const node = await findNodeByToken(req.headers.get("authorization"));
  if (!node) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (node.kind === "VPN") return NextResponse.json({ error: "VPN retired" }, { status: 410 });
  const body = (await req.json().catch(() => null)) as { report?: unknown } | null;
  const report = sanitizeReport(body?.report);
  if (node.kind === "MEDIA") Object.assign(report, sanitizeVoiceReport(body?.report));
  await prisma.serverNode.update({ where: { id: node.id }, data: { lastSeenAt: new Date(), lastReport: JSON.stringify(report) } });
  const main = await prisma.serverNode.findFirst({ where: { role: "MAIN" }, select: { name: true, url: true, region: true } });
  return NextResponse.json({ ok: true, self: { id: node.id, name: node.name, kind: node.kind, url: node.url, region: node.region }, main: main ? { name: main.name, url: main.url, region: main.region } : null, peers: null, nextReportInMs: 60_000 });
}
