import nodemailer, { type Transporter } from "nodemailer";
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
}

export class SmtpEmailProvider implements EmailProvider {
  public readonly name = "smtp";
  private transporter: Transporter;
  private fromAddress: string;

  constructor() {
    const env = getEnv();
    this.fromAddress = env.smtpFrom;
    this.transporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      ...(env.smtpUser
        ? {
            auth: {
              user: env.smtpUser,
              pass: env.smtpPass,
            },
          }
        : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    const info = await this.transporter.sendMail({
      from: this.fromAddress,
      to: input.to,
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

export class ResendEmailProvider implements EmailProvider {
  public readonly name = "resend";
  private apiKey: string;
  private fromAddress: string;

  constructor() {
    const env = getEnv();
    if (!env.resendApiKey) {
      throw new Error("RESEND_API_KEY is required when EMAIL_PROVIDER=resend");
    }
    this.apiKey = env.resendApiKey;
    this.fromAddress = env.smtpFrom;
  }

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.idempotencyKey,
      },
      body: JSON.stringify({
        from: this.fromAddress,
        to: [input.to],
        subject: input.subject,
        text: input.text,
        html: input.html,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      throw new Error(`Resend API error ${res.status}: ${bodyText.slice(0, 200)}`);
    }

    const data = (await res.json()) as { id?: string };
    return {
      provider: this.name,
      providerMessageId: data.id ?? input.idempotencyKey,
    };
  }
}

export function createConfiguredEmailProvider(): EmailProvider {
  const env = getEnv();
  if (env.emailProvider === "resend") {
    return new ResendEmailProvider();
  }
  return new SmtpEmailProvider();
}
