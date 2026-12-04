"use client";

import { useEffect, useState } from "react";
import { Download, X, ZoomIn, ZoomOut } from "lucide-react";

export interface ReceiptLightboxData {
  imageUrl: string;
  alt: string;
  filename: string;
  uploadedAtLabel: string;
  sizeLabel: string;
  paymentReference?: string | null;
}

function ReceiptLightboxContent({
  receipt,
  onClose,
}: {
  receipt: ReceiptLightboxData;
  onClose: () => void;
}) {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Payment receipt viewer"
      className="fixed inset-0 z-[60] flex flex-col bg-slate-950/85 backdrop-blur-sm"
      onClick={onClose}
    >
      {/* Top Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#001F49] px-4 py-3 text-white shadow-sm sm:px-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-bold text-white">{receipt.filename}</p>
            {receipt.paymentReference && (
              <span className="inline-flex items-center rounded-full bg-[#00766B] px-2.5 py-0.5 text-xs font-semibold text-white">
                Ref: {receipt.paymentReference}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-300">
            Uploaded {receipt.uploadedAtLabel} ({receipt.sizeLabel})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition hover:bg-white/20"
          >
            {zoomed ? (
              <>
                <ZoomOut className="h-4 w-4" aria-hidden="true" />
                <span>Fit to screen</span>
              </>
            ) : (
              <>
                <ZoomIn className="h-4 w-4" aria-hidden="true" />
                <span>Zoom in</span>
              </>
            )}
          </button>

          <a
            href={receipt.imageUrl}
            download={receipt.filename}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition hover:bg-white/20"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Download</span>
          </a>

          <button
            type="button"
            aria-label="Close receipt viewer"
            onClick={onClose}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-bold text-[#001F49] transition hover:bg-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Scrollable Image Viewport */}
      <div
        className="flex flex-1 items-center justify-center overflow-auto p-4 sm:p-6"
        onClick={onClose}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={receipt.imageUrl}
          alt={receipt.alt}
          onClick={(e) => {
            e.stopPropagation();
            setZoomed((z) => !z);
          }}
          className={
            zoomed
              ? "h-auto max-w-none cursor-zoom-out rounded-lg bg-white shadow-2xl"
              : "max-h-[calc(100vh-7.5rem)] max-w-full cursor-zoom-in rounded-lg bg-white object-contain shadow-2xl"
          }
          style={zoomed ? { minWidth: "min(960px, 150vw)" } : undefined}
        />
      </div>
    </div>
  );
}

export function ReceiptLightboxModal({
  receipt,
  onClose,
}: {
  receipt: ReceiptLightboxData | null;
  onClose: () => void;
}) {
  if (!receipt) {
    return null;
  }

  return <ReceiptLightboxContent key={receipt.imageUrl} receipt={receipt} onClose={onClose} />;
}
