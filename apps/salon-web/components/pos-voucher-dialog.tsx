"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { callUntypedRpc } from "@/lib/supabase/untyped-rpc";
import { createClient } from "@/lib/supabase/client";
import { useLocationId } from "@/lib/company-util";

export function PosVoucherDialog({ companyId }: { companyId: string | null }) {
  const t = useTranslations("pos.voucher");
  const locationId = useLocationId();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [amount, setAmount] = useState("25");
  const [kind, setKind] = useState("multi_purpose");
  const [saving, setSaving] = useState(false);

  const sell = async () => {
    if (!companyId || !code.trim()) {
      toast.error(t("codeRequired"));
      return;
    }
    setSaving(true);
    try {
      const supabase = createClient();
      const { error } = await callUntypedRpc(supabase, "sell_voucher", {
        p_company_id: companyId,
        p_code: code.trim(),
        p_amount: Number(amount) || 0,
        p_kind: kind,
        p_location_id: locationId,
        p_payment_method: "cash",
      });
      if (error) {
        toast.error(error.message || t("failed"));
        return;
      }
      toast.success(t("sold"));
      setCode("");
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {t("sell")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <div>
              <Label htmlFor="voucher-code">{t("code")}</Label>
              <Input
                id="voucher-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="voucher-amount">{t("amount")}</Label>
              <Input
                id="voucher-amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="voucher-kind">{t("kind")}</Label>
              <select
                id="voucher-kind"
                className="h-9 w-full rounded-md border px-2 text-sm"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                <option value="multi_purpose">{t("multi")}</option>
                <option value="single_purpose">{t("single")}</option>
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={() => void sell()} disabled={saving}>
              {t("sell")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
