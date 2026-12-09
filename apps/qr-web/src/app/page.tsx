export default function ComingSoon() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-16">
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 h-[36rem] w-[36rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-peri-soft/70 blur-3xl"
      />

      <div className="relative flex max-w-xl flex-col items-center text-center">
        <div className="mb-8 grid h-16 w-16 grid-cols-2 gap-1.5 rounded-2xl bg-ink p-3 shadow-lg shadow-ink/10">
          <span className="rounded-[5px] border-2 border-white" />
          <span className="rounded-[5px] border-2 border-white" />
          <span className="rounded-[5px] border-2 border-white" />
          <span className="grid grid-cols-2 gap-[3px]">
            <span className="rounded-[2px] bg-peri" />
            <span className="rounded-[2px] bg-peri/50" />
            <span className="rounded-[2px] bg-peri/50" />
            <span className="rounded-[2px] bg-peri" />
          </span>
        </div>

        <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-ink-muted">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-peri motion-reduce:animate-none" />
          Coming soon
        </span>

        <h1 className="text-4xl font-semibold tracking-tightest sm:text-5xl">Dalliss QR</h1>
        <p className="mt-4 text-base leading-relaxed text-ink-muted sm:text-lg">
          Smart QR codes that take you exactly where you need to go. We&apos;re putting the
          finishing touches on it.
        </p>
      </div>

      <footer className="absolute bottom-6 text-xs text-ink-faint">
        © {new Date().getFullYear()} Dalliss
      </footer>
    </main>
  );
}
