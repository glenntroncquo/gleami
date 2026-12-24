"use client";

import { Fragment, useState, type ReactNode } from "react";
import { RiAddLine, RiShoppingBag3Line } from "@remixicon/react";
import { format, isSameDay } from "date-fns";
import { useFormatter, useTranslations } from "next-intl";

import { FicheSummary } from "@/components/fiche/fiche-summary";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type {
  ClientHistoryAppointment,
  ClientHistoryClient,
  ClientHistoryOrderItem,
  ClientHistoryStandaloneOrder,
} from "@/lib/api/client/queries/fetch-client-history";
import {
  historyPaymentState,
  tookPlace,
  type ProfileEntry,
  type ProfileTimeline,
} from "@/lib/client-history/client-profile";
import {
  formatBookedAsName,
  formatHistoryAppointmentTitle,
  formatHistoryOrderItemName,
} from "@/lib/client-history/history-display-utils";
import { useDateFnsLocale } from "@/lib/date-utils";
import type { FicheContent } from "@/lib/fiche/draft";
import type { ClientFiches } from "@/lib/fiche/queries";
import { cn } from "@/lib/utils";

export type HistoryOrder = {
  id: string;
  order_number: string | null;
  total_amount: number | null;
  payment_status: string | null;
  amount_paid?: number;
  items: ClientHistoryOrderItem[];
};

type HistoryActions = {
  /** Left out where checkout is not available. */
  onCheckout?: (appointment: ClientHistoryAppointment) => void;
  onOpenOrder?: (order: HistoryOrder) => void;
  onOpenVisitFiche: (appointmentId: string) => void;
  onOpenLooseFiche: (ficheId: string) => void;
};

export function ClientHistory({
  client,
  timeline,
  fiches,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onAddFiche,
  ...actions
}: {
  client: ClientHistoryClient;
  timeline: ProfileTimeline;
  fiches: ClientFiches["byAppointment"];
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  onAddFiche: () => void;
} & HistoryActions) {
  const t = useTranslations();
  const { upcoming, years } = timeline;
  const thisYear = new Date().getFullYear();

  const entries = (list: ProfileEntry[]) => (
    <ol>
      {list.map((entry, index) => (
        <HistoryEntry
          key={entryId(entry)}
          entry={entry}
          client={client}
          fiche={entry.type === "appointment" ? fiches[entry.appointment.id] : undefined}
          repeatsDay={
            index > 0 && isSameDay(new Date(list[index - 1].sortDate), new Date(entry.sortDate))
          }
          {...actions}
        />
      ))}
    </ol>
  );

  return (
    <>
      {upcoming.length > 0 ? (
        <section>
          <h3 className="text-sm font-semibold">{t("clients.upcoming")}</h3>
          {entries(upcoming)}
        </section>
      ) : null}

      <section>
        <div className="flex h-8 items-center justify-between">
          <h3 className="text-sm font-semibold">{t("appointments.sheet.tabs.history")}</h3>
          <Button type="button" variant="outline" size="sm" onClick={onAddFiche}>
            <RiAddLine aria-hidden="true" />
            {t("fiche.title")}
          </Button>
        </div>
        {years.map(({ year, entries: list }) => (
          <Fragment key={year}>
            {year === thisYear ? null : (
              <h4 className="text-muted-foreground border-b pt-4 pb-2 text-xs font-medium tabular-nums">
                {year}
              </h4>
            )}
            {entries(list)}
          </Fragment>
        ))}
        {years.length === 0 ? (
          <p className="text-muted-foreground py-8 text-center text-sm">
            {t("fiche.noEarlierVisits")}
          </p>
        ) : null}
        {hasMore ? (
          <Button
            type="button"
            variant="outline"
            className="mt-2 w-full"
            disabled={isLoadingMore}
            onClick={onLoadMore}
          >
            {t(isLoadingMore ? "common.loading" : "appointments.sheet.loadMoreHistory")}
          </Button>
        ) : null}
      </section>
    </>
  );
}

function entryId(entry: ProfileEntry): string {
  if (entry.type === "order") return entry.order.id;
  return entry.type === "fiche" ? entry.fiche.id : entry.appointment.id;
}

function HistoryEntry({
  entry,
  client,
  fiche,
  repeatsDay,
  ...actions
}: {
  entry: ProfileEntry;
  client: ClientHistoryClient;
  fiche?: FicheContent;
  /** The entry above is on the same day, so the date is not shown again. */
  repeatsDay: boolean;
} & HistoryActions) {
  const locale = useDateFnsLocale();
  const date = new Date(entry.sortDate);

  return (
    <li className="group/entry flex gap-4">
      <time dateTime={format(date, "yyyy-MM-dd")} className="w-8 shrink-0 pt-4">
        <span className="sr-only">{format(date, "PPPP", { locale })}</span>
        {repeatsDay ? null : (
          <span aria-hidden="true">
            <span className="block text-lg leading-5 font-semibold tabular-nums">
              {format(date, "d")}
            </span>
            <span className="text-muted-foreground block text-xs leading-5">
              {format(date, "MMM", { locale }).replace(".", "")}
            </span>
          </span>
        )}
      </time>
      <div className="min-w-0 flex-1 border-b py-4 group-last/entry:border-b-0">
        {entry.type === "order" ? (
          <Sale order={entry.order} onOpenOrder={actions.onOpenOrder} />
        ) : entry.type === "fiche" ? (
          <LooseFiche entry={entry} onOpen={actions.onOpenLooseFiche} />
        ) : (
          <Visit
            appointment={entry.appointment}
            client={client}
            fiche={fiche}
            canAddFiche={date <= new Date() && tookPlace(entry)}
            {...actions}
          />
        )}
      </div>
    </li>
  );
}

function EntryHeading({
  title,
  meta,
  isMuted = false,
  children,
}: {
  title: string;
  meta: string;
  isMuted?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p
          className={cn(
            "text-sm leading-5 font-medium break-words",
            isMuted && "text-muted-foreground line-through",
          )}
        >
          {title}
        </p>
        <p className="text-muted-foreground text-xs leading-5">{meta}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">{children}</div>
    </div>
  );
}

function LooseFiche({
  entry,
  onOpen,
}: {
  entry: Extract<ProfileEntry, { type: "fiche" }>;
  onOpen: (ficheId: string) => void;
}) {
  const t = useTranslations("fiche");
  const { id, fiche } = entry.fiche;
  return (
    <>
      <EntryHeading title={t("title")} meta={format(new Date(entry.sortDate), "HH:mm")} />
      {fiche ? <FicheSummary fiche={fiche} onEdit={() => onOpen(id)} /> : null}
    </>
  );
}

function useItemNames() {
  const t = useTranslations("common");
  return (items: ClientHistoryOrderItem[]) =>
    items
      .map((item) => {
        const name = formatHistoryOrderItemName(item, t("unknown"));
        return item.quantity && item.quantity !== 1 ? `${item.quantity}× ${name}` : name;
      })
      .join(", ");
}

function Sale({
  order,
  onOpenOrder,
}: {
  order: ClientHistoryStandaloneOrder;
} & Pick<HistoryActions, "onOpenOrder">) {
  const t = useTranslations();
  const itemNames = useItemNames();
  const sale = t("appointments.sheet.standaloneSale");
  const items = itemNames(order.orderItems);

  return (
    <EntryHeading
      title={items || sale}
      meta={[format(new Date(order.date), "HH:mm"), items ? sale : ""]
        .filter(Boolean)
        .join(" · ")}
    >
      <OrderAmount order={{ ...order, items: order.orderItems }} onOpen={onOpenOrder} />
    </EntryHeading>
  );
}

function Visit({
  appointment,
  client,
  fiche,
  canAddFiche,
  onCheckout,
  onOpenOrder,
  onOpenVisitFiche,
}: {
  appointment: ClientHistoryAppointment;
  client: ClientHistoryClient;
  fiche?: FicheContent;
  canAddFiche: boolean;
} & HistoryActions) {
  const t = useTranslations();
  const itemNames = useItemNames();
  const { order } = appointment;
  const isCanceled = Boolean(appointment.is_canceled) || appointment.status === "canceled";
  const isNoShow = !isCanceled && appointment.status === "no_show";
  const staff = [appointment.staff?.first_name, appointment.staff?.last_name]
    .filter(Boolean)
    .join(" ");
  const bookedAs = formatBookedAsName(appointment.booked_contact, client);
  const products = itemNames(appointment.orderItems.filter((item) => item.product));
  const time = `${format(new Date(appointment.start), "HH:mm")} – ${format(new Date(appointment.end), "HH:mm")}`;

  return (
    <>
      <EntryHeading
        title={formatHistoryAppointmentTitle(appointment, t("appointments.sheet.noTreatment"))}
        meta={[
          time,
          staff,
          bookedAs ? t("appointments.sheet.bookedAs", { name: bookedAs }) : "",
        ]
          .filter(Boolean)
          .join(" · ")}
        isMuted={isCanceled}
      >
        {isCanceled || isNoShow ? (
          <span className="bg-destructive/10 text-destructive rounded-full px-2 text-xs leading-5 font-medium">
            {t(isCanceled ? "clients.canceled" : "clients.noShow")}
          </span>
        ) : null}
        {order ? (
          <OrderAmount
            order={{ ...order, items: appointment.orderItems }}
            onOpen={onOpenOrder}
          />
        ) : !isCanceled && onCheckout ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onCheckout(appointment)}
          >
            {t("clients.checkout")}
          </Button>
        ) : null}
      </EntryHeading>

      {products ? (
        <p className="text-muted-foreground mt-1.5 flex items-start gap-1.5 text-xs leading-5">
          <RiShoppingBag3Line className="mt-[3px] size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{products}</span>
        </p>
      ) : null}
      {fiche ? (
        <FicheSummary fiche={fiche} onEdit={() => onOpenVisitFiche(appointment.id)} />
      ) : canAddFiche ? (
        <button
          type="button"
          onClick={() => onOpenVisitFiche(appointment.id)}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 -ml-0.5 mt-1.5 flex cursor-pointer items-center gap-1 rounded-sm text-xs leading-5 transition-colors outline-none focus-visible:ring-[3px]"
        >
          <RiAddLine className="size-3.5" aria-hidden="true" />
          {t("fiche.title")}
        </button>
      ) : null}
      <VisitNote label={t("appointments.form.clientNotes")} text={appointment.notes} />
      <VisitNote label={t("appointments.form.staffNotes")} text={appointment.staff_notes} />
      {appointment.staff_image_path ? (
        <ResultPhoto path={appointment.staff_image_path} />
      ) : null}
    </>
  );
}

function OrderAmount({
  order,
  onOpen,
}: {
  order: HistoryOrder;
  onOpen?: (order: HistoryOrder) => void;
}) {
  const t = useTranslations();
  const formatter = useFormatter();
  const money = (value: number) =>
    formatter.number(value, { style: "currency", currency: "EUR" });
  const state = historyPaymentState(order.payment_status);
  const total = order.total_amount ?? 0;

  const label = {
    paid: t("orders.statusLabels.paid"),
    partial: t("clients.stillDue", {
      amount: money(Math.max(0, total - (order.amount_paid ?? 0))),
    }),
    unpaid: t("orders.statusLabels.unpaid"),
    refunded: t("clients.refunded"),
    unknown: t("appointments.sheet.paymentUnknown"),
  }[state];

  const content = (
    <>
      <span className="block text-sm leading-5 font-medium tabular-nums">{money(total)}</span>
      <span
        className={cn(
          "block text-xs leading-5",
          state === "paid" && "text-emerald-700 dark:text-emerald-400",
          (state === "partial" || state === "unpaid") &&
            "font-medium text-amber-700 dark:text-amber-400",
          (state === "refunded" || state === "unknown") && "text-muted-foreground",
        )}
      >
        {label}
      </span>
    </>
  );

  if (!onOpen) return <div className="text-right">{content}</div>;
  return (
    <button
      type="button"
      title={
        order.order_number
          ? t("cancelAppointment.orderNumber", { number: order.order_number })
          : t("orderPanel.actions.openOrder")
      }
      className="hover:bg-accent focus-visible:ring-ring/50 -my-1 -mr-2 cursor-pointer rounded-md px-2 py-1 text-right transition-colors outline-none focus-visible:ring-[3px]"
      onClick={() => onOpen(order)}
    >
      {content}
    </button>
  );
}

function VisitNote({ label, text }: { label: string; text: string | null }) {
  if (!text?.trim()) return null;
  return (
    <div className="mt-3">
      <p className="text-muted-foreground text-xs leading-5">{label}</p>
      <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{text}</p>
    </div>
  );
}

function ResultPhoto({ path }: { path: string }) {
  const t = useTranslations("appointments.form");
  const [isOpen, setIsOpen] = useState(false);
  const src = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/company/${path}`;

  return (
    <>
      <button
        type="button"
        aria-label={t("resultImage")}
        className="focus-visible:ring-ring/50 mt-3 block cursor-zoom-in overflow-hidden rounded-lg border outline-none focus-visible:ring-[3px]"
        onClick={() => setIsOpen(true)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" loading="lazy" className="size-20 object-cover" />
      </button>
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent
          aria-describedby={undefined}
          className="block w-auto overflow-hidden p-0 sm:max-w-[min(90vw,56rem)]"
        >
          <DialogTitle className="sr-only">{t("resultImage")}</DialogTitle>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={t("resultImage")} className="max-h-[85dvh] w-auto" />
        </DialogContent>
      </Dialog>
    </>
  );
}
