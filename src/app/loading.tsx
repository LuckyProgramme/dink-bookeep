export default function HomeLoading() {
  return (
    <div className="min-h-screen bg-[#F4F7FA]">
      <div className="h-16 border-b border-[#DCE3EC] bg-white" />
      <main className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6" aria-busy="true" aria-label="Loading booking availability">
        <div className="mb-6 h-44 w-full animate-pulse rounded-2xl bg-[#001F49]/90 sm:h-52" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          <div className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm sm:p-6 lg:col-span-7">
            <div className="h-6 w-40 animate-pulse rounded bg-slate-200" />
            <div className="mt-4 grid grid-cols-4 gap-2 sm:gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-xl bg-slate-200" />
              ))}
            </div>
            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-36 animate-pulse rounded-xl bg-slate-200" />
              ))}
            </div>
            <div className="mt-6 grid grid-cols-3 gap-2 sm:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-11 animate-pulse rounded-lg bg-slate-200" />
              ))}
            </div>
          </div>
          <div className="rounded-2xl border border-[#DCE3EC] bg-white p-4 shadow-sm sm:p-6 lg:col-span-5">
            <div className="h-6 w-44 animate-pulse rounded bg-slate-200" />
            <div className="mt-4 space-y-3">
              <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
              <div className="h-11 animate-pulse rounded-lg bg-slate-200" />
              <div className="h-11 animate-pulse rounded-lg bg-slate-200" />
              <div className="h-11 animate-pulse rounded-lg bg-slate-200" />
              <div className="h-12 animate-pulse rounded-xl bg-slate-300" />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
