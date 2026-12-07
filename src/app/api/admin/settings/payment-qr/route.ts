import type { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { ValidationError, jsonNoStore, toApiErrorResponse } from "@/lib/errors";
import { MAX_IMAGE_UPLOAD_BYTES } from "@/lib/image-validation";
import { requireAdminSession } from "@/lib/auth/admin";
import {
  resetVenuePaymentQrAdmin,
  uploadVenuePaymentQrAdmin,
} from "@/lib/booking/config-service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminSession(req);

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      throw new ValidationError("Request must be multipart/form-data with a QR image file.");
    }

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError("Please choose a payment QR image (PNG, JPEG, or WEBP).");
    }
    if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
      throw new ValidationError("Payment QR image must be 4 MB or smaller.");
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const venue = await uploadVenuePaymentQrAdmin(getPool(), admin, {
      buffer,
      originalFilename: file.name || "payment-qr.png",
    });

    return jsonNoStore({ venue });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const admin = await requireAdminSession(req);
    const venue = await resetVenuePaymentQrAdmin(getPool(), admin);
    return jsonNoStore({ venue });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
