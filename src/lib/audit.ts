import type { PoolClient } from "pg";
import { redactValue } from "./logger";

export interface AuditInput {
  actorType: "GUEST" | "ADMIN" | "WORKER" | "SYSTEM";
  actorId?: string | null;
  actorLabel: string;
  entityType: string;
  entityId?: string | null;
  bookingId?: string | null;
  action: string;
  reason?: string | null;
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
}

export async function writeAuditEvent(client: PoolClient, input: AuditInput): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (
       actor_type, actor_id, actor_label, entity_type, entity_id, booking_id,
       action, reason, previous_value, new_value, metadata
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb)`,
    [
      input.actorType,
      input.actorId ?? null,
      input.actorLabel,
      input.entityType,
      input.entityId ?? null,
      input.bookingId ?? null,
      input.action,
      input.reason ?? null,
      input.previousValue ? JSON.stringify(redactValue(input.previousValue)) : null,
      input.newValue ? JSON.stringify(redactValue(input.newValue)) : null,
      JSON.stringify(redactValue(input.metadata ?? {})),
    ],
  );
}
