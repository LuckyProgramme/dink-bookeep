import { getPool } from "@/lib/db";
import { jsonNoStore, toApiErrorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const pool = getPool();
    await pool.query("SELECT 1");
    const workerRes = await pool.query<{
      worker_name: string;
      last_beat_at: Date;
      status: string;
    }>(`SELECT worker_name, last_beat_at, status FROM worker_heartbeats WHERE worker_name = 'dinkvision-worker'`);

    const beat = workerRes.rows[0];
    const workerAgeSec = beat
      ? Math.max(0, Math.floor((Date.now() - beat.last_beat_at.getTime()) / 1000))
      : null;

    return jsonNoStore({
      status: "ok",
      database: "ok",
      serverNowIso: new Date().toISOString(),
      worker: beat
        ? {
            status: beat.status,
            lastBeatAtIso: beat.last_beat_at.toISOString(),
            ageSeconds: workerAgeSec,
          }
        : null,
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
