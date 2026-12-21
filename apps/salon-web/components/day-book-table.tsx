"use client";

import type { ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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

export type DayBookViewLabels = {
  empty: string;
  closeDay: string;
  closed: string;
  open: string;
  unpaid: string;
  lock: string;
  locked: string;
  refund: string;
  correction: string;
  date: string;
  client: string;
  status: string;
  price: string;
  amountPaid: string;
  method: string;
  items: string;
  noItems: string;
};

type DayBookTableProps = {
  days: DayBookDayGroup[];
  closedDates: Set<string>;
  collapsedDays: Record<string, boolean>;
  selectedOrderIds: Record<string, boolean>;
  onToggleDay: (date: string) => void;
  onToggleOrderSelection: (orderId: string, checked: boolean) => void;
  onToggleDayOrders: (orderIds: string[], checked: boolean) => void;
  onOpenOrder: (order: Order) => void;
  onCloseDay: (date: string) => void;
  closingDate: string | null;
  today: string;
  labels: DayBookViewLabels;
  clientName: (order: Order) => string;
  methodLabel: (method: string | null) => string;
  formatDayTitle: (date: string) => string;
  statusBadge: (group: DayBookOrderGroup) => ReactNode;
  paymentMethods: (group: DayBookOrderGroup) => ReactNode;
  orderTotal: (order: Order) => number;
  amountPaid: (group: DayBookOrderGroup) => number;
  paymentLines: (
    group: DayBookOrderGroup,
    dayDate: string,
  ) => Array<{ key: string; label: string; current: boolean }>;
  itemName: (item: OrderItem) => string;
};

export function DayBookTable({
  days,
  closedDates,
  collapsedDays,
  selectedOrderIds,
  onToggleDay,
  onToggleOrderSelection,
  onToggleDayOrders,
  onOpenOrder,
  onCloseDay,
  closingDate,
  today,
  labels,
  clientName,
  methodLabel,
  formatDayTitle,
  statusBadge,
  paymentMethods,
  orderTotal,
  amountPaid,
  paymentLines,
  itemName,
}: DayBookTableProps) {
  return (
    <Table>
      <TableHeader className="sticky top-0 bg-background z-10">
        <TableRow>
          <TableHead className="w-11" />
          <TableHead>{labels.client}</TableHead>
          <TableHead>{labels.amountPaid}</TableHead>
          <TableHead>{labels.method}</TableHead>
          <TableHead>{labels.status}</TableHead>
          <TableHead>{labels.price}</TableHead>
          <TableHead>{labels.items}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {days.map((day) => {
          const empty = day.orders.length === 0 && day.corrections.length === 0;
          const collapsed = collapsedDays[day.date] ?? empty;
          const closed = closedDates.has(day.date);
          return (
            <DayRows
              key={day.date}
              day={day}
              collapsed={collapsed}
              closed={closed}
              selectedOrderIds={selectedOrderIds}
              onToggleDay={onToggleDay}
              onToggleOrderSelection={onToggleOrderSelection}
              onToggleDayOrders={onToggleDayOrders}
              onOpenOrder={onOpenOrder}
              onCloseDay={onCloseDay}
              closingDate={closingDate}
              today={today}
              labels={labels}
              clientName={clientName}
              methodLabel={methodLabel}
              formatDayTitle={formatDayTitle}
              statusBadge={statusBadge}
              paymentMethods={paymentMethods}
              orderTotal={orderTotal}
              amountPaid={amountPaid}
              paymentLines={paymentLines}
              itemName={itemName}
            />
          );
        })}
      </TableBody>
    </Table>
  );
}

function DayRows({
  day,
  collapsed,
  closed,
  selectedOrderIds,
  onToggleDay,
  onToggleOrderSelection,
  onToggleDayOrders,
  onOpenOrder,
  onCloseDay,
  closingDate,
  today,
  labels,
  clientName,
  methodLabel,
  formatDayTitle,
  statusBadge,
  paymentMethods,
  orderTotal,
  amountPaid,
  paymentLines,
  itemName,
}: {
  day: DayBookDayGroup;
  collapsed: boolean;
  closed: boolean;
} & Omit<DayBookTableProps, "days" | "closedDates" | "collapsedDays">) {
  const orderIds = day.orders.map((group) => group.order.id);
  const selectedCount = orderIds.filter((id) => selectedOrderIds[id]).length;
  const allSelected = orderIds.length > 0 && selectedCount === orderIds.length;
  const someSelected = selectedCount > 0 && selectedCount < orderIds.length;

  return (
    <>
      <TableRow className="bg-muted/60 hover:bg-muted/60">
        <TableCell className="w-11 px-2 text-center">
          <Checkbox
            checked={allSelected || (someSelected && "indeterminate")}
            disabled={orderIds.length === 0}
            onCheckedChange={(value) => onToggleDayOrders(orderIds, Boolean(value))}
            aria-label={day.date}
          />
        </TableCell>
        <TableCell colSpan={6} className="py-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className="flex cursor-pointer items-center gap-2 text-sm font-semibold"
              onClick={() => onToggleDay(day.date)}
            >
              <ChevronDownIcon
                className={cn(
                  "h-4 w-4 transition-transform",
                  collapsed && "-rotate-90",
                )}
              />
              <span>{formatDayTitle(day.date)}</span>
              <span className="text-sm font-semibold tabular-nums">
                €{day.total.toFixed(2)}
              </span>
              <span className="text-xs font-medium text-muted-foreground tabular-nums">
                {day.orders.length}
              </span>
            </button>
            <div className="flex items-center gap-2">
              {closed ? (
                <Badge variant="secondary">{labels.closed}</Badge>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={day.date > today || closingDate === day.date}
                  onClick={() => onCloseDay(day.date)}
                >
                  {labels.closeDay}
                </Button>
              )}
            </div>
          </div>
        </TableCell>
      </TableRow>
      {collapsed || (day.orders.length === 0 && day.corrections.length === 0)
        ? null
        : (
            <>
              {day.orders.map((group) => {
                const items = group.order.order_item || [];
                const lines = paymentLines(group, day.date);
                return (
                  <TableRow
                    key={`${day.date}:${group.order.id}`}
                    className="cursor-pointer"
                    onClick={(event) => {
                      const target = event.target as HTMLElement;
                      if (target.closest('[role="checkbox"]') || target.closest("button")) return;
                      onOpenOrder(group.order);
                    }}
                  >
                    <TableCell className="w-11 px-2 text-center">
                      <Checkbox
                        checked={Boolean(selectedOrderIds[group.order.id])}
                        onCheckedChange={(value) =>
                          onToggleOrderSelection(group.order.id, Boolean(value))
                        }
                        aria-label={labels.client}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Avatar className="size-7 shrink-0">
                          <AvatarFallback className="text-[10px] font-semibold">
                            {clientInitials(clientName(group.order))}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">{clientName(group.order)}</div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium tabular-nums">
                        €{amountPaid(group).toFixed(2)}
                      </div>
                      {lines.map((line) => (
                        <div
                          key={line.key}
                          className="text-xs tabular-nums text-muted-foreground"
                        >
                          {line.label}
                        </div>
                      ))}
                    </TableCell>
                    <TableCell>{paymentMethods(group)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {statusBadge(group)}
                        {group.unpaid ? <Badge variant="outline">{labels.unpaid}</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className="font-medium tabular-nums">
                      €{orderTotal(group.order).toFixed(2)}
                    </TableCell>
                    <TableCell>
                      {items.length === 0 ? (
                        <div className="text-sm text-muted-foreground">{labels.noItems}</div>
                      ) : (
                        <div className="space-y-1 text-sm text-muted-foreground whitespace-normal break-words">
                          {items.map((item) => (
                            <div key={item.id}>{itemName(item)}</div>
                          ))}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {day.corrections.map((correction) => (
                <TableRow key={correction.id}>
                  <TableCell />
                  <TableCell className="text-sm">{labels.correction}</TableCell>
                  <TableCell className="text-sm tabular-nums">
                    €{Number(correction.amount_delta).toFixed(2)}
                  </TableCell>
                  <TableCell className="text-sm">
                    {methodLabel(correction.payment_method)}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground" colSpan={3}>
                    {correction.reason}
                  </TableCell>
                </TableRow>
              ))}
            </>
          )}
    </>
  );
}

function clientInitials(name: string) {
  const parts = name
    .replace(/[^\p{L}\s]/gu, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}
