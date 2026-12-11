"use client";

import { DateTime } from "luxon";
import { useCallback, useState } from "react";
import { AlertCircle, Lock, Plus, RefreshCw, Trash2 } from "lucide-react";
import { MAX_HOURLY_RATE_PHP, MIN_HOURLY_RATE_PHP } from "@/lib/booking/pricing";
import type { ScheduleConflictItem } from "@/lib/booking/config-service";
import { adminFetch, ClientApiError } from "@/lib/client/admin-api";
import {
  formatClientTimeRange,
  formatClientVenueDate,
  formatPhpHourlyRate,
} from "@/lib/client/format";

export interface CourtAdminItem {
  id: string;
  name: string;
  surfaceLabel: string;
  imageUrl: string | null;
  hourlyRatePhp: number;
  isActive: boolean;
  sortOrder: number;
  rowVersion: number;
  weeklyHours: Array<{
    dayOfWeek: number;
    isOpen: boolean;
    openTime: string;
    closeTime: string;
  }>;
}

export interface CourtBlockItem {
  id: string;
  courtId: string;
  courtName: string;
  startsAtIso: string;
  endsAtIso: string;
  reason: string;
}

export interface ClosureItem {
  id: string;
  courtId: string | null;
  courtName: string;
  closureDate: string;
  isClosed: boolean;
  openTime: string | null;
  closeTime: string | null;
  reason: string;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function CourtsWorkspace({
  initialCourts,
  initialBlocks,
  initialClosures,
  timezone,
  todayLocal,
}: {
  initialCourts: CourtAdminItem[];
  initialBlocks: CourtBlockItem[];
  initialClosures: ClosureItem[];
  timezone: string;
  todayLocal: string;
}) {
  const [courts, setCourts] = useState<CourtAdminItem[]>(initialCourts);
  const [blocks, setBlocks] = useState<CourtBlockItem[]>(initialBlocks);
  const [closures, setClosures] = useState<ClosureItem[]>(initialClosures);

  const [selectedCourtId, setSelectedCourtId] = useState(initialCourts[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<ScheduleConflictItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Add Court Form
  const [newCourtName, setNewCourtName] = useState("");
  const [newCourtSurface, setNewCourtSurface] = useState("Indoor court");
  const [newCourtRate, setNewCourtRate] = useState("500");

  // Court Inline Pricing Drafts
  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialCourts.map((c) => [c.id, String(c.hourlyRatePhp)])),
  );

  // Court Hours Draft
  const selectedCourt = courts.find((c) => c.id === selectedCourtId) ?? courts[0] ?? null;
  const [hoursDraft, setHoursDraft] = useState(selectedCourt?.weeklyHours ?? []);

  // Create Block Form
  const [blockCourtId, setBlockCourtId] = useState(initialCourts[0]?.id ?? "");
  const [blockDate, setBlockDate] = useState(todayLocal);
  const [blockStartTime, setBlockStartTime] = useState("12:00");
  const [blockEndTime, setBlockEndTime] = useState("13:00");
  const [blockReason, setBlockReason] = useState("");

  // Create Closure Form
  const [closureCourtId, setClosureCourtId] = useState<string>("");
  const [closureDate, setClosureDate] = useState(todayLocal);
  const [closureIsClosed, setClosureIsClosed] = useState(true);
  const [closureOpenTime, setClosureOpenTime] = useState("08:00");
  const [closureCloseTime, setClosureCloseTime] = useState("18:00");
  const [closureReason, setClosureReason] = useState("");

  const refreshAll = useCallback(async () => {
    const [cRes, bRes, clRes] = await Promise.all([
      adminFetch<{ courts: CourtAdminItem[] }>("/api/admin/courts"),
      adminFetch<{ blocks: CourtBlockItem[] }>("/api/admin/blocks"),
      adminFetch<{ closures: ClosureItem[] }>("/api/admin/closures"),
    ]);
    setCourts(cRes.courts);
    setBlocks(bRes.blocks);
    setClosures(clRes.closures);
    setRateDrafts(Object.fromEntries(cRes.courts.map((c) => [c.id, String(c.hourlyRatePhp)])));
    const active = cRes.courts.find((c) => c.id === selectedCourtId) ?? cRes.courts[0];
    if (active) {
      setSelectedCourtId(active.id);
      setHoursDraft(active.weeklyHours);
    }
  }, [selectedCourtId]);

  const handleApiError = (err: unknown) => {
    setNotice(null);
    if (err instanceof ClientApiError) {
      setError(err.message);
      const list = err.details?.conflicts;
      if (Array.isArray(list)) {
        setConflicts(list as ScheduleConflictItem[]);
      } else {
        setConflicts([]);
      }
    } else {
      setError(err instanceof Error ? err.message : "Operation failed.");
      setConflicts([]);
    }
  };

  const handleToggleCourtActive = async (court: CourtAdminItem) => {
    setBusy(true);
    setError(null);
    setConflicts([]);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/courts/${court.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          rowVersion: court.rowVersion,
          isActive: !court.isActive,
        }),
      });
      setNotice(`${court.name} is now ${!court.isActive ? "active" : "inactive"}.`);
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const parseWholePesoRate = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    if (
      !Number.isInteger(parsed) ||
      parsed < MIN_HOURLY_RATE_PHP ||
      parsed > MAX_HOURLY_RATE_PHP
    ) {
      return null;
    }
    return parsed;
  };

  const handleSaveCourtRate = async (court: CourtAdminItem) => {
    setError(null);
    setConflicts([]);
    setNotice(null);
    const parsedRate = parseWholePesoRate(rateDrafts[court.id] ?? "");
    if (parsedRate === null) {
      setError(
        `Hourly rate for ${court.name} must be a whole peso amount between ₱${MIN_HOURLY_RATE_PHP} and ₱${MAX_HOURLY_RATE_PHP.toLocaleString("en-PH")}.`,
      );
      return;
    }

    setBusy(true);
    try {
      await adminFetch(`/api/admin/courts/${court.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          rowVersion: court.rowVersion,
          hourlyRatePhp: parsedRate,
        }),
      });
      setNotice(`Updated ${court.name} hourly rate to ${formatPhpHourlyRate(parsedRate)}.`);
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleAddCourt = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setConflicts([]);
    setNotice(null);
    const parsedRate = parseWholePesoRate(newCourtRate);
    if (parsedRate === null) {
      setError(
        `Hourly rate must be a whole peso amount between ₱${MIN_HOURLY_RATE_PHP} and ₱${MAX_HOURLY_RATE_PHP.toLocaleString("en-PH")}.`,
      );
      return;
    }

    setBusy(true);
    try {
      await adminFetch("/api/admin/courts", {
        method: "POST",
        body: JSON.stringify({
          name: newCourtName.trim(),
          surfaceLabel: newCourtSurface.trim(),
          imageUrl: "/brand/court-01.jpg",
          hourlyRatePhp: parsedRate,
          isActive: true,
          sortOrder: courts.length + 1,
        }),
      });
      setNewCourtName("");
      setNewCourtRate("500");
      setNotice(
        `New court added at ${formatPhpHourlyRate(parsedRate)} with default daily 06:00–22:00 operating hours.`,
      );
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWeeklyHours = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourt) return;
    setBusy(true);
    setError(null);
    setConflicts([]);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/courts/${selectedCourt.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          rowVersion: selectedCourt.rowVersion,
          weeklyHours: hoursDraft,
        }),
      });
      setNotice(`Saved weekly hours for ${selectedCourt.name}.`);
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setConflicts([]);
    setNotice(null);
    try {
      const startDt = DateTime.fromISO(`${blockDate}T${blockStartTime}:00`, { zone: timezone });
      const endDt = DateTime.fromISO(`${blockDate}T${blockEndTime}:00`, { zone: timezone });
      if (!startDt.isValid || !endDt.isValid) {
        throw new Error("Invalid block date or time.");
      }
      await adminFetch("/api/admin/blocks", {
        method: "POST",
        body: JSON.stringify({
          courtId: blockCourtId,
          startsAt: startDt.toUTC().toISO(),
          endsAt: endDt.toUTC().toISO(),
          reason: blockReason.trim(),
        }),
      });
      setBlockReason("");
      setNotice("Court blocked period created.");
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleReleaseBlock = async (id: string) => {
    setBusy(true);
    setError(null);
    setConflicts([]);
    try {
      await adminFetch(`/api/admin/blocks/${id}`, { method: "DELETE" });
      setNotice("Blocked period released.");
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateClosure = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setConflicts([]);
    setNotice(null);
    try {
      await adminFetch("/api/admin/closures", {
        method: "POST",
        body: JSON.stringify({
          courtId: closureCourtId || null,
          closureDate,
          isClosed: closureIsClosed,
          openTime: closureIsClosed ? null : closureOpenTime,
          closeTime: closureIsClosed ? null : closureCloseTime,
          reason: closureReason.trim(),
        }),
      });
      setClosureReason("");
      setNotice("Special closure saved.");
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteClosure = async (id: string) => {
    setBusy(true);
    setError(null);
    setConflicts([]);
    try {
      await adminFetch(`/api/admin/closures/${id}`, { method: "DELETE" });
      setNotice("Special closure removed.");
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#001F49] sm:text-3xl">Courts &amp; Blocks</h1>
          <p className="text-sm text-slate-600">
            Configure active courts, weekly hours, special closures, and dated maintenance blocks ({timezone}).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshAll()}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#DCE3EC] bg-white px-4 text-sm font-semibold text-[#001F49] hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" />
          <span>Refresh</span>
        </button>
      </div>

      {notice && (
        <div role="status" className="rounded-xl border border-[#00A99A] bg-[#E6F7F5] p-3.5 text-sm font-semibold text-[#005E55]">
          {notice}
        </div>
      )}

      {error && (
        <div role="alert" className="space-y-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-950">
          <div className="flex items-start gap-2 font-bold">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{error}</span>
          </div>
          {conflicts.length > 0 && (
            <div className="rounded-lg border border-rose-200 bg-white p-3">
              <p className="text-xs font-bold uppercase tracking-wide text-rose-900">
                Conflicting reservations / blocks ({conflicts.length})
              </p>
              <ul className="mt-2 space-y-1.5 text-xs">
                {conflicts.map((c) => (
                  <li key={`${c.kind}-${c.id}`} className="flex flex-wrap justify-between gap-2 border-b border-rose-100 pb-1 last:border-0">
                    <span className="font-bold text-[#001F49]">
                      {c.summary} — {c.courtName}
                    </span>
                    <span className="text-slate-700">
                      {formatClientVenueDate(c.startsAtIso, timezone)}{" "}
                      {formatClientTimeRange(c.startsAtIso, c.endsAtIso, timezone)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Courts List + Add Court */}
      <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
        <h2 className="text-lg font-extrabold text-[#001F49]">Courts</h2>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {courts.map((c) => (
            <div
              key={c.id}
              className={`rounded-xl border p-4 ${
                c.id === selectedCourt?.id ? "border-[#00766B] bg-[#E6F7F5]/30" : "border-[#DCE3EC]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-[#001F49]">{c.name}</h3>
                  <p className="text-xs text-slate-600">
                    {c.surfaceLabel} •{" "}
                    <span className="font-bold text-[#005E55]">
                      {formatPhpHourlyRate(c.hourlyRatePhp)}
                    </span>
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                    c.isActive ? "bg-[#E6F7F5] text-[#005E55]" : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {c.isActive ? "Active" : "Inactive"}
                </span>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSaveCourtRate(c);
                }}
                className="mt-3 flex items-end gap-2 border-t border-[#DCE3EC] pt-3"
              >
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor={`court-rate-${c.id}`}
                    className="block text-[11px] font-bold uppercase tracking-wide text-slate-600"
                  >
                    Hourly rate (₱)
                  </label>
                  <input
                    id={`court-rate-${c.id}`}
                    type="number"
                    min={MIN_HOURLY_RATE_PHP}
                    max={MAX_HOURLY_RATE_PHP}
                    step={1}
                    inputMode="numeric"
                    required
                    value={rateDrafts[c.id] ?? String(c.hourlyRatePhp)}
                    onChange={(e) =>
                      setRateDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))
                    }
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-[#DCE3EC] bg-white px-2.5 text-sm font-semibold text-[#001F49]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={
                    busy ||
                    (rateDrafts[c.id] ?? String(c.hourlyRatePhp)).trim() ===
                      String(c.hourlyRatePhp)
                  }
                  className="inline-flex min-h-[38px] shrink-0 items-center rounded-lg bg-[#00766B] px-3 text-xs font-bold text-white hover:bg-[#005E55] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Save rate
                </button>
              </form>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCourtId(c.id);
                    setHoursDraft(c.weeklyHours);
                  }}
                  className="min-h-[40px] rounded-lg border border-[#DCE3EC] bg-white px-3 text-xs font-bold text-[#001F49]"
                >
                  Edit hours
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleCourtActive(c)}
                  className="min-h-[40px] rounded-lg border border-[#DCE3EC] bg-white px-3 text-xs font-bold text-[#001F49] hover:bg-slate-50"
                >
                  {c.isActive ? "Disable court" : "Enable court"}
                </button>
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleAddCourt} className="mt-5 flex flex-wrap items-end gap-3 border-t border-[#DCE3EC] pt-4">
          <div>
            <label htmlFor="new-court-name" className="block text-xs font-bold text-[#001F49]">
              New court name
            </label>
            <input
              id="new-court-name"
              type="text"
              required
              value={newCourtName}
              onChange={(e) => setNewCourtName(e.target.value)}
              placeholder="e.g. Court 04"
              className="mt-1 min-h-[44px] rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="new-court-surface" className="block text-xs font-bold text-[#001F49]">
              Surface label
            </label>
            <input
              id="new-court-surface"
              type="text"
              required
              value={newCourtSurface}
              onChange={(e) => setNewCourtSurface(e.target.value)}
              className="mt-1 min-h-[44px] rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="new-court-rate" className="block text-xs font-bold text-[#001F49]">
              Hourly rate (₱)
            </label>
            <input
              id="new-court-rate"
              type="number"
              min={MIN_HOURLY_RATE_PHP}
              max={MAX_HOURLY_RATE_PHP}
              step={1}
              inputMode="numeric"
              required
              value={newCourtRate}
              onChange={(e) => setNewCourtRate(e.target.value)}
              className="mt-1 min-h-[44px] w-32 rounded-lg border border-[#DCE3EC] px-3 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#00766B] px-4 text-sm font-bold text-white hover:bg-[#005E55]"
          >
            <Plus className="h-4 w-4" />
            <span>Add court</span>
          </button>
        </form>
      </section>

      {/* Weekly Operating Hours Editor */}
      {selectedCourt && (
        <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
          <h2 className="text-lg font-extrabold text-[#001F49]">
            Weekly Operating Hours — {selectedCourt.name}
          </h2>
          <form onSubmit={handleSaveWeeklyHours} className="mt-4 space-y-2.5">
            {hoursDraft.map((row, idx) => (
              <div
                key={row.dayOfWeek}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-[#DCE3EC] bg-slate-50 px-3 py-2 text-sm"
              >
                <span className="w-24 font-bold text-[#001F49]">{DAY_NAMES[row.dayOfWeek]}</span>
                <label className="inline-flex min-h-[44px] items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={row.isOpen}
                    onChange={(e) => {
                      const next = [...hoursDraft];
                      next[idx] = { ...row, isOpen: e.target.checked };
                      setHoursDraft(next);
                    }}
                    className="h-4 w-4"
                  />
                  <span>Open</span>
                </label>
                <input
                  type="time"
                  aria-label={`${DAY_NAMES[row.dayOfWeek]} opening time`}
                  disabled={!row.isOpen}
                  value={row.openTime}
                  onChange={(e) => {
                    const next = [...hoursDraft];
                    next[idx] = { ...row, openTime: e.target.value };
                    setHoursDraft(next);
                  }}
                  className="min-h-[40px] rounded-lg border border-[#DCE3EC] bg-white px-2.5 text-sm disabled:opacity-50"
                />
                <span>to</span>
                <input
                  type="time"
                  aria-label={`${DAY_NAMES[row.dayOfWeek]} closing time`}
                  disabled={!row.isOpen}
                  value={row.closeTime}
                  onChange={(e) => {
                    const next = [...hoursDraft];
                    next[idx] = { ...row, closeTime: e.target.value };
                    setHoursDraft(next);
                  }}
                  className="min-h-[40px] rounded-lg border border-[#DCE3EC] bg-white px-2.5 text-sm disabled:opacity-50"
                />
              </div>
            ))}
            <button
              type="submit"
              disabled={busy}
              className="mt-2 inline-flex min-h-[44px] items-center rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white hover:bg-[#005E55]"
            >
              Save operating hours
            </button>
          </form>
        </section>
      )}

      {/* Dated Blocked Periods + Special Closures */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
          <h2 className="text-lg font-extrabold text-[#001F49]">Dated Blocked Periods</h2>
          <p className="text-xs text-slate-600">
            Block intervals for maintenance or events. Rejects overlaps with existing bookings.
          </p>

          <form onSubmit={handleCreateBlock} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="block-court" className="block text-xs font-bold text-[#001F49]">
                  Court
                </label>
                <select
                  id="block-court"
                  value={blockCourtId}
                  onChange={(e) => setBlockCourtId(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
                >
                  {courts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="block-date" className="block text-xs font-bold text-[#001F49]">
                  Date ({timezone})
                </label>
                <input
                  id="block-date"
                  type="date"
                  required
                  value={blockDate}
                  onChange={(e) => setBlockDate(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="block-start" className="block text-xs font-bold text-[#001F49]">
                  Start
                </label>
                <input
                  id="block-start"
                  type="time"
                  required
                  value={blockStartTime}
                  onChange={(e) => setBlockStartTime(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="block-end" className="block text-xs font-bold text-[#001F49]">
                  End
                </label>
                <input
                  id="block-end"
                  type="time"
                  required
                  value={blockEndTime}
                  onChange={(e) => setBlockEndTime(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
                />
              </div>
            </div>
            <div>
              <label htmlFor="block-reason" className="block text-xs font-bold text-[#001F49]">
                Block reason
              </label>
              <input
                id="block-reason"
                type="text"
                required
                minLength={3}
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value)}
                placeholder="e.g. LED fixture replacement"
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#001F49] px-4 text-sm font-bold text-white hover:bg-[#001533]"
            >
              <Lock className="h-4 w-4" />
              <span>Create blocked period</span>
            </button>
          </form>

          <ul className="mt-5 space-y-2 border-t border-[#DCE3EC] pt-4 text-xs">
            {blocks.length === 0 ? (
              <li className="text-slate-500">No active blocked periods.</li>
            ) : (
              blocks.map((bl) => (
                <li
                  key={bl.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#DCE3EC] bg-slate-50 p-3"
                >
                  <div>
                    <p className="font-bold text-[#001F49]">
                      {bl.courtName} • {bl.reason}
                    </p>
                    <p className="text-slate-600">
                      {formatClientVenueDate(bl.startsAtIso, timezone)}{" "}
                      {formatClientTimeRange(bl.startsAtIso, bl.endsAtIso, timezone)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleReleaseBlock(bl.id)}
                    aria-label={`Release block ${bl.reason}`}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 font-bold text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Release</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </section>

        <section className="rounded-2xl border border-[#DCE3EC] bg-white p-5 shadow-sm">
          <h2 className="text-lg font-extrabold text-[#001F49]">Special Closures</h2>
          <p className="text-xs text-slate-600">
            Override operating hours for holidays or full-day closures (venue-wide or per court).
          </p>

          <form onSubmit={handleCreateClosure} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="closure-court" className="block text-xs font-bold text-[#001F49]">
                  Scope
                </label>
                <select
                  id="closure-court"
                  value={closureCourtId}
                  onChange={(e) => setClosureCourtId(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
                >
                  <option value="">All courts (Venue-wide)</option>
                  {courts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="closure-date" className="block text-xs font-bold text-[#001F49]">
                  Date ({timezone})
                </label>
                <input
                  id="closure-date"
                  type="date"
                  required
                  value={closureDate}
                  onChange={(e) => setClosureDate(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
                />
              </div>
            </div>

            <label className="inline-flex min-h-[40px] items-center gap-2 text-sm font-semibold text-[#001F49]">
              <input
                type="checkbox"
                checked={closureIsClosed}
                onChange={(e) => setClosureIsClosed(e.target.checked)}
                className="h-4 w-4"
              />
              <span>Closed all day</span>
            </label>

            {!closureIsClosed && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="closure-open" className="block text-xs font-bold text-[#001F49]">
                    Special open
                  </label>
                  <input
                    id="closure-open"
                    type="time"
                    value={closureOpenTime}
                    onChange={(e) => setClosureOpenTime(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="closure-close" className="block text-xs font-bold text-[#001F49]">
                    Special close
                  </label>
                  <input
                    id="closure-close"
                    type="time"
                    value={closureCloseTime}
                    onChange={(e) => setClosureCloseTime(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="closure-reason" className="block text-xs font-bold text-[#001F49]">
                Reason
              </label>
              <input
                id="closure-reason"
                type="text"
                required
                minLength={3}
                value={closureReason}
                onChange={(e) => setClosureReason(e.target.value)}
                placeholder="e.g. Public holiday / Resurfacing"
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[44px] items-center rounded-xl bg-[#001F49] px-4 text-sm font-bold text-white hover:bg-[#001533]"
            >
              Add special closure
            </button>
          </form>

          <ul className="mt-5 space-y-2 border-t border-[#DCE3EC] pt-4 text-xs">
            {closures.length === 0 ? (
              <li className="text-slate-500">No special closures configured.</li>
            ) : (
              closures.map((cl) => (
                <li
                  key={cl.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#DCE3EC] bg-slate-50 p-3"
                >
                  <div>
                    <p className="font-bold text-[#001F49]">
                      {cl.closureDate} • {cl.courtName}
                    </p>
                    <p className="text-slate-600">
                      {cl.isClosed ? "Closed all day" : `Hours: ${cl.openTime}–${cl.closeTime}`} —{" "}
                      {cl.reason}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteClosure(cl.id)}
                    aria-label={`Remove closure ${cl.closureDate}`}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 font-bold text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </section>
      </div>
    </div>
  );
}
