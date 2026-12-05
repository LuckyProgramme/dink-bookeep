import type { NotificationEventType, NotificationStatus } from "./types";

export interface OutboxListItem {
  id: string;
  bookingId: string;
  reference: string;
  eventType: NotificationEventType;
  recipientEmail: string;
  subject: string;
  status: NotificationStatus;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  sentAtIso: string | null;
  createdAtIso: string;
}

export interface GroupedOutboxBooking {
  bookingId: string;
  reference: string;
  totalCount: number;
  latestEvent: {
    id: string;
    eventType: NotificationEventType;
    status: NotificationStatus;
    createdAtIso: string;
    sentAtIso: string | null;
    lastError: string | null;
  };
  primaryRecipient: string;
  hasStaffRecipient: boolean;
  statusCounts: Record<NotificationStatus, number>;
  attentionStatus: NotificationStatus;
  latestFailureError: string | null;
  retryableIds: string[];
  items: OutboxListItem[];
}

export interface AuditListItem {
  id: string;
  occurredAtIso: string;
  actorType: string;
  actorLabel: string;
  entityType: string;
  bookingId: string | null;
  reference: string | null;
  action: string;
  reason: string | null;
}

export type AuditScopeFilter = "ALL" | "BOOKINGS" | "SYSTEM";

export type CompressedAuditRow =
  | {
      kind: "BOOKING_GROUP";
      key: string;
      bookingId: string;
      reference: string;
      eventCount: number;
      latestOccurredAtIso: string;
      latestAction: string;
      latestActorType: string;
      latestActorLabel: string;
      latestReason: string | null;
      chronologicalActions: string[];
      events: AuditListItem[];
    }
  | {
      kind: "SYSTEM_EVENT";
      key: string;
      id: string;
      occurredAtIso: string;
      actorType: string;
      actorLabel: string;
      entityType: string;
      action: string;
      reason: string | null;
    };

const STAFF_EVENT_TYPES = new Set<NotificationEventType>([
  "RECEIPT_UPLOADED_ADMIN",
  "CANCELLATION_REQUESTED",
]);

function resolveAttentionStatus(counts: Record<NotificationStatus, number>): NotificationStatus {
  if (counts.FAILED > 0) return "FAILED";
  if (counts.RETRYING > 0) return "RETRYING";
  if (counts.PENDING > 0) return "PENDING";
  if (counts.SENT > 0) return "SENT";
  return "SUPPRESSED";
}

export function groupNotificationsByBooking(
  notifications: OutboxListItem[],
  searchQuery = "",
): GroupedOutboxBooking[] {
  const byBooking = new Map<string, OutboxListItem[]>();

  for (const item of notifications) {
    const existing = byBooking.get(item.bookingId);
    if (existing) {
      existing.push(item);
    } else {
      byBooking.set(item.bookingId, [item]);
    }
  }

  const groups: GroupedOutboxBooking[] = [];

  for (const [bookingId, rawItems] of byBooking.entries()) {
    const items = [...rawItems].sort(
      (a, b) => new Date(b.createdAtIso).getTime() - new Date(a.createdAtIso).getTime(),
    );
    const latest = items[0]!;
    const statusCounts: Record<NotificationStatus, number> = {
      FAILED: 0,
      RETRYING: 0,
      PENDING: 0,
      SENT: 0,
      SUPPRESSED: 0,
    };

    let hasStaffRecipient = false;
    const retryableIds: string[] = [];

    for (const item of items) {
      statusCounts[item.status] += 1;
      if (STAFF_EVENT_TYPES.has(item.eventType)) {
        hasStaffRecipient = true;
      }
      if (item.status === "FAILED" || item.status === "RETRYING") {
        retryableIds.push(item.id);
      }
    }

    const playerItem = items.find((i) => !STAFF_EVENT_TYPES.has(i.eventType));
    const primaryRecipient = playerItem?.recipientEmail ?? latest.recipientEmail;
    const attentionStatus = resolveAttentionStatus(statusCounts);
    const latestFailureError =
      items.find((i) => (i.status === "FAILED" || i.status === "RETRYING") && i.lastError)
        ?.lastError ?? null;

    groups.push({
      bookingId,
      reference: latest.reference,
      totalCount: items.length,
      latestEvent: {
        id: latest.id,
        eventType: latest.eventType,
        status: latest.status,
        createdAtIso: latest.createdAtIso,
        sentAtIso: latest.sentAtIso,
        lastError: latest.lastError,
      },
      primaryRecipient,
      hasStaffRecipient,
      statusCounts,
      attentionStatus,
      latestFailureError,
      retryableIds,
      items,
    });
  }

  groups.sort(
    (a, b) =>
      new Date(b.latestEvent.createdAtIso).getTime() -
      new Date(a.latestEvent.createdAtIso).getTime(),
  );

  const q = searchQuery.trim().toLowerCase();
  if (!q) {
    return groups;
  }

  return groups.filter(
    (g) =>
      g.reference.toLowerCase().includes(q) ||
      g.primaryRecipient.toLowerCase().includes(q) ||
      g.items.some(
        (item) =>
          item.recipientEmail.toLowerCase().includes(q) ||
          item.eventType.toLowerCase().includes(q) ||
          item.subject.toLowerCase().includes(q) ||
          (item.lastError ?? "").toLowerCase().includes(q),
      ),
  );
}

export function buildCompressedAuditRows(
  auditEvents: AuditListItem[],
  scopeFilter: AuditScopeFilter = "ALL",
  searchQuery = "",
): CompressedAuditRow[] {
  const bookingMap = new Map<string, AuditListItem[]>();
  const systemRows: CompressedAuditRow[] = [];

  for (const ev of auditEvents) {
    if (ev.bookingId && ev.reference) {
      const list = bookingMap.get(ev.bookingId);
      if (list) {
        list.push(ev);
      } else {
        bookingMap.set(ev.bookingId, [ev]);
      }
    } else {
      systemRows.push({
        kind: "SYSTEM_EVENT",
        key: `sys:${ev.id}`,
        id: ev.id,
        occurredAtIso: ev.occurredAtIso,
        actorType: ev.actorType,
        actorLabel: ev.actorLabel,
        entityType: ev.entityType,
        action: ev.action,
        reason: ev.reason,
      });
    }
  }

  const bookingRows: CompressedAuditRow[] = [];
  for (const [bookingId, rawEvents] of bookingMap.entries()) {
    const eventsDesc = [...rawEvents].sort((a, b) => {
      const diff = new Date(b.occurredAtIso).getTime() - new Date(a.occurredAtIso).getTime();
      if (diff !== 0) return diff;
      return b.id.localeCompare(a.id);
    });
    const latest = eventsDesc[0]!;
    const latestReason = eventsDesc.find((e) => Boolean(e.reason))?.reason ?? null;

    // Build chronological action progression without repeating consecutive identical actions
    const chronologicalActions: string[] = [];
    for (let i = eventsDesc.length - 1; i >= 0; i--) {
      const act = eventsDesc[i]!.action;
      if (chronologicalActions[chronologicalActions.length - 1] !== act) {
        chronologicalActions.push(act);
      }
    }

    bookingRows.push({
      kind: "BOOKING_GROUP",
      key: `booking:${bookingId}`,
      bookingId,
      reference: latest.reference!,
      eventCount: eventsDesc.length,
      latestOccurredAtIso: latest.occurredAtIso,
      latestAction: latest.action,
      latestActorType: latest.actorType,
      latestActorLabel: latest.actorLabel,
      latestReason,
      chronologicalActions,
      events: eventsDesc,
    });
  }

  let combined: CompressedAuditRow[];
  if (scopeFilter === "BOOKINGS") {
    combined = bookingRows;
  } else if (scopeFilter === "SYSTEM") {
    combined = systemRows;
  } else {
    combined = [...bookingRows, ...systemRows];
  }

  combined.sort((a, b) => {
    const ta = a.kind === "BOOKING_GROUP" ? a.latestOccurredAtIso : a.occurredAtIso;
    const tb = b.kind === "BOOKING_GROUP" ? b.latestOccurredAtIso : b.occurredAtIso;
    return new Date(tb).getTime() - new Date(ta).getTime();
  });

  const q = searchQuery.trim().toLowerCase();
  if (!q) {
    return combined;
  }

  return combined.filter((row) => {
    if (row.kind === "SYSTEM_EVENT") {
      return (
        row.action.toLowerCase().includes(q) ||
        row.actorLabel.toLowerCase().includes(q) ||
        row.entityType.toLowerCase().includes(q) ||
        (row.reason ?? "").toLowerCase().includes(q)
      );
    }
    return (
      row.reference.toLowerCase().includes(q) ||
      row.events.some(
        (ev) =>
          ev.action.toLowerCase().includes(q) ||
          ev.actorLabel.toLowerCase().includes(q) ||
          (ev.reason ?? "").toLowerCase().includes(q),
      )
    );
  });
}
