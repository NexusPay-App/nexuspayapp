export default function Loading() {
  return (
    <div className="min-h-dvh bg-gradient-to-br from-[#102729] to-[#0D1718] text-white">
      <div className="mx-auto w-full max-w-[112rem] px-4 py-5 sm:px-6 sm:py-8 md:w-[92%] lg:w-[86%] lg:px-8 2xl:w-[82%]">
        <div className="mb-6 h-5 w-24 animate-pulse rounded bg-white/10" />
        <div className="mb-6 flex items-center gap-3">
          <div className="h-10 w-10 animate-pulse rounded-full bg-white/10" />
          <div className="space-y-2">
            <div className="h-6 w-40 animate-pulse rounded bg-white/10" />
            <div className="h-4 w-64 animate-pulse rounded bg-white/10" />
          </div>
        </div>
        <div className="h-24 animate-pulse rounded-2xl bg-white/5" />
      </div>
    </div>
  );
}
