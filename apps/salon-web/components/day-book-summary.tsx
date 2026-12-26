import {
  CheckIcon,
  EuroIcon,
  WalletIcon,
} from "lucide-react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type DayBookDelta = {
  percent: number | null;
  previousLabel: string;
  intent: "positive" | "negative" | "neutral";
};

export type DayBookSeriesPoint = {
  label: string;
  value: number | null;
  display: string;
  active: boolean;
};

type DayBookSummaryItem = {
  label: string;
  value: string;
  delta?: DayBookDelta | null;
  series?: DayBookSeriesPoint[];
  seriesLabel?: string;
  icon: "total" | "outstanding" | "average";
};

const TONES = {
  total: {
    icon: WalletIcon,
    chip: "bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400",
    chart: "#3b82f6",
  },
  outstanding: {
    icon: CheckIcon,
    chip: "bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400",
    chart: "#10b981",
  },
  average: {
    icon: EuroIcon,
    chip: "bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400",
    chart: "#f59e0b",
  },
};

function MonthBars({
  points,
  label,
  color,
}: {
  points: DayBookSeriesPoint[];
  label: string;
  color: string;
}) {
  const max = Math.max(...points.map((point) => point.value ?? 0), 0);

  return (
    <div className="mt-1 flex h-8 w-36" role="group" aria-label={label}>
      {points.map((point) => {
        const share = max > 0 ? Math.max(point.value ?? 0, 0) / max : 0;
        return (
          <Tooltip key={point.label}>
            <TooltipTrigger asChild>
              <div
                className="group flex h-full flex-1 items-end px-px"
                role="img"
                aria-label={`${point.label}: ${point.display}`}
              >
                <div
                  className={cn(
                    "w-full rounded-[2px] transition-opacity group-hover:opacity-100",
                    point.active ? "opacity-100" : "opacity-35",
                  )}
                  style={{ height: `max(2px, ${share * 100}%)`, backgroundColor: color }}
                />
              </div>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              <span className="capitalize">{point.label}</span>{" "}
              <span className="font-semibold tabular-nums">{point.display}</span>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

function Delta({ delta }: { delta?: DayBookDelta | null }) {
  if (!delta) return null;
  const up = (delta.percent ?? 0) > 0;
  const down = (delta.percent ?? 0) < 0;
  const tone =
    delta.intent === "positive"
      ? "text-emerald-600 dark:text-emerald-400"
      : delta.intent === "negative"
        ? "text-destructive"
        : "text-muted-foreground";

  return (
    <span
      className={cn(
        "truncate text-xs font-medium tabular-nums",
        delta.percent == null && "hidden sm:inline",
        tone,
      )}
    >
      {delta.percent == null
        ? delta.previousLabel
        : `${up ? "↑" : down ? "↓" : ""}${Math.abs(delta.percent).toFixed(0)}%`}
    </span>
  );
}

function Item({ item }: { item: DayBookSummaryItem }) {
  const tone = TONES[item.icon];
  const Icon = tone.icon;
  return (
    <div className="flex min-w-0 items-start gap-3">
      <div
        className={cn(
          "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
          tone.chip,
        )}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs text-muted-foreground">{item.label}</div>
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="text-lg font-semibold tabular-nums tracking-tight">
            {item.value}
          </span>
          <Delta delta={item.delta} />
        </div>
        {item.series ? (
          <MonthBars
            points={item.series}
            label={item.seriesLabel || item.label}
            color={tone.chart}
          />
        ) : null}
      </div>
    </div>
  );
}

export function DayBookSummary({ items }: { items: DayBookSummaryItem[] }) {
  return (
    <div className="flex shrink-0 flex-wrap gap-x-10 gap-y-4">
      {items.map((item) => (
        <Item key={item.label} item={item} />
      ))}
    </div>
  );
}

export function monthDelta(
  current: number,
  previous: number | null,
  previousLabel: string,
  upIsGood: boolean,
): DayBookDelta | null {
  if (previous == null) return null;
  if (previous === 0 && current === 0) {
    return { percent: 0, previousLabel, intent: "neutral" };
  }
  if (previous === 0) {
    return { percent: null, previousLabel, intent: "neutral" };
  }
  const percent = ((current - previous) / Math.abs(previous)) * 100;
  const rising = percent > 0.5;
  const falling = percent < -0.5;
  const intent = !rising && !falling ? "neutral" : rising === upIsGood ? "positive" : "negative";
  return { percent, previousLabel, intent };
}

export type { DayBookSummaryItem };
