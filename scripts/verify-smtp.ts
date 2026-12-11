import dotenv from "dotenv";
import { getEnv } from "../src/lib/config";
import { SmtpEmailProvider } from "../src/lib/email/provider";

dotenv.config({ path: ".env.local" });
dotenv.config();

function parseToArg(argv: string[]): string | null {
  const idx = argv.indexOf("--to");
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1]!.trim();
  }
  return null;
}

async function main() {
  const to = parseToArg(process.argv.slice(2));
  const env = getEnv();
  const provider = new SmtpEmailProvider(env);

  console.log("[email:verify] SMTP configuration:", {
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpSecure,
    requireTLS: env.smtpRequireTls,
    pool: env.smtpPool,
    maxConnections: env.smtpMaxConnections,
    from: env.smtpFrom,
    replyTo: env.smtpReplyTo || null,
    user: env.smtpUser || "(none)",
    authConfigured: Boolean(env.smtpUser && env.smtpPass),
  });

  try {
    await provider.verify();
    console.log("[email:verify] SMTP connection and authentication succeeded.");

    if (to) {
      const result = await provider.send({
        to,
        subject: "[DinkVision] Gmail SMTP verification test",
        text: `This is a test email from DinkVision Court Booking sent via ${env.smtpHost}:${env.smtpPort}.`,
        html: `<p>This is a test email from <strong>DinkVision Court Booking</strong> sent via <code>${env.smtpHost}:${env.smtpPort}</code>.</p>`,
        idempotencyKey: `verify-${Date.now()}`,
      });
      console.log("[email:verify] Test email sent successfully:", result);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[email:verify] Verification failed:", message);
    if (env.smtpHost.toLowerCase() === "smtp.gmail.com") {
      console.error(
        "[email:verify] Gmail tip: Enable 2-Step Verification and generate a 16-character App Password at https://myaccount.google.com/apppasswords for SMTP_PASS.",
      );
    }
    process.exitCode = 1;
  } finally {
    provider.close();
  }
}

void main();
