import type { ProcessingProgress as Progress } from "@aihot/contracts/site";

export function ProcessingProgress({ progress }: { progress: Progress }) {
  const ratio = progress.total > 0 ? progress.processed / progress.total : 0;
  const percent = Math.round(ratio * 100);
  const format = (value: number) => value.toLocaleString("en-US");
  return (
    <section aria-labelledby="processing-progress" className="card mb-4 px-3.5 py-3 lg:mb-6 lg:px-5 lg:py-4">
      <div className="flex items-center gap-3.5 sm:gap-5">
        <div className="relative size-[68px] shrink-0 sm:size-[76px]" aria-hidden="true">
          <svg viewBox="0 0 80 80" className="size-full -rotate-90 fill-none" focusable="false">
            <circle cx="40" cy="40" r="34" stroke="var(--line-strong)" strokeWidth="5" />
            {ratio > 0 && <circle cx="40" cy="40" r="34" pathLength="100" stroke="var(--accent)" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${ratio * 100} 100`} />}
          </svg>
          <span className="num absolute inset-0 flex items-center justify-center text-[16px] font-semibold text-accent">{progress.total > 0 ? `${percent}%` : "—"}</span>
        </div>
        <div className="min-w-0 flex-1">
          <h2 id="processing-progress" className="text-[13px] font-semibold text-ink sm:text-[14px]">最近 24 小时 · 新闻处理进度</h2>
          <dl className="mt-2 grid grid-cols-3 gap-2 sm:max-w-[480px] sm:gap-6">
            {([
              ["共采集", progress.total, "text-ink"],
              ["已处理", progress.processed, "text-accent"],
              ["待处理", progress.pending, "text-ink-2"],
            ] as const).map(([label, value, color]) => (
              <div key={label}>
                <dt className="text-[11px] text-ink-4 sm:text-[12px]">{label}</dt>
                <dd className={`num mt-0.5 text-[18px] font-semibold leading-tight sm:text-[21px] ${color}`}>{format(value)}<span className="ml-1 text-[10px] font-normal text-ink-4 sm:text-[11px]">条</span></dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <p className="mt-2.5 text-[11px] leading-relaxed text-ink-4 sm:text-[12px]">统计编辑信源；已处理含跳过和未入选，待处理含去重确认。刷新页面可查看最新进度。</p>
      <p className="sr-only">{progress.total > 0 ? `已完成 ${percent}%。` : "最近 24 小时还没有采集到新闻。"}</p>
    </section>
  );
}
