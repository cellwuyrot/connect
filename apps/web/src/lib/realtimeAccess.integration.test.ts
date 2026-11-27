import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { encode } from "next-auth/jwt";
import { io, type Socket } from "socket.io-client";
import { randomUUID } from "node:crypto";
import { RealtimeAccessEpoch } from "./realtimeAccess";

const base = process.env.REALTIME_INTEGRATION_BASE_URL;
const databaseUrl = process.env.REALTIME_INTEGRATION_DATABASE_URL;
const secret = process.env.REALTIME_INTEGRATION_SECRET;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it("барьер отменяет проверку, начатую до изменения прав", async () => {
  const gate = new RealtimeAccessEpoch();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const ticket = gate.snapshot();
  let joined = false;
  const check = (async () => { await pending; if (gate.current(ticket)) joined = true; })();
  gate.invalidate();
  release();
  await check;
  expect(joined).toBe(false);
  expect(gate.current(gate.snapshot())).toBe(true);
});

describe.skipIf(!base || !databaseUrl || !secret)("реальный сервер: отзыв Socket.IO", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerId = `rt-owner-${suffix}`, memberId = `rt-member-${suffix}`, adminId = `rt-admin-${suffix}`;
  const groupId = `rt-group-${suffix}`, textId = `rt-text-${suffix}`, voiceId = `rt-voice-${suffix}`;
  const memberRowId = `rt-membership-${suffix}`;
  let db: PrismaClient;
  let ownerCookie: string, memberCookie: string;
  const sockets: Socket[] = [];

  function onceEvent(sock: Socket, event: string, timeout = 3500): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { sock.off(event, handler); reject(new Error(`timeout ${event}`)); }, timeout);
      const handler = (data: unknown) => { clearTimeout(timer); resolve(data); };
      sock.once(event, handler);
    });
  }
  async function socket(cookie: string): Promise<Socket> {
    const s = io(base!, { path: "/api/socketio", transports: ["websocket"], extraHeaders: { Cookie: cookie, Origin: base! }, reconnection: false, forceNew: true });
    sockets.push(s);
    await onceEvent(s, "connect");
    return s;
  }
  async function request(cookie: string, method: string, path: string, body?: object) {
    return fetch(`${base}${path}`, { method, headers: { Cookie: cookie, Origin: base!, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  }
  async function joinedText(sender: Socket, recipient: Socket) {
    sender.emit("join-channel", { channelId: textId });
    recipient.emit("join-channel", { channelId: textId });
    await sleep(250);
    const heard = onceEvent(recipient, "user-typing");
    sender.emit("typing", { channelId: textId });
    await heard;
  }
  async function forbiddenText(sender: Socket, recipient: Socket) {
    sender.emit("join-channel", { channelId: textId });
    await sleep(250);
    let seen = false;
    const handler = () => { seen = true; };
    sender.on("user-typing", handler);
    recipient.emit("join-channel", { channelId: textId });
    await sleep(250);
    recipient.emit("typing", { channelId: textId });
    await sleep(300);
    sender.off("user-typing", handler);
    expect(seen).toBe(false);
  }
  async function reconnect(s: Socket) {
    const connected = onceEvent(s, "connect");
    s.connect();
    await connected;
  }

  beforeAll(async () => {
    const d = new URL(databaseUrl!); const b = new URL(base!);
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(d.hostname) || !d.pathname.endsWith("_test") || !["127.0.0.1", "localhost", "::1", "[::1]"].includes(b.hostname)) throw new Error("Only local test database and server are allowed");
    db = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
    for (const id of [ownerId, memberId, adminId]) await db.user.create({ data: { id, username: id, email: `${id}@example.invalid`, name: id, password: "not-a-real-password", tosAccepted: true, role: id === adminId ? "ADMIN" : "USER" } });
    await db.group.create({ data: { id: groupId, name: "Realtime test", ownerId } });
    await db.groupMember.createMany({ data: [{ userId: ownerId, groupId, role: "OWNER" }, { id: memberRowId, userId: memberId, groupId, role: "ADMIN" }] });
    await db.channel.createMany({ data: [{ id: textId, name: "Текст", groupId, readAccess: "ADMIN" }, { id: voiceId, name: "Голос", groupId, type: "VOICE", readAccess: "ADMIN" }] });
    const cookieFor = async (id: string) => {
      const sid = `session-${id}`;
      await db.userSession.create({ data: { id: sid, userId: id, token: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } });
      const jwt = await encode({ secret: secret!, token: { id, sid, username: id, name: id, role: "USER", pwdAt: null, banned: false, bannedUntil: null, banReason: null } });
      return `next-auth.session-token=${jwt}`;
    };
    ownerCookie = await cookieFor(ownerId); memberCookie = await cookieFor(memberId);
  }, 20000);
  afterAll(async () => {
    for (const s of sockets) s.disconnect();
    if (db) {
      await db.group.deleteMany({ where: { id: groupId } });
      await db.user.deleteMany({ where: { id: { in: [ownerId, memberId, adminId] } } });
      await db.$disconnect();
    }
  });

  it("барьер закрывает комнату до коммита и не пропускает повторный вход во время ожидания БД", async () => {
    const owner = await socket(ownerCookie), member = await socket(memberCookie);
    await joinedText(member, owner);
    let unlock!: () => void, ready!: () => void;
    const waitForLock = new Promise<void>((resolve) => { ready = resolve; });
    const hold = new Promise<void>((resolve) => { unlock = resolve; });
    const tx = db.$transaction(async (client) => {
      await client.$queryRaw`SELECT id FROM "GroupMember" WHERE id = ${memberRowId} FOR UPDATE`;
      ready(); await hold;
    }, { timeout: 12000 });
    let response: Promise<Response> | undefined;
    try {
      await waitForLock;
      const gone = onceEvent(member, "disconnect", 7000);
      response = request(ownerCookie, "PATCH", `/api/groups/${groupId}/members/${memberRowId}`, { role: "MEMBER" });
      await gone;
      expect((await db.groupMember.findUniqueOrThrow({ where: { id: memberRowId } })).role).toBe("ADMIN");
      await reconnect(member);
      const rejected = onceEvent(member, "disconnect", 7000);
      member.emit("join-group", { groupId });
      await rejected;
      unlock(); await tx;
      expect((await response).status).toBe(200);
      await reconnect(member);
      await forbiddenText(member, owner);
    } finally {
      unlock(); await tx.catch(() => {});
      if (response) await response.catch(() => {});
      member.disconnect(); owner.disconnect();
      await db.groupMember.update({ where: { id: memberRowId }, data: { role: "ADMIN" } });
    }
  }, 20000);

  it("барьер ACL защищает все вкладки группы до фиксации ограничения", async () => {
    await db.groupMember.update({ where: { id: memberRowId }, data: { role: "MEMBER" } });
    await db.channel.update({ where: { id: textId }, data: { readAccess: "ALL" } });
    const owner = await socket(ownerCookie), member = await socket(memberCookie);
    await joinedText(member, owner);
    let unlock!: () => void, ready!: () => void;
    const waitForLock = new Promise<void>((resolve) => { ready = resolve; });
    const hold = new Promise<void>((resolve) => { unlock = resolve; });
    const tx = db.$transaction(async (client) => {
      await client.$queryRaw`SELECT id FROM "Channel" WHERE id = ${textId} FOR UPDATE`;
      ready(); await hold;
    }, { timeout: 12000 });
    let response: Promise<Response> | undefined;
    try {
      await waitForLock;
      const goneOwner = onceEvent(owner, "disconnect", 7000), goneMember = onceEvent(member, "disconnect", 7000);
      response = request(ownerCookie, "PUT", `/api/channels/${textId}/access`, { isRestricted: true, roleIds: [] });
      await Promise.all([goneOwner, goneMember]);
      expect((await db.channel.findUniqueOrThrow({ where: { id: textId } })).isRestricted).toBe(false);
      await reconnect(member);
      const rejected = onceEvent(member, "disconnect", 7000);
      member.emit("join-channel", { channelId: textId });
      await rejected;
      unlock(); await tx;
      expect((await response).status).toBe(200);
      await reconnect(owner); await reconnect(member);
      await forbiddenText(member, owner);
    } finally {
      unlock(); await tx.catch(() => {});
      if (response) await response.catch(() => {});
      member.disconnect(); owner.disconnect();
      await db.channel.update({ where: { id: textId }, data: { isRestricted: false, readAccess: "ADMIN" } });
      await db.groupMember.update({ where: { id: memberRowId }, data: { role: "ADMIN" } });
    }
  }, 20000);

  it("выход не удаляет участника, который стал владельцем во время операции", async () => {
    const member = await socket(memberCookie), owner = await socket(ownerCookie);
    await joinedText(member, owner);
    let promote!: () => void, ready!: () => void;
    const locked = new Promise<void>((resolve) => { ready = resolve; });
    const proceed = new Promise<void>((resolve) => { promote = resolve; });
    const tx = db.$transaction(async (client) => {
      await client.$queryRaw`SELECT id FROM "GroupMember" WHERE id = ${memberRowId} FOR UPDATE`;
      ready(); await proceed;
      await client.group.update({ where: { id: groupId }, data: { ownerId: memberId } });
      await client.groupMember.update({ where: { userId_groupId: { userId: ownerId, groupId } }, data: { role: "ADMIN" } });
      await client.groupMember.update({ where: { id: memberRowId }, data: { role: "OWNER" } });
    }, { timeout: 12000 });
    let response: Promise<Response> | undefined;
    try {
      await locked;
      const gone = onceEvent(member, "disconnect", 7000);
      response = request(memberCookie, "POST", `/api/groups/${groupId}/leave`);
      await gone;
      promote(); await tx;
      expect((await response).status).toBe(409);
      expect((await db.groupMember.findUniqueOrThrow({ where: { id: memberRowId } })).role).toBe("OWNER");
      expect((await db.group.findUniqueOrThrow({ where: { id: groupId } })).ownerId).toBe(memberId);
    } finally {
      promote(); await tx.catch(() => {}); if (response) await response.catch(() => {});
      member.disconnect(); owner.disconnect();
      await db.$transaction([
        db.group.update({ where: { id: groupId }, data: { ownerId } }),
        db.groupMember.update({ where: { userId_groupId: { userId: ownerId, groupId } }, data: { role: "OWNER" } }),
        db.groupMember.update({ where: { id: memberRowId }, data: { role: "ADMIN" } }),
      ]);
    }
  }, 20000);

  it("административная пауза отзывает открытый канал и не позволяет вернуться", async () => {
    await db.groupMember.update({ where: { id: memberRowId }, data: { role: "MEMBER" } });
    await db.channel.update({ where: { id: textId }, data: { readAccess: "ALL" } });
    const sid = `admin-session-${suffix}`;
    await db.userSession.create({ data: { id: sid, userId: adminId, token: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } });
    const jwt = await encode({ secret: secret!, token: { id: adminId, sid, username: adminId, name: adminId, role: "ADMIN", pwdAt: null, banned: false, bannedUntil: null, banReason: null } });
    const adminCookie = `next-auth.session-token=${jwt}`;
    const owner = await socket(ownerCookie), member = await socket(memberCookie);
    try {
      await joinedText(member, owner);
      const gone = onceEvent(member, "disconnect", 7000);
      expect((await request(adminCookie, "PATCH", `/api/admin/communities/${groupId}`, { paused: true })).status).toBe(200);
      await gone;
      if (!owner.connected) await reconnect(owner);
      await reconnect(member); await forbiddenText(member, owner);
    } finally {
      member.disconnect(); owner.disconnect();
      await db.group.update({ where: { id: groupId }, data: { paused: false } });
      await db.groupMember.update({ where: { id: memberRowId }, data: { role: "ADMIN" } });
      await db.channel.update({ where: { id: textId }, data: { readAccess: "ADMIN" } });
    }
  }, 15000);

  it("понижение роли отзывает обе вкладки, текст и голос; повторный вход отклонён", async () => {
    const owner = await socket(ownerCookie), member = await socket(memberCookie), otherTab = await socket(memberCookie);
    await joinedText(member, owner);
    otherTab.emit("join-channel", { channelId: textId });
    await sleep(250);
    const voiceJoined = onceEvent(member, "voice-joined");
    member.emit("join-voice", { channelId: voiceId });
    await voiceJoined;
    const gone1 = onceEvent(member, "disconnect"), gone2 = onceEvent(otherTab, "disconnect");
    const res = await request(ownerCookie, "PATCH", `/api/groups/${groupId}/members/${memberRowId}`, { role: "MEMBER" });
    expect(res.status).toBe(200);
    await Promise.all([gone1, gone2]);
    await reconnect(member); await reconnect(otherTab);
    await forbiddenText(member, owner);
    const denied = onceEvent(member, "voice-join-denied");
    member.emit("join-voice", { channelId: voiceId });
    await denied;
    const snapshot = onceEvent(owner, "voice-channel-users");
    owner.emit("get-voice-channel-users", { channelId: voiceId });
    const data = await snapshot as { users: { userId: string }[] };
    expect(data.users.some((user) => user.userId === memberId)).toBe(false);
    member.disconnect(); otherTab.disconnect(); owner.disconnect();
  }, 15000);

  it("изменение ACL и выход из группы отзывают открытые подписки", async () => {
    await db.channel.update({ where: { id: textId }, data: { readAccess: "ALL" } });
    const owner = await socket(ownerCookie), member = await socket(memberCookie);
    await joinedText(member, owner);
    const memberGone = onceEvent(member, "disconnect");
    const result = await request(ownerCookie, "PUT", `/api/channels/${textId}/access`, { isRestricted: true, roleIds: [] });
    expect(result.status).toBe(200);
    await memberGone;
    // ACL-запись меняет и владельца: оба сокета переподключаются заново.
    if (!owner.connected) await reconnect(owner);
    await reconnect(member);
    await forbiddenText(member, owner);
    await db.channel.update({ where: { id: textId }, data: { isRestricted: false } });
    await joinedText(member, owner);
    const left = onceEvent(member, "disconnect");
    expect((await request(memberCookie, "POST", `/api/groups/${groupId}/leave`)).status).toBe(200);
    await left;
    await reconnect(member);
    await forbiddenText(member, owner);
    member.disconnect(); owner.disconnect();
  }, 15000);

  it("снятие тега закрытого канала отзывает доступ без исключения из группы", async () => {
    await db.groupMember.create({ data: { id: memberRowId, userId: memberId, groupId, role: "MEMBER" } });
    const role = await db.groupRole.create({ data: { name: `test-${suffix}`, groupId } });
    await db.groupMemberRole.create({ data: { memberId: memberRowId, roleId: role.id } });
    await db.channel.update({ where: { id: textId }, data: { isRestricted: true } });
    await db.channelRoleAccess.create({ data: { channelId: textId, roleId: role.id, scope: "VIEW" } });
    const owner = await socket(ownerCookie), member = await socket(memberCookie);
    await joinedText(member, owner);
    const gone = onceEvent(member, "disconnect");
    const res = await request(ownerCookie, "DELETE", `/api/groups/${groupId}/roles/${role.id}/members`, { userId: memberId });
    expect(res.status).toBe(200);
    await gone; await reconnect(member);
    await forbiddenText(member, owner);
    expect(await db.groupMember.findUnique({ where: { id: memberRowId } })).not.toBeNull();
    member.disconnect(); owner.disconnect();
  }, 15000);

  it("исключение и бан закрывают активные комнаты и не дают войти снова", async () => {
    await db.channel.update({ where: { id: textId }, data: { isRestricted: false } });
    const owner = await socket(ownerCookie), member = await socket(memberCookie);
    await joinedText(member, owner);
    let gone = onceEvent(member, "disconnect");
    expect((await request(ownerCookie, "DELETE", `/api/groups/${groupId}/members/${memberRowId}`)).status).toBe(200);
    await gone; await reconnect(member); await forbiddenText(member, owner);
    await db.groupMember.create({ data: { id: memberRowId, userId: memberId, groupId, role: "MEMBER" } });
    await joinedText(member, owner);
    gone = onceEvent(member, "disconnect");
    expect((await request(ownerCookie, "POST", `/api/groups/${groupId}/bans`, { userId: memberId })).status).toBe(200);
    await gone; await reconnect(member); await forbiddenText(member, owner);
    member.disconnect(); owner.disconnect();
  }, 15000);


  it("ограничение родительской категории и пауза группы закрывают дочерний канал", async () => {
    await db.groupBan.deleteMany({ where: { groupId, userId: memberId } });
    await db.groupMember.create({ data: { id: memberRowId, userId: memberId, groupId, role: "MEMBER" } });
    const category = await db.channel.create({ data: { id: `rt-category-${suffix}`, name: "Категория", type: "CATEGORY", groupId } });
    await db.channel.update({ where: { id: textId }, data: { parentId: category.id, isRestricted: false } });
    const owner = await socket(ownerCookie), member = await socket(memberCookie);
    await joinedText(member, owner);
    let gone = onceEvent(member, "disconnect");
    expect((await request(ownerCookie, "PUT", `/api/channels/${category.id}/access`, { isRestricted: true, roleIds: [] })).status).toBe(200);
    await gone; if (!owner.connected) await reconnect(owner); await reconnect(member); await forbiddenText(member, owner);
    await db.channel.update({ where: { id: category.id }, data: { isRestricted: false } });
    await joinedText(member, owner);
    gone = onceEvent(member, "disconnect");
    expect((await request(ownerCookie, "PUT", `/api/groups/${groupId}`, { paused: true })).status).toBe(200);
    await gone; if (!owner.connected) await reconnect(owner); await reconnect(member); await forbiddenText(member, owner);
    member.disconnect(); owner.disconnect();
  }, 15000);

  it("очистка DM отзывает typing во всех вкладках и не допускает повторный вход", async () => {
    const convId = `rt-dm-${suffix}`;
    await db.directConversation.create({ data: { id: convId, user1Id: ownerId, user2Id: memberId } });
    const owner = await socket(ownerCookie), member = await socket(memberCookie), otherTab = await socket(memberCookie);
    for (const client of [owner, member, otherTab]) client.emit("join-dm-conv", { convId });
    await sleep(300);
    const before = onceEvent(owner, "dm-typing");
    member.emit("dm-typing", { convId });
    await before;
    const notices = [onceEvent(owner, "dm-purged"), onceEvent(member, "dm-purged"), onceEvent(otherTab, "dm-purged")];
    const res = await request(ownerCookie, "DELETE", `/api/dm/${convId}/purge`);
    expect(res.status).toBe(200);
    await Promise.all(notices);
    expect(owner.connected && member.connected && otherTab.connected).toBe(true);
    let seen = 0;
    const heard = () => { seen += 1; };
    for (const client of [owner, member, otherTab]) {
      client.on("dm-typing", heard);
      client.on("dm-stop-typing", heard);
      client.emit("join-dm-conv", { convId });
    }
    await sleep(300);
    for (const client of [owner, member, otherTab]) {
      client.emit("dm-typing", { convId });
      client.emit("dm-stop-typing", { convId });
    }
    await sleep(350);
    expect(seen).toBe(0);
    for (const client of [owner, member, otherTab]) client.disconnect();
  }, 15000);

});
