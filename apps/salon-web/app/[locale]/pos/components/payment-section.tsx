import { useState } from "react";
import { useTranslations } from "next-intl";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useConnectCharges } from "@/lib/api/billing/use-connect-charges";
import { useCompanyId } from "@/lib/company-util";
import { PaymentDateField } from "@/components/payment-date-field";
import {
  isStripeChargeMethod,
  paymentMethodMessageKey,
  splitHasCardAmount,
  type PaymentMethod,
  type SplitPayment,
} from "./payment-methods";

export type { PaymentMethod, SplitPayment } from "./payment-methods";
export { splitHasCardAmount } from "./payment-methods";

const pad = (value: number) => value.toString().padStart(2, "0");

export const getDefaultOrderDateTime = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
    now.getDate(),
  )}T${pad(now.getHours())}:${pad(now.getMinutes())}:00`;
};

interface PaymentSectionProps {
  selectedPaymentMethod: PaymentMethod;
  onPaymentMethodChange: (method: PaymentMethod) => void;
  onCompleteSale: () => void;
  onProcessPayment: () => void;
  onSimulatePayment: () => void;
  processing: boolean;
  showProcessButton: boolean;
  showSimulateButton: boolean;
  getSubtotal: () => number;
  getTax: () => number;
  getDiscount: () => number;
  getTotal: () => number;
  cartLength: number;
  isMobile?: boolean;
  splitPayments?: SplitPayment[];
  onSplitPaymentsChange?: (payments: SplitPayment[]) => void;
  enableSplitPayments?: boolean;
  terminalAvailable?: boolean;
  paymentDate: string;
  onPaymentDateChange: (value: string) => void;
  timeZone: string;
  locationId: string | null;
}

export function PaymentSection({
  selectedPaymentMethod,
  onPaymentMethodChange,
  onCompleteSale,
  onProcessPayment,
  onSimulatePayment,
  processing,
  showProcessButton,
  showSimulateButton,
  getSubtotal,
  getTax,
  getDiscount,
  getTotal,
  cartLength,
  isMobile = false,
  splitPayments,
  onSplitPaymentsChange,
  enableSplitPayments = false,
  terminalAvailable = false,
  paymentDate,
  onPaymentDateChange,
  timeZone,
  locationId,
}: PaymentSectionProps) {
  const t = useTranslations();
  const companyId = useCompanyId();
  const { chargesEnabled } = useConnectCharges(companyId);
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const discount = getDiscount();
  const total = getTotal();
  const paymentMethods: PaymentMethod[] = terminalAvailable
    ? ["cash", "card", "terminal", "pay_link", "invoice", "bank_transfer", "voucher"]
    : ["cash", "card", "pay_link", "invoice", "bank_transfer", "voucher"];
  const splitModeEnabled =
    enableSplitPayments && !!splitPayments && !!onSplitPaymentsChange;
  const allocatedAmount = splitModeEnabled
    ? splitPayments!.reduce((sum, p) => sum + (p.amount || 0), 0)
    : total;
  const remainingAmount = total - allocatedAmount;
  const remainingClass =
    remainingAmount < 0
      ? "text-red-600"
      : remainingAmount === 0
        ? "text-green-600"
        : "text-yellow-600";
  const hasCardAmount = splitModeEnabled
    ? splitHasCardAmount(splitPayments)
    : isStripeChargeMethod(selectedPaymentMethod);
  const cardBlocked = !chargesEnabled;
  const completeSaleBlocked = hasCardAmount && cardBlocked;

  const getMethodLabel = (method: PaymentMethod) => {
    return t(`pos.paymentMethods.${paymentMethodMessageKey(method)}`);
  };

  const updateSplitAmount = (paymentId: string, value: string) => {
    if (!splitModeEnabled) return;
    setAmountDrafts((prev) => ({ ...prev, [paymentId]: value }));

    if (value.trim() === "") {
      const next = splitPayments!.map((p) =>
        p.id === paymentId ? { ...p, amount: 0 } : p,
      );
      onSplitPaymentsChange!(next);
      return;
    }

    const parsed = parseFloat(value);
    const nextAmount = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    const next = splitPayments!.map((p) =>
      p.id === paymentId ? { ...p, amount: nextAmount } : p,
    );
    onSplitPaymentsChange!(next);
  };

  const updateSplitMethod = (paymentId: string, method: PaymentMethod) => {
    if (!splitModeEnabled) return;
    const next = splitPayments!.map((p) =>
      p.id === paymentId ? { ...p, method } : p,
    );
    onSplitPaymentsChange!(next);
    onPaymentMethodChange(method);
  };

  const addSplitPayment = () => {
    if (!splitModeEnabled) return;
    const next: SplitPayment[] = [
      ...splitPayments!,
      {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        method: "bank_transfer",
        amount: 0,
      },
    ];
    onSplitPaymentsChange!(next);
  };

  const removeSplitPayment = (paymentId: string) => {
    if (!splitModeEnabled) return;
    if (splitPayments!.length === 1) return;
    const next = splitPayments!.filter((p) => p.id !== paymentId);
    onSplitPaymentsChange!(next);
    setAmountDrafts((prev) => {
      const nextDrafts = { ...prev };
      delete nextDrafts[paymentId];
      return nextDrafts;
    });
  };

  return (
    <div
      className={`space-y-4 ${
        isMobile ? "p-4 border-t bg-white -mx-4 -mb-4" : ""
      }`}
    >
      {/* Totals */}
      <div className="space-y-2">
        <div className="flex justify-between">
          <span>{t("pos.subtotal")}</span>
          <span>€{getSubtotal().toFixed(2)}</span>
        </div>
        {discount > 0 && (
          <div className="flex justify-between text-green-600">
            <span>{t("pos.discount")}</span>
            <span>-€{discount.toFixed(2)}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>{t("pos.tax")}</span>
          <span>€{getTax().toFixed(2)}</span>
        </div>
        <Separator />
        <div className="flex justify-between font-bold text-lg">
          <span>{t("pos.total")}</span>
          <span>€{total.toFixed(2)}</span>
        </div>
      </div>

      <PaymentDateField
        id="checkout-payment-date"
        value={paymentDate}
        onChange={onPaymentDateChange}
        timeZone={timeZone}
        locationId={locationId}
        disabled={processing}
      />

      {splitModeEnabled && (
        <div className="space-y-2 rounded-md border p-3 overflow-x-hidden">
          <div className="space-y-2 max-h-44 overflow-y-auto overflow-x-hidden pr-1">
            {splitPayments!.map((payment) => (
              <div
                key={payment.id}
                className="grid grid-cols-[minmax(0,1fr)_120px_auto] items-center gap-2"
              >
                <Select
                  value={payment.method ?? selectedPaymentMethod}
                  onValueChange={(value: PaymentMethod) =>
                    updateSplitMethod(payment.id, value)
                  }
                >
                  <SelectTrigger className="h-9 min-w-0 [&>span]:block [&>span]:truncate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {paymentMethods.map((method) => (
                      <SelectItem
                        key={method}
                        value={method}
                        disabled={isStripeChargeMethod(method) && cardBlocked}
                      >
                        {getMethodLabel(method)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amountDrafts[payment.id] ?? payment.amount.toString()}
                  onChange={(e) =>
                    updateSplitAmount(payment.id, e.target.value)
                  }
                  onFocus={(e) => e.target.select()}
                  onBlur={() =>
                    setAmountDrafts((prev) => {
                      const next = { ...prev };
                      delete next[payment.id];
                      return next;
                    })
                  }
                  disabled={processing}
                  className="h-9 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:border-input"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  disabled={processing || splitPayments!.length === 1}
                  onClick={() => removeSplitPayment(payment.id)}
                >
                  <Trash2Icon size={14} />
                </Button>
              </div>
            ))}
          </div>
          <div className="text-xs text-muted-foreground flex items-center justify-between">
            <span className={remainingClass}>
              {t("pos.remaining")}: €{remainingAmount.toFixed(2)}
            </span>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={addSplitPayment}
              disabled={processing}
              className="h-8 px-2 text-xs text-muted-foreground"
            >
              <PlusIcon size={12} className="mr-1" />
              {t("pos.addPayment")}
            </Button>
          </div>
        </div>
      )}

      <Button
        className="w-full"
        size="lg"
        onClick={onCompleteSale}
        disabled={cartLength === 0 || processing || completeSaleBlocked}
        data-complete-sale-button
        tabIndex={3}
      >
        {processing ? t("pos.processing") : t("pos.completeSale")}
      </Button>

      {showProcessButton && (
        <Button
          className="w-full mt-2"
          size="lg"
          onClick={onProcessPayment}
          disabled={processing}
          variant="secondary"
        >
          {processing ? t("pos.processing") : t("pos.processPaymentOnTerminal")}
        </Button>
      )}

      {showSimulateButton && (
        <Button
          className="w-full mt-2"
          size="lg"
          onClick={onSimulatePayment}
          disabled={processing}
          variant="outline"
        >
          {processing ? t("pos.simulating") : t("pos.simulatePaymentTest")}
        </Button>
      )}
    </div>
  );
}
