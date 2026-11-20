"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

export function OfflineBanner() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      aria-live="assertive"
      className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-amber-900 px-4 py-2.5 text-sm font-semibold text-white shadow"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>You appear to be offline. Live court availability and submissions require a connection.</span>
    </div>
  );
}
