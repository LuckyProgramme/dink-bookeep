export default function BookingStatusLoading() {
  return (
    <div className="min-h-screen bg-[#F4F7FA]">
      <div className="h-16 border-b border-[#DCE3EC] bg-white" />
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6" aria-busy="true" aria-label="Loading booking status">
        <div className="rounded-2xl border border-[#DCE3EC] bg-white p-6 shadow-sm">
          <div className="h-7 w-52 animate-pulse rounded-lg bg-slate-200" />
          <div className="mt-3 h-4 w-72 animate-pulse rounded bg-slate-200" />
          <div className="mt-6 space-y-3">
            <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
          </div>
        </div>
      </main>
    </div>
  );
}
