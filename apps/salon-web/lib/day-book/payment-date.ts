import { inventoryClient } from "@/lib/inventory";
import { businessDate } from "./group";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
    Number(values.second),
  );
  return asUtc - instant.getTime();
}

function zonedNoonIso(date: string, timeZone: string): string {
  const utcGuess = Date.parse(`${date}T12:00:00Z`);
  const first = new Date(utcGuess - timeZoneOffsetMs(new Date(utcGuess), timeZone));
  return new Date(utcGuess - timeZoneOffsetMs(first, timeZone)).toISOString();
}

export function todayBusinessDate(timeZone: string, now = new Date()): string {
  return businessDate(now.toISOString(), timeZone) ?? now.toISOString().slice(0, 10);
}

export function currentYearStartDate(timeZone: string, now = new Date()): string {
  return `${todayBusinessDate(timeZone, now).slice(0, 4)}-01-01`;
}

export function paidAtForBusinessDate(
  date: string,
  timeZone: string,
  now = new Date(),
): string {
  if (date === todayBusinessDate(timeZone, now)) {
    return now.toISOString();
  }
  return zonedNoonIso(date, timeZone);
}

export function paymentDateErrorKey(
  error: "invalid" | "future" | "closed" | "year",
): "paymentDateInvalid" | "paymentDateFuture" | "paymentDateClosed" | "paymentDateYear" {
  if (error === "future") return "paymentDateFuture";
  if (error === "closed") return "paymentDateClosed";
  if (error === "year") return "paymentDateYear";
  return "paymentDateInvalid";
}

export function paymentDateIssue(
  date: string,
  today: string,
  closed: boolean,
): "invalid" | "future" | "closed" | "year" | null {
  if (!DATE_RE.test(date)) return "invalid";
  if (date > today) return "future";
  if (date < `${today.slice(0, 4)}-01-01`) return "year";
  if (closed) return "closed";
  return null;
}

export async function isDayBookClosed(
  locationId: string,
  date: string,
): Promise<boolean> {
  const { data, error } = await inventoryClient()
    .from("day_book_close")
    .select("id")
    .eq("location_id", locationId)
    .eq("business_date", date)
    .maybeSingle();
  if (error) return false;
  return Boolean(data);
}

export async function resolveManualPaymentPaidAt(options: {
  date: string;
  timeZone: string;
  locationId: string | null;
  now?: Date;
}): Promise<
  | { paidAt: string }
  | { error: "invalid" | "future" | "closed" | "year" }
> {
  const now = options.now ?? new Date();
  const today = todayBusinessDate(options.timeZone, now);
  const closed =
    options.locationId != null
      ? await isDayBookClosed(options.locationId, options.date)
      : false;
  const issue = paymentDateIssue(options.date, today, closed);
  if (issue) return { error: issue };
  return { paidAt: paidAtForBusinessDate(options.date, options.timeZone, now) };
}
