import { redirect } from "next/navigation";

export default async function DagontvangstenRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  const { locale } = await params;
  const query = await searchParams;
  const date = typeof query.date === "string" ? query.date : null;
  const suffix = date ? `?date=${encodeURIComponent(date)}` : "";
  redirect(`/${locale}/orders${suffix}`);
}
