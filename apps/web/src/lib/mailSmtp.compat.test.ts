import { afterEach, expect, it, vi } from "vitest";
import net from "node:net";
import { simpleParser } from "mailparser";
import { sendFromMailbox } from "./mailSmtp";
import { getSmtpAuth, getSmtpConfig } from "./mailAccounts";

vi.mock("./mailAccounts", () => ({ getSmtpConfig: vi.fn(), getSmtpAuth: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("sends through a local SMTP relay and parses the resulting MIME message", async () => {
  let captured = "";
  const envelope: string[] = [];
  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    socket.write("220 localhost synthetic SMTP\r\n");
    let buffer = "", data = false;
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let i: number;
      while ((i = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, i); buffer = buffer.slice(i + 2);
        if (data) {
          if (line === ".") { data = false; socket.write("250 queued\r\n"); }
          else captured += (line.startsWith("..") ? line.slice(1) : line) + "\r\n";
        } else if (/^EHLO |^HELO /i.test(line)) socket.write("250-localhost\r\n250 SIZE 10485760\r\n");
        else if (/^MAIL FROM:|^RCPT TO:/i.test(line)) { envelope.push(line); socket.write("250 OK\r\n"); }
        else if (/^DATA$/i.test(line)) { data = true; socket.write("354 send data\r\n"); }
        else if (/^QUIT$/i.test(line)) { socket.end("221 bye\r\n"); }
        else socket.write("250 OK\r\n");
      }
    });
  });
  await new Promise<void>((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test port");
    vi.stubEnv("MAIL_DOMAIN", "example.invalid");
    vi.mocked(getSmtpConfig).mockReturnValue({ host: "127.0.0.1", port: address.port, secure: false, requireTLS: false, rejectUnauthorized: true });
    vi.mocked(getSmtpAuth).mockReturnValue({ ok: true, auth: null });
    const result = await sendFromMailbox("noreply", {
      to: ["reader@example.invalid"], subject: "Проверка связи", text: "Здравствуйте!",
      attachments: [{ filename: "hello.txt", content: Buffer.from("attachment contents"), contentType: "text/plain" }],
    });
    expect(result.ok).toBe(true);
    expect(envelope).toEqual([expect.stringMatching(/noreply@example\.invalid/i), expect.stringMatching(/reader@example\.invalid/i)]);
    const parsed = await simpleParser(captured);
    expect(parsed.subject).toBe("Проверка связи");
    expect(parsed.text?.trim()).toBe("Здравствуйте!");
    expect(parsed.attachments[0].filename).toBe("hello.txt");
    expect(parsed.attachments[0].content.toString()).toBe("attachment contents");
  } finally { await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())); }
}, 10000);
