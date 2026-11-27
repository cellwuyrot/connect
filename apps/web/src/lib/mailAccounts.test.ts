import { describe, it, expect } from "vitest";
import {
  parseAccounts,
  getAccount,
  getImapConfig,
  getSmtpConfig,
  getSmtpAuth,
} from "./mailAccounts";

describe("mailAccounts.parseAccounts", () => {
  it("читает строковой пароль и подставляет полный адрес как логин", () => {
    const env = { MAIL_DOMAIN: "example.test", MAIL_ACCOUNTS: JSON.stringify({ info: "secret1" }) };
    const map = parseAccounts(env);
    expect(map.get("info")).toEqual({ user: "info@example.test", pass: "secret1" });
  });

  it("читает объектную форму с явным логином", () => {
    const env = { MAIL_ACCOUNTS: JSON.stringify({ sales: { user: "box5@trioz.ru", pass: "p" } }) };
    expect(parseAccounts(env).get("sales")).toEqual({ user: "box5@trioz.ru", pass: "p" });
  });

  it("не падает на битом JSON", () => {
    expect(parseAccounts({ MAIL_ACCOUNTS: "{oops" }).size).toBe(0);
  });

  it("пусто без переменной", () => {
    expect(parseAccounts({}).size).toBe(0);
  });
});

describe("mailAccounts.getAccount", () => {
  it("явный аккаунт важнее общего пароля", () => {
    const env = {
      MAIL_DOMAIN: "example.test",
      MAIL_ACCOUNTS: JSON.stringify({ info: "explicit" }),
      MAIL_ACCOUNT_PASSWORD: "shared",
    };
    expect(getAccount("info", env)?.pass).toBe("explicit");
  });

  it("общий пароль как fallback с логином = адрес", () => {
    expect(getAccount("support", { MAIL_DOMAIN: "example.test", MAIL_ACCOUNT_PASSWORD: "shared" })).toEqual({
      user: "support@example.test",
      pass: "shared",
    });
  });

  it("не угадывает логин без домена", () => {
    expect(getAccount("support", { MAIL_ACCOUNT_PASSWORD: "shared" })).toBeNull();
  });

  it("null когда ничего не задано", () => {
    expect(getAccount("hr", {})).toBeNull();
  });
});

describe("mailAccounts.getImapConfig", () => {
  it("null без хоста", () => {
    expect(getImapConfig({})).toBeNull();
  });

  it("порт 993 → secure по умолчанию", () => {
    const c = getImapConfig({ MAIL_IMAP_HOST: "imap.trioz.ru" });
    expect(c).toEqual({ host: "imap.trioz.ru", port: 993, secure: true, rejectUnauthorized: true });
  });

  it("явный порт 143 → не secure", () => {
    const c = getImapConfig({ MAIL_IMAP_HOST: "h", MAIL_IMAP_PORT: "143" });
    expect(c?.secure).toBe(false);
  });
});

describe("mailAccounts.getSmtpConfig", () => {
  it("откат на SMTP_HOST проекта", () => {
    const c = getSmtpConfig({ SMTP_HOST: "smtp.example.test", SMTP_PORT: "587" });
    expect(c?.host).toBe("smtp.example.test");
    expect(c?.port).toBe(587);
    expect(c?.secure).toBe(false);
    expect(c?.requireTLS).toBe(true);
  });

  it("отдельный MAIL_SMTP_HOST имеет приоритет", () => {
    const c = getSmtpConfig({ MAIL_SMTP_HOST: "mail.example.test", MAIL_SMTP_PORT: "465", SMTP_HOST: "other" });
    expect(c?.host).toBe("mail.example.test");
  });

  it("null без хоста", () => {
    expect(getSmtpConfig({})).toBeNull();
  });
});

describe("infrastructure SMTP configuration", () => {
  it("does not guess an SMTP port or accept invalid ports", () => {
    expect(getSmtpConfig({ SMTP_HOST: "localhost" })).toBeNull();
    expect(getSmtpConfig({ SMTP_HOST: "localhost", SMTP_PORT: "70000" })).toBeNull();
  });
  it("uses infrastructure credentials when configured", () => {
    expect(getSmtpAuth("noreply", { SMTP_USER: "relay-user", SMTP_PASSWORD: "secret" })).toEqual({ ok: true, auth: { user: "relay-user", pass: "secret" } });
    expect(getSmtpAuth("noreply", { SMTP_USER: "relay-user" }).ok).toBe(false);
  });
  it("never silently enables anonymous relay", () => {
    expect(getSmtpAuth("noreply", {}).ok).toBe(false);
    expect(getSmtpAuth("noreply", { SMTP_AUTH_MODE: "none" })).toEqual({ ok: true, auth: null });
    expect(getSmtpAuth("noreply", { SMTP_AUTH_MODE: "none", SMTP_USER: "user" }).ok).toBe(false);
  });
});
