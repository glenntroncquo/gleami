"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCompanyId, useCurrentLocation, useLocationId } from "@/lib/company-util";
import { inventoryClient } from "@/lib/inventory";
import { callUntypedRpc } from "@/lib/supabase/untyped-rpc";
import { createClient } from "@/lib/supabase/client";
import { todayBusinessDate } from "@/lib/day-book/payment-date";
import {
  PAGE_FETCH_TIMEOUT_MS,
  startFailClosedLoad,
  withTimeout,
} from "@/lib/async/fail-closed";

const ENTRY_TYPES = [
  "customer_cash",
  "supplier_cash",
  "correction",
  "cash_takings",
  "private_withdrawal",
  "bank_to_cash",
  "cash_to_bank",
  "private_deposit",
] as const;

type EntryType = (typeof ENTRY_TYPES)[number];

const INCOME_ONLY = new Set<EntryType>([
  "cash_takings",
  "bank_to_cash",
  "private_deposit",
]);
const EXPENSE_ONLY = new Set<EntryType>(["private_withdrawal", "cash_to_bank"]);

type AmountDirection = "in" | "out";

function directionForType(type: EntryType): AmountDirection {
  if (EXPENSE_ONLY.has(type) || type === "supplier_cash") return "out";
  return "in";
}

function typeAllowsEitherDirection(type: EntryType) {
  return !INCOME_ONLY.has(type) && !EXPENSE_ONLY.has(type);
}

type CashBook = {
  id: string;
  start_date: string;
  opening_balance: number;
};

type CashBookLine = {
  id: string;
  entry_date: string;
  entry_type: string;
  amount_in: number;
  amount_out: number;
  balance_after: number;
  description: string | null;
  created_at: string;
  line_no: number;
};

function money(value: number) {
  const formatted = `€${Math.abs(value).toFixed(2)}`;
  return value < 0 ? `−${formatted}` : formatted;
}

function cashBookError(message: string | undefined, t: (key: string) => string) {
  const text = message || "";
  if (text.includes("balance cannot go below zero")) return t("balanceBelowZero");
  if (text.includes("date cannot be before the last entry")) return t("dateBeforeLast");
  if (text.includes("date cannot be in the future")) return t("dateInFuture");
  if (text.includes("cash book is not started")) return t("notStarted");
  return message || t("lineFailed");
}

function parseAmount(value: string) {
  const parsed = Number.parseFloat(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatEntryDate(value: string) {
  const [year, month, day] = value.split("-");
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}

export function KasboekPanel() {
  const t = useTranslations("kasboek");
  const tCommon = useTranslations("common");
  const companyId = useCompanyId();
  const locationId = useLocationId();
  const location = useCurrentLocation();
  const timeZone = location?.timezone || "Europe/Brussels";
  const today = todayBusinessDate(timeZone);

  const [loading, setLoading] = useState(true);
  const [book, setBook] = useState<CashBook | null>(null);
  const [lines, setLines] = useState<CashBookLine[]>([]);
  const [startDate, setStartDate] = useState(today);
  const [openingBalance, setOpeningBalance] = useState("0");
  const [entryDate, setEntryDate] = useState(today);
  const [entryType, setEntryType] = useState<EntryType>("bank_to_cash");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<AmountDirection>("in");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const currentBalance = lines.length
    ? Number(lines[lines.length - 1]?.balance_after || 0)
    : Number(book?.opening_balance || 0);
  const lastDate = lines.length
    ? lines[lines.length - 1]?.entry_date || book?.start_date || today
    : book?.start_date || today;

  const parsedAmount = parseAmount(amount);
  const previewBalance = useMemo(() => {
    return direction === "out"
      ? currentBalance - parsedAmount
      : currentBalance + parsedAmount;
  }, [currentBalance, direction, parsedAmount]);

  const eitherDirection = typeAllowsEitherDirection(entryType);

  const loadData = useCallback(async () => {
    if (!companyId || !locationId) {
      setBook(null);
      setLines([]);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const db = inventoryClient();
      const bookRes = await withTimeout(
        db
          .from("cash_book")
          .select("id, start_date, opening_balance")
          .eq("location_id", locationId)
          .maybeSingle(),
        PAGE_FETCH_TIMEOUT_MS,
        "kasboek",
      );
      const nextBook = (bookRes.data as CashBook | null) ?? null;
      setBook(nextBook);

      if (!nextBook) {
        setLines([]);
        return;
      }

      const lineRes = await db
        .from("cash_book_line")
        .select(
          "id, entry_date, entry_type, amount_in, amount_out, balance_after, description, created_at, line_no",
        )
        .eq("cash_book_id", nextBook.id);
      const nextLines = ((lineRes.data || []) as CashBookLine[]).slice().sort((a, b) => {
        return Number(a.line_no) - Number(b.line_no);
      });
      setLines(nextLines);
    } catch (error) {
      console.error("Error loading cash book:", error);
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [companyId, locationId, t]);

  useEffect(() => {
    return startFailClosedLoad(setLoading, loadData, { label: "kasboek" });
  }, [loadData]);

  useEffect(() => {
    setStartDate(today);
    setEntryDate((current) => (current < today ? today : current));
  }, [today]);

  useEffect(() => {
    if (lastDate && entryDate < lastDate) setEntryDate(lastDate);
  }, [entryDate, lastDate]);

  const handleStart = async () => {
    if (!locationId) return;
    const opening = parseAmount(openingBalance);
    if (opening < 0) {
      toast.error(t("openingRequired"));
      return;
    }
    setSaving(true);
    try {
      const supabase = createClient();
      const { error } = await callUntypedRpc(supabase, "start_cash_book", {
        p_location_id: locationId,
        p_start_date: startDate,
        p_opening_balance: opening,
      });
      if (error) {
        toast.error(error.message || t("startFailed"));
        return;
      }
      toast.success(t("started"));
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleAdd = async () => {
    if (!locationId) return;
    const income = direction === "in" ? parsedAmount : 0;
    const expense = direction === "out" ? parsedAmount : 0;
    if (parsedAmount <= 0) {
      toast.error(t("amountRequired"));
      return;
    }
    if (currentBalance + income - expense < 0) {
      toast.error(t("balanceBelowZero"));
      return;
    }
    setSaving(true);
    try {
      const supabase = createClient();
      const { error } = await callUntypedRpc(supabase, "add_cash_book_line", {
        p_location_id: locationId,
        p_entry_date: entryDate,
        p_entry_type: entryType,
        p_amount_in: income,
        p_amount_out: expense,
        p_description: description.trim() || null,
      });
      if (error) {
        toast.error(cashBookError(error.message, t));
        return;
      }
      toast.success(t("lineSaved"));
      setAmount("");
      setDescription("");
      setAddOpen(false);
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  if (!locationId) {
    return <p className="text-muted-foreground">{t("needLocation")}</p>;
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        {t("loading")}
      </div>
    );
  }

  if (!book) {
    return (
      <div className="max-w-xl space-y-4 rounded-lg border p-4">
        <div>
          <h2 className="font-semibold">{t("startTitle")}</h2>
          <p className="text-sm text-muted-foreground">{t("startHint")}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="start-date">{t("startDate")}</Label>
            <Input
              id="start-date"
              type="date"
              value={startDate}
              max={today}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="opening-balance">{t("openingBalance")}</Label>
            <Input
              id="opening-balance"
              value={openingBalance}
              onChange={(event) => setOpeningBalance(event.target.value)}
            />
          </div>
        </div>
        <Button onClick={() => void handleStart()} disabled={saving}>
          {t("start")}
        </Button>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">
            {t("balance")}: {money(currentBalance)}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("lastDate")}: {formatEntryDate(lastDate)}
          </p>
        </div>
        <Button
          type="button"
          onClick={() => {
            setAmount("");
            setDescription("");
            setEntryType("bank_to_cash");
            setDirection(directionForType("bank_to_cash"));
            setAddOpen(true);
          }}
        >
          {t("addTitle")}
        </Button>
      </div>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="overscroll-contain sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("addTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <div>
              <Label htmlFor="entry-date">{t("date")}</Label>
              <Input
                id="entry-date"
                type="date"
                value={entryDate}
                min={lastDate}
                max={today}
                onChange={(event) => setEntryDate(event.target.value)}
              />
            </div>
            <div>
              <Label>{t("type")}</Label>
              <Select
                value={entryType}
                onValueChange={(value) => {
                  const next = value as EntryType;
                  setEntryType(next);
                  setDirection(directionForType(next));
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ENTRY_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`types.${type}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="amount">{t("amountInOut")}</Label>
              <div className="flex gap-2">
                <Input
                  id="amount"
                  className="min-w-0 flex-1"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
                {eitherDirection ? (
                  <div className="flex shrink-0 rounded-md border">
                    <Button
                      type="button"
                      size="sm"
                      variant={direction === "in" ? "default" : "ghost"}
                      className="h-9 rounded-r-none"
                      onClick={() => setDirection("in")}
                    >
                      {t("income")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={direction === "out" ? "default" : "ghost"}
                      className="h-9 rounded-l-none"
                      onClick={() => setDirection("out")}
                    >
                      {t("expense")}
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
            <div>
              <Label htmlFor="entry-description">{t("descriptionLabel")}</Label>
              <Textarea
                id="entry-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={t("descriptionPlaceholder")}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              {t("newBalance")}: {money(previewBalance)}
            </p>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => setAddOpen(false)}
              disabled={saving}
            >
              {tCommon("cancel")}
            </Button>
            <Button type="button" onClick={() => void handleAdd()} disabled={saving}>
              {t("add")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="font-semibold">{t("overview")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("balance")}: {money(currentBalance)}
          </p>
        </div>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("date")}</TableHead>
                <TableHead>{t("type")}</TableHead>
                <TableHead>{t("descriptionLabel")}</TableHead>
                <TableHead className="text-right">{t("amount")}</TableHead>
                <TableHead className="text-right">{t("balance")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line) => {
                const outgoing = Number(line.amount_out) > 0;
                const lineAmount = outgoing
                  ? Number(line.amount_out)
                  : Number(line.amount_in);
                return (
                  <TableRow key={line.id}>
                    <TableCell>{formatEntryDate(line.entry_date)}</TableCell>
                    <TableCell>
                      {line.entry_type === "opening"
                        ? t("types.opening")
                        : t(`types.${line.entry_type}`)}
                    </TableCell>
                    <TableCell>{line.description || "—"}</TableCell>
                    <TableCell
                      className={`text-right tabular-nums ${
                        outgoing ? "text-destructive" : "text-emerald-700"
                      }`}
                    >
                      {outgoing ? "−" : ""}
                      {money(lineAmount)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {money(Number(line.balance_after))}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </div>
    </>
  );
}
