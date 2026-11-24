import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { toApiErrorResponse } from "@/lib/errors";
import { getVenueCustomPaymentQrBinary } from "@/lib/booking/config-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const custom = await getVenueCustomPaymentQrBinary(getPool());
    if (custom) {
      return new NextResponse(new Uint8Array(custom.fileData), {
        status: 200,
        headers: {
          "Content-Type": custom.mimeType,
          "Content-Length": String(custom.fileData.byteLength),
          "Content-Disposition": 'inline; filename="dinkvision-payment-qr"',
          "Cache-Control": "public, max-age=60",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const defaultQrPath = path.join(process.cwd(), "public", "gcash-reference.jpeg");
    const defaultBytes = await fs.readFile(defaultQrPath);
    return new NextResponse(new Uint8Array(defaultBytes), {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": String(defaultBytes.byteLength),
        "Content-Disposition": 'inline; filename="gcash-reference.jpeg"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
