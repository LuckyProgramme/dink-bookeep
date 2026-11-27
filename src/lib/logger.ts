const SENSITIVE_KEY_PATTERN =
  /email|phone|mobile|token|password|secret|cookie|authorization|privateurl|private_url|customer_name|customername|fullname|full_name|cancellationnote|cancellation_note|paymentreference|payment_reference/i;

export function redactValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redactValue);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactValue(v);
      }
    }
    return out;
  }
  return value;
}

export function logInfo(message: string, context?: Record<string, unknown>) {
  const entry = {
    level: "info",
    ts: new Date().toISOString(),
    message,
    ...(context ? (redactValue(context) as Record<string, unknown>) : {}),
  };
  console.info(JSON.stringify(entry));
}

export function logWarn(message: string, context?: Record<string, unknown>) {
  const entry = {
    level: "warn",
    ts: new Date().toISOString(),
    message,
    ...(context ? (redactValue(context) as Record<string, unknown>) : {}),
  };
  console.warn(JSON.stringify(entry));
}

export function logError(message: string, context?: Record<string, unknown>) {
  const entry = {
    level: "error",
    ts: new Date().toISOString(),
    message,
    ...(context ? (redactValue(context) as Record<string, unknown>) : {}),
  };
  console.error(JSON.stringify(entry));
}
