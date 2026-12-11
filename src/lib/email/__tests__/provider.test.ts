import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getEnv } from "@/lib/config";
import {
  SmtpEmailProvider,
  buildSmtpTransportOptions,
  createConfiguredEmailProvider,
} from "../provider";

describe("buildSmtpTransportOptions", () => {
  it("configures Gmail SMTP port 465 with implicit TLS and pooling", () => {
    const opts = buildSmtpTransportOptions({
      smtpHost: "smtp.gmail.com",
      smtpPort: 465,
      smtpSecure: true,
      smtpRequireTls: false,
      smtpUser: "club@gmail.com",
      smtpPass: "abcdefghijklmnop",
      smtpFrom: "DinkVision Court Club <club@gmail.com>",
      smtpPool: true,
      smtpMaxConnections: 2,
    });

    expect(opts).toMatchObject({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      requireTLS: false,
      pool: true,
      maxConnections: 2,
      maxMessages: Infinity,
      auth: {
        user: "club@gmail.com",
        pass: "abcdefghijklmnop",
      },
    });
  });

  it("configures Gmail SMTP port 587 with STARTTLS required", () => {
    const opts = buildSmtpTransportOptions({
      smtpHost: "smtp.gmail.com",
      smtpPort: 587,
      smtpSecure: false,
      smtpRequireTls: true,
      smtpUser: "club@gmail.com",
      smtpPass: "abcdefghijklmnop",
      smtpFrom: "DinkVision Court Club <club@gmail.com>",
      smtpPool: true,
      smtpMaxConnections: 2,
    });

    expect(opts).toMatchObject({
      host: "smtp.gmail.com",
      port: 587,
      secure: false,
      requireTLS: true,
    });
  });

  it("configures local Mailpit without auth or TLS enforcement", () => {
    const opts = buildSmtpTransportOptions({
      smtpHost: "localhost",
      smtpPort: 1025,
      smtpSecure: false,
      smtpRequireTls: false,
      smtpUser: "",
      smtpPass: "",
      smtpFrom: "DinkVision Court Club <no-reply@dinkvision.local>",
      smtpPool: true,
      smtpMaxConnections: 5,
    });

    expect(opts.host).toBe("localhost");
    expect(opts.port).toBe(1025);
    expect(opts.secure).toBe(false);
    expect(opts.requireTLS).toBe(false);
    expect("auth" in opts).toBe(false);
  });
});

describe("getEnv Gmail SMTP configuration and production guards", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.VERCEL_ENV;
    delete process.env.NEXT_PHASE;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_SECURE;
    delete process.env.SMTP_REQUIRE_TLS;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_FROM;
    delete process.env.SMTP_REPLY_TO;
    delete process.env.SMTP_POOL;
    delete process.env.SMTP_MAX_CONNECTIONS;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("strips spaces from Gmail App Passwords, infers Gmail pool size 2, and derives smtpFrom", () => {
    process.env.SMTP_HOST = "smtp.gmail.com";
    process.env.SMTP_PORT = "465";
    process.env.SMTP_USER = "dinkvision.ph@gmail.com";
    process.env.SMTP_PASS = "abcd efgh ijkl mnop";

    const env = getEnv();
    expect(env.smtpHost).toBe("smtp.gmail.com");
    expect(env.smtpPort).toBe(465);
    expect(env.smtpSecure).toBe(true);
    expect(env.smtpRequireTls).toBe(false);
    expect(env.smtpPass).toBe("abcdefghijklmnop");
    expect(env.smtpFrom).toBe("BookNPickle <dinkvision.ph@gmail.com>");
    expect(env.smtpPool).toBe(true);
    expect(env.smtpMaxConnections).toBe(2);
  });

  it("enforces production SMTP guards and succeeds with valid Gmail SMTP config", () => {
    process.env.VERCEL_ENV = "production";
    process.env.DATABASE_URL = "postgresql://postgres:secret@db.example.supabase.co:6543/postgres";
    process.env.TOKEN_ENCRYPTION_KEY = "0".repeat(64);
    process.env.APP_BASE_URL = "https://book.dinkvision.ph";

    // Rejects default localhost SMTP in production
    expect(() => getEnv()).toThrow(/SMTP_HOST/);

    // Rejects missing Gmail App Password
    process.env.SMTP_HOST = "smtp.gmail.com";
    process.env.SMTP_PORT = "465";
    process.env.SMTP_USER = "dinkvision.ph@gmail.com";
    expect(() => getEnv()).toThrow(/SMTP_PASS/);

    // Rejects .local SMTP_FROM in production
    process.env.SMTP_PASS = "abcd efgh ijkl mnop";
    process.env.SMTP_FROM = "DinkVision <no-reply@dinkvision.local>";
    expect(() => getEnv()).toThrow(/SMTP_FROM/);

    // Passes with valid Gmail SMTP settings and zero Resend keys
    process.env.SMTP_FROM = "DinkVision Court Club <dinkvision.ph@gmail.com>";
    const prodEnv = getEnv();
    expect(prodEnv.smtpHost).toBe("smtp.gmail.com");
    expect(prodEnv.smtpPass).toBe("abcdefghijklmnop");
  });

  it("createConfiguredEmailProvider always returns SmtpEmailProvider", () => {
    const provider = createConfiguredEmailProvider();
    expect(provider).toBeInstanceOf(SmtpEmailProvider);
    expect(provider.name).toBe("smtp");
    provider.close?.();
  });
});
