import { inventoryClient } from "@/lib/inventory";
import { withLocationId } from "@/lib/location";
import type { DayBookYearData } from "@/lib/day-book/year";

const PAGE_SIZE = 1000;

type PagedQuery = {
  eq: (column: string, value: string) => PagedQuery;
  gte: (column: string, value: string) => PagedQuery;
  lt: (column: string, value: string) => PagedQuery;
  order: (column: string) => PagedQuery;
  range: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
};

async function fetchAll<T>(build: () => PagedQuery): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await build()
      .order("id")
      .range(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

/** Only the columns needed for month totals; padded a day on both sides for the salon's time zone. */
export async function fetchDayBookYear(
  companyId: string,
  year: number,
  locationId?: string | null,
): Promise<DayBookYearData> {
  const db = inventoryClient();
  const start = `${year - 1}-12-31T00:00:00.000Z`;
  const end = `${year + 1}-01-02T00:00:00.000Z`;

  const [payments, refunds, corrections] = await Promise.all([
    fetchAll<DayBookYearData["payments"][number]>(() =>
      withLocationId(
        db
          .from("payment")
          .select(
            "id, payment_method, amount, amount_gross, status, paid_at, payment_status, created_at, order:order_id (convert_to_invoice)",
          )
          .eq("company_id", companyId) as unknown as PagedQuery,
        locationId,
      )
        .gte("paid_at", start)
        .lt("paid_at", end),
    ),
    locationId
      ? fetchAll<DayBookYearData["refunds"][number]>(() =>
          (
            db
              .from("refund")
              .select("id, order_id, amount, refunded_at, status")
              .eq("location_id", locationId) as unknown as PagedQuery
          )
            .gte("refunded_at", start)
            .lt("refunded_at", end),
        )
      : [],
    locationId
      ? fetchAll<DayBookYearData["corrections"][number]>(() =>
          (
            db
              .from("day_book_correction")
              .select("id, correction_date, amount_delta")
              .eq("location_id", locationId) as unknown as PagedQuery
          )
            .gte("correction_date", `${year}-01-01`)
            .lt("correction_date", `${year + 1}-01-01`),
        )
      : [],
  ]);

  return { payments, refunds, corrections };
}
