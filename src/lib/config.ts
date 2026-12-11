export const PRD_DEFAULTS = {
  venueSlug: "dinkvision-court-club",
  venueName: "DinkVision Court Club",
  timezone: "Asia/Manila",
  slotIntervalMinutes: 60,
  maxSlotsPerBooking: null as number | null,
  bookingWindowDays: 30,
  minNoticeMinutes: 60,
  holdDurationMinutes: 15,
  currency: "PHP",
  defaultHourlyRatePhp: 500,
  defaultRetentionDays: 30,
  privateTokenRetentionDaysAfterEnd: 30,
  adminSessionCookieName: "dv_admin_session",
  adminCsrfCookieName: "dv_admin_csrf",
  bookingSessionCookieName: "dv_booking_token",
} as const;

export function getEnv() {
  const isProdRuntime =
    process.env.VERCEL_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build";

  const rawSmtpHost = (process.env.SMTP_HOST ?? "localhost").trim();
  const smtpHostLower = rawSmtpHost.toLowerCase();
  const isLocalSmtpHost =
    smtpHostLower === "localhost" ||
    smtpHostLower === "127.0.0.1" ||
    smtpHostLower === "::1" ||
    smtpHostLower === "mailpit";
  const isGmailSmtp = smtpHostLower === "smtp.gmail.com";

  const rawSmtpPort = process.env.SMTP_PORT?.trim();
  const parsedSmtpPort = rawSmtpPort ? Number(rawSmtpPort) : 1025;
  const isValidSmtpPort =
    Number.isInteger(parsedSmtpPort) && parsedSmtpPort >= 1 && parsedSmtpPort <= 65535;
  const smtpPort = isValidSmtpPort ? parsedSmtpPort : 1025;

  const rawSmtpSecure = process.env.SMTP_SECURE?.trim().toLowerCase();
  const smtpSecure =
    rawSmtpSecure === "true" || rawSmtpSecure === "1"
      ? true
      : rawSmtpSecure === "false" || rawSmtpSecure === "0"
        ? false
        : smtpPort === 465;

  const rawSmtpRequireTls = process.env.SMTP_REQUIRE_TLS?.trim().toLowerCase();
  const smtpRequireTls =
    rawSmtpRequireTls === "true" || rawSmtpRequireTls === "1"
      ? true
      : rawSmtpRequireTls === "false" || rawSmtpRequireTls === "0"
        ? false
        : !smtpSecure && !isLocalSmtpHost;

  const smtpUser = (process.env.SMTP_USER ?? "").trim();
  const rawSmtpPass = process.env.SMTP_PASS ?? "";
  const smtpPass = isGmailSmtp ? rawSmtpPass.replace(/\s+/g, "") : rawSmtpPass;

  const rawSmtpFrom = (process.env.SMTP_FROM ?? "").trim();
  const smtpFrom =
    rawSmtpFrom ||
    (smtpUser
      ? `BookNPickle <${smtpUser}>`
      : "BookNPickle <no-reply@booknpickle.local>");
  const smtpReplyTo = (process.env.SMTP_REPLY_TO ?? "").trim();

  const rawSmtpPool = process.env.SMTP_POOL?.trim().toLowerCase();
  const smtpPool = rawSmtpPool === "false" || rawSmtpPool === "0" ? false : true;

  const parsedMaxConn = process.env.SMTP_MAX_CONNECTIONS
    ? Number(process.env.SMTP_MAX_CONNECTIONS)
    : NaN;
  const smtpMaxConnections =
    Number.isInteger(parsedMaxConn) && parsedMaxConn >= 1
      ? Math.min(10, Math.max(1, parsedMaxConn))
      : isGmailSmtp
        ? 2
        : 5;

  if (isProdRuntime) {
    const rawDbUrl = process.env.DATABASE_URL?.trim() ?? "";
    if (
      !rawDbUrl ||
      rawDbUrl.includes("YOUR_PROJECT_REF") ||
      rawDbUrl.includes("YOUR_DB_PASSWORD")
    ) {
      throw new Error(
        "DATABASE_URL must be configured with a valid production database connection string.",
      );
    }

    const rawTokenKey = process.env.TOKEN_ENCRYPTION_KEY?.trim() ?? "";
    if (!rawTokenKey || rawTokenKey.startsWith("REPLACE_WITH_")) {
      throw new Error(
        "TOKEN_ENCRYPTION_KEY must be configured with a 64-character hex secret in production.",
      );
    }

    const rawAppBaseUrl = process.env.APP_BASE_URL?.trim() ?? "";
    if (
      rawAppBaseUrl.includes("YOUR-VERCEL-DOMAIN") ||
      rawAppBaseUrl.includes("yourdomain.com")
    ) {
      throw new Error(
        "APP_BASE_URL must be updated from its placeholder value in production.",
      );
    }

    if (
      !rawSmtpHost ||
      isLocalSmtpHost ||
      smtpHostLower.includes("smtp.yourprovider.com") ||
      rawSmtpHost.includes("REPLACE_WITH_")
    ) {
      throw new Error(
        "SMTP_HOST must be configured with a valid production SMTP server (e.g. smtp.gmail.com).",
      );
    }

    if (!isValidSmtpPort) {
      throw new Error("SMTP_PORT must be a valid integer between 1 and 65535 in production.");
    }

    if (isGmailSmtp) {
      if (
        !smtpUser ||
        smtpUser.toLowerCase().includes("yourclub@gmail.com") ||
        smtpUser.includes("REPLACE_WITH_")
      ) {
        throw new Error(
          "SMTP_USER must be configured with your Gmail or Google Workspace address in production.",
        );
      }
      if (!smtpPass || smtpPass.includes("REPLACE_WITH_")) {
        throw new Error(
          "SMTP_PASS must be configured with a valid 16-character Gmail App Password in production.",
        );
      }
    } else if (
      smtpUser &&
      (!smtpPass ||
        smtpPass.includes("REPLACE_WITH_") ||
        smtpPass.includes("YOUR_SMTP_PASSWORD"))
    ) {
      throw new Error(
        "SMTP_PASS must be configured when SMTP_USER is set in production.",
      );
    }

    const smtpFromLower = smtpFrom.toLowerCase();
    if (
      smtpFromLower.includes("yourdomain.com") ||
      smtpFromLower.includes("yourclub@gmail.com") ||
      smtpFromLower.includes(".local>") ||
      smtpFromLower.endsWith(".local")
    ) {
      throw new Error(
        "SMTP_FROM must be updated from its placeholder/local value in production.",
      );
    }
  }

  const databaseUrl =
    process.env.DATABASE_URL ??
    "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_dev";
  const directUrl = process.env.DIRECT_URL || databaseUrl;

  const rawBaseUrl =
    process.env.APP_BASE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "http://localhost:3000");
  const appBaseUrl = rawBaseUrl.replace(/\/+$/, "");

  const parsedPoolMax = process.env.PG_POOL_MAX ? Number(process.env.PG_POOL_MAX) : NaN;
  const pgPoolMax = Number.isFinite(parsedPoolMax)
    ? Math.min(100, Math.max(1, Math.floor(parsedPoolMax)))
    : process.env.VERCEL === "1"
      ? 5
      : 25;

  const pgSsl = (process.env.PG_SSL ?? "auto").trim().toLowerCase();
  const cronSecret = (process.env.CRON_SECRET ?? "").trim();

  const rawInlineFlush = process.env.INLINE_OUTBOX_FLUSH?.trim().toLowerCase();
  const inlineOutboxFlush =
    rawInlineFlush === "true" || rawInlineFlush === "1"
      ? true
      : rawInlineFlush === "false" || rawInlineFlush === "0"
        ? false
        : process.env.VERCEL === "1";

  const isVercel = process.env.VERCEL === "1";

  const parsedStaleSeconds = process.env.WORKER_HEARTBEAT_STALE_SECONDS
    ? Number(process.env.WORKER_HEARTBEAT_STALE_SECONDS)
    : NaN;
  const workerHeartbeatStaleSeconds = Number.isFinite(parsedStaleSeconds)
    ? Math.max(30, Math.floor(parsedStaleSeconds))
    : isVercel
      ? 2400
      : 90;

  return {
    nodeEnv: process.env.NODE_ENV ?? "development",
    databaseUrl,
    directUrl,
    pgPoolMax,
    pgSsl,
    cronSecret,
    testDatabaseUrl:
      process.env.TEST_DATABASE_URL ??
      "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_test",
    loadDatabaseUrl:
      process.env.LOAD_DATABASE_URL ??
      "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_load",
    restoreTestDatabaseUrl:
      process.env.RESTORE_TEST_DATABASE_URL ??
      "postgresql://dinkvision:dinkvision_local_dev@localhost:54329/dinkvision_restore_test",
    appBaseUrl,
    tokenEncryptionKey:
      process.env.TOKEN_ENCRYPTION_KEY ??
      "4c89e1f0a3b7d92e58c1f4a90b7d3e2165a4c8d2f9e0b1a3c7d5e9f2a4b6c8d0",
    backupEncryptionKey:
      process.env.BACKUP_ENCRYPTION_KEY ??
      "9a7c5e3b1d0f8a6c4e2b0d9f7a5c3e1b8d6f4a2c0e9b7d5f3a1c8e6b4d2f0a9c",
    smtpHost: rawSmtpHost,
    smtpPort,
    smtpSecure,
    smtpRequireTls,
    smtpUser,
    smtpPass,
    smtpFrom,
    smtpReplyTo,
    smtpPool,
    smtpMaxConnections,
    adminSessionTtlHours: Math.max(1, Number(process.env.ADMIN_SESSION_TTL_HOURS ?? "12")),
    adminIdleTimeoutMinutes: Math.max(5, Number(process.env.ADMIN_IDLE_TIMEOUT_MINUTES ?? "60")),
    rateLimitBookingPerMin: Math.max(1, Number(process.env.RATE_LIMIT_BOOKING_PER_MIN ?? "15")),
    rateLimitStatusPerMin: Math.max(1, Number(process.env.RATE_LIMIT_STATUS_PER_MIN ?? "60")),
    rateLimitAdminLoginPerMin: Math.max(1, Number(process.env.RATE_LIMIT_ADMIN_LOGIN_PER_MIN ?? "10")),
    workerExpiryIntervalMs: Math.max(1000, Number(process.env.WORKER_EXPIRY_INTERVAL_MS ?? "15000")),
    workerOutboxIntervalMs: Math.max(1000, Number(process.env.WORKER_OUTBOX_INTERVAL_MS ?? "5000")),
    workerRetentionIntervalMs: Math.max(
      60_000,
      Number(process.env.WORKER_RETENTION_INTERVAL_MS ?? "3600000"),
    ),
    workerMaxAttempts: Math.max(1, Number(process.env.WORKER_MAX_ATTEMPTS ?? "5")),
    workerRetryBaseMs: Math.max(500, Number(process.env.WORKER_RETRY_BASE_MS ?? "5000")),
    isVercel,
    inlineOutboxFlush,
    workerHeartbeatStaleSeconds,
    dockerPostgresContainer: process.env.DOCKER_POSTGRES_CONTAINER ?? "dinkvision-postgres",
    postgresAdminUser: process.env.POSTGRES_ADMIN_USER ?? "dinkvision",
  };
}
