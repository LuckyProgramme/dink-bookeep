import { NextResponse, type NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { toApiErrorResponse } from "@/lib/errors";
import { requireAdminSession } from "@/lib/auth/admin";
import { getAdminBookingReceiptBinary } from "@/lib/booking/admin-service";
import { uuidSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

function safeInlineFilename(filename: string): string {
  return filename.replace(/["\\\r\n]/g, "") || "receipt.png";
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    await requireAdminSession(req, { requireCsrf: false });
    const { id } = await context.params;
    const bookingId = uuidSchema.parse(id);
    const receiptIdRaw = req.nextUrl.searchParams.get("receiptId");
    const receiptId = receiptIdRaw ? uuidSchema.parse(receiptIdRaw) : undefined;

    const binary = await getAdminBookingReceiptBinary(getPool(), bookingId, receiptId);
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
