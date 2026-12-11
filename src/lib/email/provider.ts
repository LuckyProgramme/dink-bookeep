import nodemailer, { type Transporter } from "nodemailer";
import type SMTPPool from "nodemailer/lib/smtp-pool";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { getEnv } from "@/lib/config";

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string;
}

export interface SendEmailResult {
  provider: string;
  providerMessageId: string;
}

export interface EmailProvider {
  readonly name: string;
  send(input: SendEmailInput): Promise<SendEmailResult>;
  verify?(): Promise<void>;
  close?(): void;
}

export interface SmtpProviderConfig {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpRequireTls: boolean;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  smtpReplyTo?: string;
  smtpPool: boolean;
  smtpMaxConnections: number;
}

export function buildSmtpTransportOptions(
  cfg: SmtpProviderConfig,
): SMTPPool.Options | SMTPTransport.Options {
  const base: SMTPTransport.Options = {
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    requireTLS: cfg.smtpRequireTls,
    ...(cfg.smtpUser
      ? {
          auth: {
            user: cfg.smtpUser,
            pass: cfg.smtpPass,
          },
        }
      : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  };

  if (cfg.smtpPool) {
    const pooled: SMTPPool.Options = {
      ...base,
      pool: true,
      maxConnections: cfg.smtpMaxConnections,
      maxMessages: Infinity,
    };
    return pooled;
  }

  return base;
}

export class SmtpEmailProvider implements EmailProvider {
  public readonly name = "smtp";
  private transporter: Transporter;
  private fromAddress: string;
  private replyTo?: string;

  constructor(configOverride?: SmtpProviderConfig) {
    const cfg = configOverride ?? getEnv();
    this.fromAddress = cfg.smtpFrom;
    this.replyTo = cfg.smtpReplyTo?.trim() || undefined;
    this.transporter = nodemailer.createTransport(buildSmtpTransportOptions(cfg));
  }

  async verify(): Promise<void> {
    await this.transporter.verify();
  }

  close(): void {
    this.transporter.close();
  }

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    const info = await this.transporter.sendMail({
      from: this.fromAddress,
      to: input.to,
      ...(this.replyTo ? { replyTo: this.replyTo } : {}),
      subject: input.subject,
      text: input.text,
      html: input.html,
      headers: {
        "X-Idempotency-Key": input.idempotencyKey,
      },
    });
    return {
      provider: this.name,
      providerMessageId: info.messageId || input.idempotencyKey,
    };
  }
}

export function createConfiguredEmailProvider(): EmailProvider {
  return new SmtpEmailProvider();
}
