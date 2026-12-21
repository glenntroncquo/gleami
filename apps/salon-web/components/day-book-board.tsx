"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronDownIcon, LockIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { Order, OrderItem } from "@/lib/api/orders/queries";
import type { DayBookDayGroup, DayBookOrderGroup } from "@/lib/day-book/group";
import { cn } from "@/lib/utils";
import type { DayBookViewLabels } from "@/components/day-book-table";

type DayBookBoardProps = {
  days: DayBookDayGroup[];
  closedDates: Set<string>;
  today: string;
  closingDate: string | null;
  onOpenOrder: (order: Order) => void;
  onCloseDay: (date: string) => void;
  labels: DayBookViewLabels & {
    time: string;
    paid: string;
  };
  clientName: (order: Order) => string;
  formatDayTitle: (date: string) => string;
  formatTime: (iso: string | null | undefined) => string;
  statusBadge: (group: DayBookOrderGroup) => ReactNode;
  paymentMethods: (group: DayBookOrderGroup) => ReactNode;
  amountPaid: (group: DayBookOrderGroup) => number;
  paymentLines: (
    group: DayBookOrderGroup,
    dayDate: string,
  ) => Array<{ key: string; label: string; current: boolean }>;
  itemName: (item: OrderItem) => string;
};

export function DayBookBoard({
  days,
  closedDates,
  today,
  closingDate,
  onOpenOrder,
  onCloseDay,
  labels,
  clientName,
  formatDayTitle,
  formatTime,
  statusBadge,
  paymentMethods,
  amountPaid,
  paymentLines,
  itemName,
}: DayBookBoardProps) {
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});

  return (
    <div className="p-3">
      <div className="overflow-hidden rounded-md border">
        {days.map((day) => {
          const expanded = Boolean(expandedDays[day.date]);
          const closed = closedDates.has(day.date);
          const canClose = !closed && day.date <= today;
          return (
            <div key={day.date} className="border-b last:border-b-0">
              <div className="flex h-9 items-center justify-between gap-2 px-2">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 overflow-hidden text-left"
                  onClick={() =>
                    setExpandedDays((prev) => ({ ...prev, [day.date]: !expanded }))
                  }
                >
                  <ChevronDownIcon
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform",
                      !expanded && "-rotate-90",
                    )}
                  />
                  <span className="truncate text-sm font-medium text-foreground">
                    {formatDayTitle(day.date)}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-sm font-medium tabular-nums",
                      day.total > 0 ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    €{day.total.toFixed(2)}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-2">
                  {closed ? (
                    <Badge
                      variant="secondary"
                      className="h-5 shrink-0 bg-emerald-100 px-1.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400"
                    >
                      {labels.closed}
                    </Badge>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      disabled={!canClose || closingDate === day.date}
                      onClick={() => onCloseDay(day.date)}
                    >
                      {labels.closeDay}
                    </Button>
                  )}
                </div>
              </div>
              {expanded && (day.orders.length > 0 || day.corrections.length > 0) ? (
                <DayTickets
                  day={day}
                  closed={closed}
                  onOpenOrder={onOpenOrder}
                  labels={labels}
                  clientName={clientName}
                  formatTime={formatTime}
                  statusBadge={statusBadge}
                  paymentMethods={paymentMethods}
                  amountPaid={amountPaid}
                  paymentLines={paymentLines}
                  itemName={itemName}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DayTickets({
  day,
  closed,
  onOpenOrder,
  labels,
  clientName,
  formatTime,
  statusBadge,
  paymentMethods,
  amountPaid,
  paymentLines,
  itemName,
}: {
  day: DayBookDayGroup;
  closed: boolean;
  onOpenOrder: (order: Order) => void;
  labels: DayBookBoardProps["labels"];
  clientName: (order: Order) => string;
  formatTime: (iso: string | null | undefined) => string;
  statusBadge: (group: DayBookOrderGroup) => ReactNode;
  paymentMethods: (group: DayBookOrderGroup) => ReactNode;
  amountPaid: (group: DayBookOrderGroup) => number;
  paymentLines: (
    group: DayBookOrderGroup,
    dayDate: string,
  ) => Array<{ key: string; label: string; current: boolean }>;
  itemName: (item: OrderItem) => string;
}) {
  const rows = useMemo(() => day.orders, [day.orders]);

  if (rows.length === 0 && day.corrections.length === 0) {
    return null;
  }

  return (
    <div className="border-t">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{labels.time}</TableHead>
            <TableHead>{labels.client}</TableHead>
            <TableHead>{labels.items}</TableHead>
            <TableHead>{labels.method}</TableHead>
            <TableHead>{labels.status}</TableHead>
            <TableHead className="text-right">{labels.paid}</TableHead>
            <TableHead className="w-11" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((group) => {
            const items = group.order.order_item || [];
            const firstItem = items[0] ? itemName(items[0]) : labels.noItems;
            const extra = items.length > 1 ? ` +${items.length - 1}` : "";
            const timeSource =
              group.payments[0]?.paid_at || group.order.date || group.order.created_at;
            const lines = paymentLines(group, day.date);
            const locked =
              closed ||
              (group.payments.length > 0 &&
                group.payments.every((payment) => Boolean(payment.locked_at)));
            return (
              <TableRow
                key={`${day.date}:${group.order.id}`}
                className="cursor-pointer"
                onClick={() => onOpenOrder(group.order)}
              >
                <TableCell className="tabular-nums text-muted-foreground">
                  {formatTime(timeSource)}
                </TableCell>
                <TableCell>
                  <div>{clientName(group.order)}</div>
                  {lines.map((line) => (
                    <div
                      key={line.key}
                      className={cn(
                        "text-xs tabular-nums",
                        line.current ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {line.label}
                    </div>
                  ))}
                </TableCell>
                <TableCell className="text-sm">
                  {firstItem}
                  {extra}
                </TableCell>
                <TableCell>{paymentMethods(group)}</TableCell>
                <TableCell>{statusBadge(group)}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">
                  €{amountPaid(group).toFixed(2)}
                </TableCell>
                <TableCell>
                  {locked ? (
                    <LockIcon className="h-4 w-4 text-muted-foreground" aria-label={labels.locked} />
                  ) : null}
                </TableCell>
              </TableRow>
            );
          })}
          {day.corrections.map((correction) => (
            <TableRow key={correction.id}>
              <TableCell />
              <TableCell className="text-sm">{labels.correction}</TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {correction.reason}
              </TableCell>
              <TableCell />
              <TableCell />
              <TableCell className="text-right tabular-nums">
                €{Number(correction.amount_delta).toFixed(2)}
              </TableCell>
              <TableCell />
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}