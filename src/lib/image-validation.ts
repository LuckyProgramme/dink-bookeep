import crypto from "node:crypto";
import { ValidationError } from "./errors";

export const MAX_IMAGE_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB (safely under Vercel's 4.5 MB serverless payload limit)

export type AllowedImageMime = "image/png" | "image/jpeg" | "image/webp";

export interface ValidatedImageUpload {
  buffer: Buffer;
  mimeType: AllowedImageMime;
  sizeBytes: number;
  sha256Hex: string;
  originalFilename: string;
}

/**
 * Inspects actual file header magic bytes instead of trusting client MIME headers or extensions.
 */
export function detectAllowedImageMime(buf: Buffer): AllowedImageMime | null {
  if (buf.length < 12) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

export function sanitizeFilename(raw: string): string {
  const base = raw.replace(/^.*[\\/]/, "").replace(/[^\w.\- ()]/g, "_").trim();
  if (!base) return "receipt.png";
  return base.slice(0, 120);
}

export function validateImageBuffer(
  buffer: Buffer,
  originalFilename: string,
): ValidatedImageUpload {
  if (buffer.length === 0) {
    throw new ValidationError("Please select an image file to upload.");
  }
  if (buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
    throw new ValidationError("Image file must be 4 MB or smaller.");
  }

  const mimeType = detectAllowedImageMime(buffer);
  if (!mimeType) {
    throw new ValidationError(
      "Unsupported file format. Please upload a valid PNG, JPEG, or WebP screenshot.",
    );
  }

  const sha256Hex = crypto.createHash("sha256").update(buffer).digest("hex");
  return {
    buffer,
    mimeType,
    sizeBytes: buffer.length,
    sha256Hex,
    originalFilename: sanitizeFilename(originalFilename),
  };
}
