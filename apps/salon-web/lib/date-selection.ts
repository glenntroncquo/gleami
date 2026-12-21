import { format, isValid, parse } from "date-fns";

export const DATE_SELECTION_PARAM = "date";

const DATE_PARAM_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function formatDateParam(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

export function parseDateParam(value: string | null | undefined): Date | null {
  if (!value || !DATE_PARAM_PATTERN.test(value)) {
    return null;
  }

  const parsed = parse(value, "yyyy-MM-dd", new Date());
  if (!isValid(parsed) || formatDateParam(parsed) !== value) {
    return null;
  }

  return parsed;
}

export function resolveDateParam(
  value: string | null | undefined,
  fallback: Date = new Date(),
): Date {
  return parseDateParam(value) ?? fallback;
}
