import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/config";
import { getPool } from "@/lib/db";
import { ValidationError, jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { MAX_IMAGE_UPLOAD_BYTES } from "@/lib/image-validation";
import { enforceRateLimit } from "@/lib/rate-limit";
import {
  getPrivateBookingReceiptBinary,
  uploadBookingReceipt,
} from "@/lib/booking/service";
import { scheduleOutboxFlush } from "@/lib/email/flush";
import { uuidSchema } from "@/lib/validation";
import { extractBookingToken } from "../status/route";

export const dynamic = "force-dynamic";

function safeInlineFilename(filename: string): string {
  return filename.replace(/["\\\r\n]/g, "") || "receipt.png";
}

export async function GET(req: NextRequest) {
  try {
    const env = getEnv();
    const pool = getPool();
    await enforceRateLimit(req, {
      scope: "public-booking-receipt-get",
      limitPerMinute: env.rateLimitStatusPerMin,
      pool,
    });

    const token = extractBookingToken(req);
    const receiptIdRaw = req.nextUrl.searchParams.get("receiptId");
    const receiptId = receiptIdRaw ? uuidSchema.parse(receiptIdRaw) : undefined;

    const binary = await getPrivateBookingReceiptBinary(pool, token, receiptId);
    return new NextResponse(new Uint8Array(binary.fileData), {
      status: 200,
      headers: {
        "Content-Type": binary.mimeType,
        "Content-Length": String(binary.fileData.byteLength),
        "Content-Disposition": `inline; filename="${safeInlineFilename(binary.originalFilename)}"`,
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const env = getEnv();
    const pool = getPool();
    await enforceRateLimit(req, {
      scope: "public-booking-receipt-upload",
      limitPerMinute: env.rateLimitBookingPerMin,
      pool,
    });

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      throw new ValidationError("Request must be multipart/form-data with an image file.");
    }

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError("Please choose a payment receipt image (PNG, JPEG, or WEBP).");
    }
    if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
      throw new ValidationError("Receipt image must be 4 MB or smaller.");
    }

    const rawRef = formData.get("paymentReference");
    let paymentReference: string | null = null;
    if (typeof rawRef === "string") {
      const trimmed = rawRef.trim();
      if (trimmed.length > 120) {
        throw new ValidationError("Payment reference note must be 120 characters or fewer.");
      }
      paymentReference = trimmed.length > 0 ? trimmed : null;
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const token = extractBookingToken(req);
    const booking = await uploadBookingReceipt(pool, token, {
      buffer,
      originalFilename: file.name || "receipt.png",
      paymentReference,
    });

    scheduleOutboxFlush();
    return jsonNoStore({ booking });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
