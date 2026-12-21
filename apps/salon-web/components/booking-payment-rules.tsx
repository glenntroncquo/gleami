"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCompanyId } from "@/lib/company-util";
import { inventoryClient } from "@/lib/inventory";

type Policy = {
  id: string;
  rule_type: string;
  action: string;
  amount: number | null;
  amount_type: string | null;
  cancellation_window_hours: number | null;
  refund_percent: number | null;
  lookback_days: number | null;
  min_price: number | null;
  policy_text: string | null;
  card_guarantee: boolean;
  is_active: boolean;
};

export function BookingPaymentRules() {
  const t = useTranslations("settings.paymentRules");
  const companyId = useCompanyId();
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [ruleType, setRuleType] = useState("always");
  const [action, setAction] = useState("deposit");
  const [amount, setAmount] = useState("20");
  const [amountType, setAmountType] = useState("percentage");
  const [windowHours, setWindowHours] = useState("24");
  const [refundPercent, setRefundPercent] = useState("100");
  const [lookbackDays, setLookbackDays] = useState("90");
  const [minPrice, setMinPrice] = useState("0");
  const [policyText, setPolicyText] = useState("");
  const [cardGuarantee, setCardGuarantee] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    if (!companyId) return;
    const supabase = inventoryClient();
    const { data, error } = await supabase
      .from("deposit_policy")
      .select(
        "id, rule_type, action, amount, amount_type, cancellation_window_hours, refund_percent, lookback_days, min_price, policy_text, card_guarantee, is_active",
      )
      .eq("company_id", companyId)
      .order("created_at", { ascending: false });
    if (error) {
      toast.error(error.message);
      return;
    }
    setPolicies((data || []) as Policy[]);
  };

  useEffect(() => {
    void load();
  }, [companyId]);

  const save = async () => {
    if (!companyId) return;
    setSaving(true);
    try {
      const supabase = inventoryClient();
      const { error } = await supabase.from("deposit_policy").insert({
        company_id: companyId,
        rule_type: ruleType,
        action,
        amount: Number(amount) || 0,
        amount_type: amountType,
        cancellation_window_hours: Number(windowHours) || null,
        refund_percent: Number(refundPercent) || 0,
        lookback_days: Number(lookbackDays) || null,
        min_price: Number(minPrice) || null,
        policy_text: policyText.trim() || null,
        card_guarantee: cardGuarantee,
        is_active: true,
        version: 1,
      });
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success(t("saved"));
      await load();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-8 space-y-4 rounded-lg border p-4">
      <div>
        <h3 className="font-semibold">{t("title")}</h3>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label>{t("condition")}</Label>
          <Select value={ruleType} onValueChange={setRuleType}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="always">{t("always")}</SelectItem>
              <SelectItem value="first_time_client">{t("firstTime")}</SelectItem>
              <SelectItem value="recent_cancellation">{t("recentCancellation")}</SelectItem>
              <SelectItem value="min_price">{t("minPrice")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>{t("action")}</Label>
          <Select value={action} onValueChange={setAction}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("none")}</SelectItem>
              <SelectItem value="deposit">{t("deposit")}</SelectItem>
              <SelectItem value="full">{t("full")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>{t("amount")}</Label>
          <Input value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <Label>{t("amountType")}</Label>
          <Select value={amountType} onValueChange={setAmountType}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="percentage">{t("percentage")}</SelectItem>
              <SelectItem value="fixed">{t("fixed")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>{t("window")}</Label>
          <Input value={windowHours} onChange={(e) => setWindowHours(e.target.value)} />
        </div>
        <div>
          <Label>{t("refundPercent")}</Label>
          <Input value={refundPercent} onChange={(e) => setRefundPercent(e.target.value)} />
        </div>
        <div>
          <Label>{t("lookback")}</Label>
          <Input value={lookbackDays} onChange={(e) => setLookbackDays(e.target.value)} />
        </div>
        <div>
          <Label>{t("minPriceValue")}</Label>
          <Input value={minPrice} onChange={(e) => setMinPrice(e.target.value)} />
        </div>
      </div>
      <div>
        <Label>{t("policyText")}</Label>
        <Textarea value={policyText} onChange={(e) => setPolicyText(e.target.value)} />
      </div>
      <div className="flex items-center gap-2">
        <Switch checked={cardGuarantee} onCheckedChange={setCardGuarantee} />
        <Label>{t("cardGuarantee")}</Label>
      </div>
      <Button onClick={() => void save()} disabled={saving}>
        {t("save")}
      </Button>
      <ul className="space-y-2 text-sm">
        {policies.map((policy) => (
          <li key={policy.id} className="rounded-md border p-3">
            {policy.rule_type} · {policy.action} · {policy.amount ?? 0}
            {policy.amount_type === "percentage" ? "%" : " €"}
            {policy.card_guarantee ? ` · ${t("cardGuarantee")}` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
