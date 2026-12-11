import type { Metadata, Viewport } from "next";
import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import "./globals.css";
import { OfflineBanner } from "@/components/shared/OfflineBanner";

export const metadata: Metadata = {
  title: "BookNPickle — Pickleball Court Booking",
  description:
    "Reserve indoor pickleball courts with live hourly availability, upfront PHP rates, and fast GCash verification.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#F4F7FA] text-[#0F172A] antialiased">
        <OfflineBanner />
        {children}
      </body>
    </html>
  );
}
