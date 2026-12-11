"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertCircle, Loader2, Lock } from "lucide-react";
import { BrandLogo } from "@/components/shared/BrandLogo";

export function AdminLoginForm({ expiredNotice }: { expiredNotice: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(
    expiredNotice ? "Your admin session expired or was signed out. Please sign in again." : null,
  );
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter both your admin email and password.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error?.message ?? "Sign in failed.");
        return;
      }
      router.push("/admin/bookings");
      router.refresh();
    } catch {
      setError("Network error while signing in. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#001F49] px-4 py-10">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 flex justify-center">
          <BrandLogo variant="light" />
        </div>

        <div className="rounded-2xl border border-white/10 bg-white p-6 shadow-xl sm:p-8">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#00766B]">
            <Lock className="h-4 w-4" aria-hidden="true" />
            <span>Staff Administration</span>
          </div>
          <h1 className="mt-2 text-2xl font-extrabold text-[#001F49]">Admin Sign In</h1>
          <p className="mt-1 text-sm text-slate-600">
            Authorized venue staff only. Accounts are provisioned by the venue owner.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="admin-email" className="block text-sm font-semibold text-[#001F49]">
                Admin email
              </label>
              <input
                id="admin-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="staff@booknpickle.local"
                className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3.5 text-sm"
              />
            </div>

            <div>
              <label htmlFor="admin-password" className="block text-sm font-semibold text-[#001F49]">
                Password
              </label>
              <input
                id="admin-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DCE3EC] px-3.5 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#00766B] px-5 text-sm font-bold text-white shadow-sm transition hover:bg-[#005E55] disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>{submitting ? "Signing in..." : "Sign in"}</span>
            </button>
          </form>

          <div className="mt-6 border-t border-[#DCE3EC] pt-4 text-center">
            <Link
              href="/book"
              className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#00766B] hover:underline"
            >
              Back to Player Booking
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
